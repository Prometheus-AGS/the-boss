import { createHash } from 'node:crypto'
import { realpathSync } from 'node:fs'

import { isToolUIPart } from 'ai'

import { application } from '@application'
import { agentService } from '@data/services/AgentService'
import { agentSessionMessageService } from '@data/services/AgentSessionMessageService'
import { agentSessionService } from '@data/services/AgentSessionService'
import { mcpServerService } from '@data/services/McpServerService'
import { loggerService } from '@logger'
import { ensureAgentDataDirectory } from '@main/ai/agents/agentDataDirectory'
import { resolveMountedMcpServers } from '@main/ai/agents/builtin/builtinAgentCapabilities'
import {
  buildAgentMcpServers,
  resolveLinkedNotifyChannel,
  warmAgentMcpToolCatalogs,
  type McpServerSnapshotMap
} from '@main/ai/runtime/agentMcpServers'
import { buildAgentUserContent } from '@main/ai/runtime/agentUserContent'
import { skillService } from '@main/ai/skills/SkillService'
import { wrapSteerReminder } from '@main/ai/steerReminder'
import { toolApprovalRegistry } from '@main/ai/toolApproval/ToolApprovalRegistry'
import { readIntegrationConfig } from '@main/services/prometheus/integrationConfig'
import { getProviderModelId } from '@shared/ai/executionIdentity'
import type { AgentEntity } from '@shared/data/api/schemas/agents'
import type { UarCatalogLink } from '@shared/data/api/schemas/agents'
import type { AgentSessionMessageEntity } from '@shared/data/api/schemas/agentSessionMessages'
import type { AgentSessionEntity } from '@shared/data/api/schemas/agentSessions'
import type { UniqueModelId } from '@shared/data/types/model'
import type { UarSessionPlacement } from '@shared/types/uarServiceInstance'
import { AsyncEventQueue } from '@shared/utils/async'

import type {
  AgentRuntimeChunkEvent,
  AgentRuntimeConnectInput,
  AgentRuntimeConnection,
  AgentRuntimeEvent,
  AgentRuntimeReconcileResult,
  AgentRuntimeUserInput,
  AgentSessionUsageCapture
} from '../types'
import { UarAguiAdapter } from './UarAguiAdapter'
import { uarApprovalLifecycleStore } from './UarApprovalLifecycleStore'
import { createUarAuthorityProvider } from './UarAuthorityProvider'
import { buildUarHostHistory, type UarHistoryMessage } from './uarHostHistory'
import { createUarHostMcpBridge, type UarHostMcpBridge } from './UarHostMcpBridge'
import { resolveUarHostToolDisposition } from './uarHostToolPolicy'
import {
  assertUarModelAvailable,
  resolveUarModelAssignment,
  type ResolvedUarModelAssignment
} from './uarModelAssignments'
import { uarPrincipalForSession } from './uarPrincipal'
import { collectUarMcpSecrets, createUarSecretProjection, type UarSecretProjection } from './uarSecretProjection'
import { decodeUarSessionPlacement, encodeUarSessionPlacement } from './uarSessionPlacement'
import type { UarSidecarEndpoint } from './UarSidecarService'
import { toUarToolName } from './uarToolNames'

const logger = loggerService.withContext('UarRuntimeConnection')

const HISTORY_PAGE_SIZE = 200
const HISTORY_LIMIT = 1_000
const UAR_A2UI_PROFILE = 'uar.a2ui/1'

type UarAgentArtifact = {
  version: string
  kind: 'agent'
  id: string
  metadata: { title: string; description: string; tags: string[] }
  runtime: { entry: string; protocols: Record<string, { enabled: boolean }> }
  policy: {
    provider: { default: { provider: string; model: string }; fallbacks: [] }
    tools: { allow: string[]; deny: string[]; max_concurrent: number; execution_mode: 'direct' }
    skills: { prefer: string[]; max_active: number }
  }
  schemas: { inputs: null; outputs: null; state: null }
  prompt: { system: string; instructions: string[] }
  memory: {
    conversation: { enabled: boolean }
    kb: { enabled: boolean; knowledge_bases: string[]; citation_required: boolean }
  }
  tools: { bundles: [] }
  ui: { forms: { enabled: boolean }; artifacts: { enabled: boolean; preferred_types: string[] } }
  extensions: Record<string, unknown>
}

type UarCatalogMetadata = {
  schema_version: 1
  revision: string
  source: { kind: string; id: string; revision?: string }
}

type CatalogCandidate = {
  artifact: UarAgentArtifact
  sourceRevision: string
}

type CreateRunResponse = {
  run_id?: unknown
  stream_url?: unknown
  effective_service_binding?: {
    bindingId?: unknown
    bindingRevision?: unknown
    instanceId?: unknown
    profile?: unknown
    workspaceLocation?: unknown
    endpoints?: unknown
    capabilities?: unknown
    intent?: unknown
    credentialRef?: unknown
  }
}

export class UarRuntimeConnection implements AgentRuntimeConnection {
  private readonly providerModelId: UniqueModelId
  private readonly eventQueue = new AsyncEventQueue<AgentRuntimeEvent | AgentRuntimeChunkEvent>()
  private readonly principal: string
  private closed = false
  private runningTurn?: { runId: string; generation: number; abort: AbortController }
  private turnPromise: Promise<void> = Promise.resolve()
  private attachedGeneration?: number
  private emittedResumeToken?: string
  private placement?: UarSessionPlacement
  private endpoint?: UarSidecarEndpoint
  private reattaching = false
  private initialSignature = ''
  private _usageCapture?: AgentSessionUsageCapture

  readonly events = this.eventQueue

  get usageCapture(): AgentSessionUsageCapture | undefined {
    return this._usageCapture
  }

  constructor(private readonly input: AgentRuntimeConnectInput) {
    const modelId = getProviderModelId(input.modelId)
    if (!modelId) throw new Error('UAR requires a provider model')
    this.providerModelId = modelId
    this.principal = uarPrincipalForSession(input.sessionId)
  }

  async start(): Promise<this> {
    const placement = decodeUarSessionPlacement(
      this.input.resumeToken,
      this.input.nativeSessionId ?? this.input.sessionId
    )
    const sidecar = application.get('UarSidecarService')
    this.endpoint = placement.instanceId
      ? await sidecar.resolveInstance(placement.instanceId)
      : await sidecar.resolveSelected()
    placement.instanceId = this.endpoint.instanceId
    this.reattaching = Boolean(
      this.input.resumeToken && placement.sourceRunId && !this.hasCompletedSourceRun(placement.sourceRunId)
    )
    this.placement = placement
    const agent = agentService.getAgent(this.input.agentId)
    if (!agent) throw new Error(`UAR agent ${this.input.agentId} is unavailable`)
    this._usageCapture =
      agent.configuration?.uar_catalog_link?.authority === 'catalog'
        ? undefined
        : (await resolveUarModelAssignment(agent.configuration?.uar_model_assignment, this.providerModelId))
            .usageCapture
    this.initialSignature = await this.signature()
    return this
  }

  async send(input: AgentRuntimeUserInput): Promise<void> {
    if (this.closed) throw new Error('UAR runtime connection is closed')
    const previous = this.turnPromise
    let admitted!: () => void
    const admittedPromise = new Promise<void>((resolve) => {
      admitted = resolve
    })
    this.turnPromise = previous.then(async () => {
      try {
        await this.runTurn(input, admitted)
      } catch (error) {
        admitted()
        if (!this.closed) this.eventQueue.push({ type: 'error', error })
      }
    })
    await admittedPromise
  }

  async reconcile(input: {
    modelId: AgentRuntimeConnectInput['modelId']
    reasoningEffort?: AgentRuntimeConnectInput['reasoningEffort']
  }): Promise<AgentRuntimeReconcileResult> {
    try {
      const current = await this.signature(input.modelId, input.reasoningEffort)
      return current === this.initialSignature ? 'current' : 'rebuild'
    } catch {
      return 'invalid'
    }
  }

  async close(): Promise<void> {
    if (this.closed) return
    this.closed = true
    toolApprovalRegistry.abort(this.input.sessionId, 'UAR session closed')
    const running = this.runningTurn
    if (running) {
      await (
        this.endpoint
          ? (application
              .get('UarSidecarService')
              .requestInstanceCurrent(
                this.endpoint,
                `/api/uar/runs/${encodeURIComponent(running.runId)}/cancel`,
                this.principal,
                { method: 'POST' }
              ) ?? Promise.resolve())
          : Promise.resolve()
      ).catch(() => undefined)
      running.abort.abort()
    }
    await this.turnPromise.catch(() => undefined)
    this.eventQueue.close()
  }

  private async runTurn(input: AgentRuntimeUserInput, admitted: () => void): Promise<void> {
    let projection = createUarSecretProjection([])
    let bridge: UarHostMcpBridge | undefined
    const closeBridge = () =>
      bridge?.close().catch((error) => {
        throw projection.error(error)
      })
    try {
      const placement = this.placement
      if (!placement) throw new Error('UAR session placement is unavailable')
      const sidecar = await application.get('UarSidecarService').resolveInstance(placement.instanceId)
      this.endpoint = sidecar
      const configuredInstance = readIntegrationConfig().uar.instances.find(
        (instance) => instance.id === placement.instanceId
      )
      if (!configuredInstance) throw new Error(`UAR instance ${placement.instanceId} is no longer configured`)
      const session = agentSessionService.getById(this.input.sessionId)
      const storedAgent = agentService.getAgent(this.input.agentId)
      if (!storedAgent || !storedAgent.model) {
        throw new Error(`UAR agent ${this.input.agentId} has no model configured`)
      }
      const { agent } = await application.get('PrometheusIntegrationService').resolveSession(session, storedAgent)
      const coldSession = this.attachedGeneration !== sidecar.generation
      const workspace = realpathSync.native(session.workspace.path)
      const snapshots: McpServerSnapshotMap = new Map(
        (agent.mcps ?? []).map((idOrName) => [idOrName, mcpServerService.findByIdOrName(idOrName)] as const)
      )
      projection = projection.withValues(collectUarMcpSecrets(snapshots.values()))
      const desiredAssignment =
        storedAgent.configuration?.uar_catalog_link?.authority === 'catalog'
          ? undefined
          : await resolveUarModelAssignment(storedAgent.configuration?.uar_model_assignment, this.providerModelId)
      if (desiredAssignment?.credential) {
        projection = projection.withValues([
          desiredAssignment.credential.api_key,
          desiredAssignment.credential.base_url
        ])
      }
      const skillIds = await this.resolveSkillIds(agent.id)
      const catalog = await this.ensureCatalogAgent(storedAgent, desiredAssignment, skillIds, projection)
      bridge = await this.createMcpBridge(session, agent, catalog.id, workspace, snapshots, () => projection)
      projection = projection.withValues(bridge.redactions)
      const assignment = desiredAssignment
        ? this.resolveCatalogAssignment(catalog, desiredAssignment)
        : this.catalogOwnedAssignment(catalog)
      await assertUarModelAvailable(assignment, sidecar)
      this._usageCapture = assignment.usageCapture
      const placementIntent = this.reattaching ? 'reattach' : 'new'
      const body = {
        agent_id: catalog.id,
        input: projection.text(this.buildInput(input)),
        session_id: placement.nativeSessionId,
        ...(assignment.credential ? { run_credentials: [assignment.credential] } : {}),
        working_directory: workspace,
        ...(bridge.servers.length > 0 ? { mcp_servers: bridge.servers } : {}),
        tool_admission: bridge.toolAdmission,
        presentation_mode: 'auto',
        client_rendering: { a2ui_profiles: [UAR_A2UI_PROFILE] },
        service_placement: {
          intent: placementIntent,
          expectedInstanceId: configuredInstance.expectedRuntimeId,
          expectedProfile: configuredInstance.profile,
          expectedWorkspaceLocation: sidecar.observed.workspaceLocation,
          requiredCapabilities: configuredInstance.requiredCapabilities,
          expectedEndpoints: sidecar.observed.endpoints,
          ...(placement.bindingId ? { bindingId: placement.bindingId } : {}),
          ...(placement.bindingRevision === undefined ? {} : { bindingRevision: placement.bindingRevision }),
          ...(configuredInstance.runtimeCredentialRef ? { credentialRef: configuredInstance.runtimeCredentialRef } : {})
        },
        ...(this.mapReasoningEffort() ? { reasoning_effort: this.mapReasoningEffort() } : {}),
        ...(coldSession && placementIntent === 'new'
          ? {
              history: {
                session_id: placement.nativeSessionId,
                messages: projection.history(this.loadHistory(input.message.id))
              }
            }
          : {})
      }
      const runPath = this.reattaching
        ? `/api/uar/runs/${encodeURIComponent(placement.sourceRunId!)}/resume`
        : '/api/uar/runs'
      const response = await application.get('UarSidecarService').requestInstance(sidecar, runPath, this.principal, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
      })
      if (!response.ok) throw await this.responseError(response, 'UAR rejected the run', projection)
      const created = (await response.json()) as CreateRunResponse
      if (typeof created.run_id !== 'string' || typeof created.stream_url !== 'string') {
        throw new Error('UAR returned an invalid run response')
      }
      const binding = created.effective_service_binding
      if (!binding) throw new Error('UAR omitted the effective service binding for the admitted run')
      if (binding.intent !== placementIntent) throw new Error('UAR admitted the run with a different placement intent')
      if (
        binding.instanceId !== configuredInstance.expectedRuntimeId ||
        binding.profile !== configuredInstance.profile
      ) {
        throw new Error('UAR admitted the run on a different service instance or execution profile')
      }
      if (binding.workspaceLocation !== sidecar.observed.workspaceLocation) {
        throw new Error('UAR admitted the run with a different workspace location')
      }
      const bindingEndpoints =
        typeof binding.endpoints === 'object' && binding.endpoints !== null
          ? (binding.endpoints as Record<string, unknown>)
          : undefined
      if (
        !bindingEndpoints ||
        (['runtime', 'administration', 'models', 'console'] as const).some(
          (role) => bindingEndpoints[role] !== sidecar.observed.endpoints[role]
        )
      ) {
        throw new Error('UAR admitted the run with different endpoint roles')
      }
      const bindingCapabilities = Array.isArray(binding.capabilities) ? binding.capabilities : undefined
      if (
        !bindingCapabilities ||
        configuredInstance.requiredCapabilities.some((capability) => !bindingCapabilities.includes(capability))
      ) {
        throw new Error('UAR admitted the run without the configured capabilities')
      }
      if (
        configuredInstance.runtimeCredentialRef &&
        binding.credentialRef !== configuredInstance.runtimeCredentialRef
      ) {
        throw new Error('UAR admitted the run with a different credential reference')
      }
      if (typeof binding.bindingId === 'string') placement.bindingId = binding.bindingId
      if (typeof binding.bindingRevision === 'number') placement.bindingRevision = binding.bindingRevision
      placement.sourceRunId = created.run_id
      this.reattaching = false
      this.attachedGeneration = sidecar.generation
      const resumeToken = encodeUarSessionPlacement(placement)
      if (this.emittedResumeToken !== resumeToken) {
        this.emittedResumeToken = resumeToken
        this.eventQueue.push({ type: 'resume-token', token: resumeToken })
      }
      const abort = new AbortController()
      this.runningTurn = { runId: created.run_id, generation: sidecar.generation, abort }
      admitted()
      try {
        const adapter = new UarAguiAdapter({
          sessionId: this.input.sessionId,
          agentId: this.input.agentId,
          runId: created.run_id,
          generation: sidecar.generation,
          endpoint: sidecar,
          principal: this.principal,
          signal: abort.signal,
          bridge,
          projection,
          emit: (event) =>
            this.eventQueue.push(event.type === 'error' ? { ...event, error: projection.error(event.error) } : event),
          isClosed: () => this.closed
        })
        let streamError: unknown = new Error('UAR stream ended before a terminal event')
        for (let attempt = 0; attempt < 2 && !adapter.isTerminal(); attempt += 1) {
          const replayCursor = adapter.replayCursor()
          if (attempt > 0) adapter.prepareReconnect()
          try {
            const stream = await application
              .get('UarSidecarService')
              .requestInstance(sidecar, `${created.stream_url}?stream_mode=agui_spec`, this.principal, {
                signal: abort.signal,
                headers: { 'last-event-id': attempt > 0 ? replayCursor : '0' }
              })
            if (!stream.ok) throw await this.responseError(stream, 'UAR stream failed', projection)
            await adapter.consume(stream)
            streamError = new Error('UAR stream ended before a terminal event')
          } catch (error) {
            streamError = projection.error(error)
          }
          if (adapter.isTerminal()) break
          if (this.closed || abort.signal.aborted) {
            adapter.interrupt(streamError)
            throw streamError
          }
        }
        if (!adapter.isTerminal()) {
          adapter.interrupt(streamError)
          throw streamError
        }
      } finally {
        if (this.runningTurn?.runId === created.run_id) this.runningTurn = undefined
      }
    } catch (error) {
      throw projection.error(error)
    } finally {
      await closeBridge()
    }
  }

  private async createMcpBridge(
    session: AgentSessionEntity,
    agent: AgentEntity,
    admissionPrincipalId: string,
    workspace: string,
    snapshots: McpServerSnapshotMap,
    getProjection: () => UarSecretProjection
  ): Promise<UarHostMcpBridge> {
    await warmAgentMcpToolCatalogs(agent.mcps ?? [])
    const linkedChannel = resolveLinkedNotifyChannel(session.id, agent.id)
    const mountedServers = resolveMountedMcpServers(agent, {
      browserEnabled: application.get('PreferenceService').get('app.browser.agent_control.enabled'),
      channelLinked: linkedChannel !== null
    })
    const agentDataPath = await ensureAgentDataDirectory(application.getPath('feature.agents.data'), agent.id)
    return createUarHostMcpBridge(
      buildAgentMcpServers(
        session,
        agent,
        mountedServers,
        snapshots,
        linkedChannel,
        agentDataPath,
        this.input.knowledgeBaseIds,
        undefined,
        this.providerModelId,
        {
          text: (value) => getProjection().text(value),
          value: (value) => getProjection().value(value),
          error: (value) => getProjection().error(value)
        }
      ),
      {
        sessionId: session.id,
        ownerId: this.principal,
        principalId: admissionPrincipalId,
        workspace,
        authorityProvider: await createUarAuthorityProvider(),
        persistLifecycle: (snapshot) => uarApprovalLifecycleStore.persist(snapshot),
        disposition: (toolName) => resolveUarHostToolDisposition(session.id, agent.id, toolName)
      },
      (error) => logger.warn('UAR host MCP request failed', { error: getProjection().error(error) }),
      getProjection
    )
  }

  private buildInput(input: AgentRuntimeUserInput): string {
    const content = buildAgentUserContent(input.message)
    return input.systemReminder ? wrapSteerReminder(content) : content
  }

  private buildArtifact(
    agent: NonNullable<ReturnType<typeof agentService.getAgent>>,
    assignment: ResolvedUarModelAssignment,
    skillIds: readonly string[],
    projection: UarSecretProjection
  ): UarAgentArtifact {
    return {
      version: '1.0.0',
      kind: 'agent',
      id: agent.id,
      metadata: {
        title: agent.name,
        description: agent.description ?? '',
        tags: ['the-boss', 'uar']
      },
      runtime: { entry: 'default', protocols: {} },
      policy: {
        provider: {
          default: { provider: assignment.providerId, model: assignment.modelId },
          fallbacks: []
        },
        tools: {
          allow: ['*'],
          deny: (agent.disabledTools ?? []).map(toUarToolName),
          max_concurrent: 1,
          execution_mode: 'direct'
        },
        skills: { prefer: [...skillIds], max_active: 3 }
      },
      schemas: { inputs: null, outputs: null, state: null },
      prompt: {
        system: projection.text(agent.instructions?.trim() || 'You are a helpful, accurate assistant.'),
        instructions: []
      },
      memory: {
        conversation: { enabled: true },
        kb: { enabled: false, knowledge_bases: [], citation_required: false }
      },
      tools: { bundles: [] },
      ui: { forms: { enabled: false }, artifacts: { enabled: false, preferred_types: [] } },
      extensions: {
        'the-boss.model-assignment': {
          source: assignment.source,
          provider_id: assignment.providerId,
          model_id: assignment.modelId,
          provider_name: assignment.providerName,
          model_name: assignment.modelName,
          connected_instance: projection.text(assignment.connectedInstance),
          effective_identity: assignment.effectiveIdentity
        },
        'uar.run_policy': {
          version: 1,
          tools: {
            mode: agent.configuration?.permission_mode === 'plan' ? 'none' : 'all',
            ids: [],
            denied_ids: (agent.disabledTools ?? []).map(toUarToolName)
          },
          mcp_servers: {
            mode: 'all',
            ids: [],
            denied_ids: []
          },
          tool_approval: agent.configuration?.permission_mode === 'plan' ? 'deny' : 'ask'
        }
      }
    }
  }

  private async ensureCatalogAgent(
    agent: NonNullable<ReturnType<typeof agentService.getAgent>>,
    assignment: ResolvedUarModelAssignment | undefined,
    skillIds: readonly string[],
    projection: UarSecretProjection
  ): Promise<UarAgentArtifact> {
    const linked = agent.configuration?.uar_catalog_link
    const catalogId = linked?.agentId ?? `the-boss:${agent.id}`
    let current = await this.fetchCatalogAgent(catalogId, projection)

    if (linked?.authority === 'catalog') {
      if (!current) throw new Error(`UAR catalog agent "${catalogId}" is no longer available`)
      const currentMetadata = this.catalogMetadata(current)
      if (linked.catalogRevision !== currentMetadata.revision) {
        this.saveCatalogLink(agent.id, {
          ...linked,
          catalogRevision: currentMetadata.revision
        })
      }
      return current
    }

    if (!assignment) throw new Error(`UAR model assignment is required for The Boss agent "${agent.id}"`)
    const desired = this.catalogCandidate(agent, catalogId, assignment, skillIds, projection)

    if (!current) {
      current = await this.createCatalogAgent(desired.artifact, projection)
      this.saveCatalogLink(agent.id, {
        schemaVersion: 1,
        agentId: catalogId,
        sourceRevision: desired.sourceRevision,
        catalogRevision: this.catalogMetadata(current).revision
      })
      return current
    }

    const currentMetadata = this.catalogMetadata(current)
    if (!linked) {
      const owned = currentMetadata.source.kind === 'the_boss' && currentMetadata.source.id === agent.id
      if (!owned || this.definitionRevision(current) !== this.definitionRevision(desired.artifact)) {
        throw new Error(
          `UAR catalog agent "${catalogId}" already exists with a different definition; resolve the catalog link in UAR settings`
        )
      }
      this.saveCatalogLink(agent.id, {
        schemaVersion: 1,
        agentId: catalogId,
        sourceRevision: desired.sourceRevision,
        catalogRevision: currentMetadata.revision
      })
      return current
    }

    const sourceChanged = linked.sourceRevision !== desired.sourceRevision
    const catalogChanged = linked.catalogRevision !== currentMetadata.revision
    if (sourceChanged && catalogChanged) {
      throw new Error(
        `The Boss agent and UAR catalog agent "${catalogId}" both changed; resolve the catalog conflict before running it`
      )
    }
    if (sourceChanged) {
      current = await this.replaceCatalogAgent(catalogId, desired.artifact, currentMetadata.revision, projection)
      this.saveCatalogLink(agent.id, {
        schemaVersion: 1,
        agentId: catalogId,
        sourceRevision: desired.sourceRevision,
        catalogRevision: this.catalogMetadata(current).revision
      })
      return current
    }
    if (catalogChanged) {
      this.saveCatalogLink(agent.id, {
        schemaVersion: 1,
        agentId: catalogId,
        sourceRevision: linked.sourceRevision,
        catalogRevision: currentMetadata.revision
      })
    }
    return current
  }

  private catalogCandidate(
    agent: NonNullable<ReturnType<typeof agentService.getAgent>>,
    catalogId: string,
    assignment: ResolvedUarModelAssignment,
    skillIds: readonly string[],
    projection: UarSecretProjection
  ): CatalogCandidate {
    const artifact = this.buildArtifact(agent, assignment, skillIds, projection)
    artifact.id = catalogId
    const sourceRevision = this.definitionRevision(artifact)
    artifact.extensions['uar.catalog'] = {
      schema_version: 1,
      revision: '',
      source: { kind: 'the_boss', id: agent.id, revision: sourceRevision }
    } satisfies UarCatalogMetadata
    return { artifact, sourceRevision }
  }

  private definitionRevision(artifact: UarAgentArtifact): string {
    // oxlint-disable-next-line no-restricted-globals -- Isolate revision normalization from the cached definition and its nested metadata.
    const value = structuredClone(artifact)
    delete value.extensions['uar.catalog']
    return this.artifactDigest(value)
  }

  private artifactDigest(value: UarAgentArtifact): string {
    return `sha256:${createHash('sha256')
      .update(JSON.stringify(this.canonicalize(value)))
      .digest('hex')}`
  }

  private canonicalize(value: unknown): unknown {
    if (Array.isArray(value)) return value.map((item) => this.canonicalize(item))
    if (value && typeof value === 'object') {
      return Object.fromEntries(
        Object.entries(value as Record<string, unknown>)
          .sort(([left], [right]) => Buffer.compare(Buffer.from(left), Buffer.from(right)))
          .map(([key, item]) => [key, this.canonicalize(item)])
      )
    }
    return value
  }

  private catalogMetadata(artifact: UarAgentArtifact): UarCatalogMetadata {
    const value = artifact.extensions['uar.catalog'] as Partial<UarCatalogMetadata> | undefined
    if (
      value?.schema_version !== 1 ||
      typeof value.revision !== 'string' ||
      !value.revision.startsWith('sha256:') ||
      !value.source ||
      typeof value.source.kind !== 'string' ||
      typeof value.source.id !== 'string'
    ) {
      throw new Error(`UAR catalog agent "${artifact.id}" has no valid revision metadata`)
    }
    return value as UarCatalogMetadata
  }

  private async fetchCatalogAgent(agentId: string, projection: UarSecretProjection): Promise<UarAgentArtifact | null> {
    const response = await this.runtimeRequest(`/api/agents/${encodeURIComponent(agentId)}`)
    if (response.status === 404) return null
    if (!response.ok) throw await this.responseError(response, 'UAR catalog lookup failed', projection)
    return (await response.json()) as UarAgentArtifact
  }

  private async createCatalogAgent(
    artifact: UarAgentArtifact,
    projection: UarSecretProjection
  ): Promise<UarAgentArtifact> {
    const response = await this.runtimeRequest('/api/agents', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(artifact)
    })
    if (!response.ok) throw await this.responseError(response, 'UAR catalog registration failed', projection)
    return (await response.json()) as UarAgentArtifact
  }

  private async replaceCatalogAgent(
    agentId: string,
    artifact: UarAgentArtifact,
    expectedRevision: string,
    projection: UarSecretProjection
  ): Promise<UarAgentArtifact> {
    const response = await this.runtimeRequest(`/api/agents/${encodeURIComponent(agentId)}`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', 'if-match': `"${expectedRevision}"` },
      body: JSON.stringify(artifact)
    })
    if (response.status === 409) {
      throw new Error(
        `UAR catalog agent "${agentId}" changed while The Boss was updating it; reload and resolve the conflict`
      )
    }
    if (!response.ok) throw await this.responseError(response, 'UAR catalog update failed', projection)
    return (await response.json()) as UarAgentArtifact
  }

  private saveCatalogLink(agentId: string, link: UarCatalogLink): void {
    const updated = agentService.updateUarCatalogLink(agentId, link)
    if (!updated) throw new Error(`The Boss agent "${agentId}" disappeared while linking its UAR catalog definition`)
  }

  private resolveCatalogAssignment(
    artifact: UarAgentArtifact,
    desired: ResolvedUarModelAssignment
  ): ResolvedUarModelAssignment {
    const selection = artifact.policy.provider.default
    if (selection.provider === desired.providerId && selection.model === desired.modelId) return desired
    return {
      source: 'uar',
      providerId: selection.provider,
      modelId: selection.model,
      providerName: selection.provider,
      modelName: selection.model,
      effectiveIdentity: `${selection.provider}/${selection.model}`,
      connectedInstance: 'Universal Agent Runtime'
    }
  }

  private catalogOwnedAssignment(artifact: UarAgentArtifact): ResolvedUarModelAssignment {
    const selection = artifact.policy.provider.default
    return {
      source: 'uar',
      providerId: selection.provider,
      modelId: selection.model,
      providerName: selection.provider,
      modelName: selection.model,
      effectiveIdentity: `${selection.provider}/${selection.model}`,
      connectedInstance: 'Universal Agent Runtime'
    }
  }

  private hasCompletedSourceRun(sourceRunId: string): boolean {
    const token = this.input.resumeToken
    if (!token) return false
    const sourceMessages = agentSessionMessageService.listUarResumeMessageIds(this.input.sessionId, token)
    const completed = this.loadSessionMessages().some(
      (message) =>
        message.role === 'assistant' &&
        (message.status === 'success' ||
          (message.status === 'paused' && !(message.data.parts ?? []).some((part) => isToolUIPart(part)))) &&
        sourceMessages.has(message.id) &&
        !(message.data.parts ?? []).some(
          (part) => isToolUIPart(part) && !['output-available', 'output-error', 'output-denied'].includes(part.state)
        )
    )
    if (!completed) return false
    return !uarApprovalLifecycleStore
      .snapshot(this.input.sessionId)
      .some(
        (admission) =>
          (admission.rootRunId === sourceRunId || admission.executingRunId === sourceRunId) &&
          !['succeeded', 'failed', 'denied', 'cancelled', 'invalidated'].includes(admission.state)
      )
  }

  private loadHistory(excludeMessageId: string): UarHistoryMessage[] {
    return buildUarHostHistory(this.loadSessionMessages(), excludeMessageId)
  }

  private loadSessionMessages(): AgentSessionMessageEntity[] {
    const newestFirst: AgentSessionMessageEntity[] = []
    let cursor: string | undefined
    do {
      const page = agentSessionMessageService.listSessionMessages(this.input.sessionId, {
        cursor,
        limit: HISTORY_PAGE_SIZE
      })
      newestFirst.push(...page.items)
      cursor = page.nextCursor
    } while (cursor && newestFirst.length < HISTORY_LIMIT)

    return newestFirst.slice(0, HISTORY_LIMIT).reverse()
  }

  private async resolveSkillIds(agentId: string): Promise<string[]> {
    const skills = await skillService.list({ agentId })
    return skills
      .filter((skill) => skill.isEnabled && skill.source === 'builtin')
      .map((skill) => `builtin::${skill.name}`)
      .sort()
  }

  private mapReasoningEffort(): 'none' | 'low' | 'medium' | 'high' | 'max' | undefined {
    switch (this.input.reasoningEffort) {
      case 'none':
        return 'none'
      case 'minimal':
      case 'low':
        return 'low'
      case 'medium':
        return 'medium'
      case 'high':
        return 'high'
      case 'xhigh':
      case 'max':
      case 'ultra':
        return 'max'
      default:
        return undefined
    }
  }

  private async signature(
    modelId: AgentRuntimeConnectInput['modelId'] = this.providerModelId,
    reasoningEffort: AgentRuntimeConnectInput['reasoningEffort'] = this.input.reasoningEffort
  ): Promise<string> {
    const storedAgent = agentService.getAgent(this.input.agentId)
    const session = agentSessionService.getById(this.input.sessionId)
    if (!storedAgent?.model) throw new Error('UAR agent is unavailable')
    const { agent } = await application.get('PrometheusIntegrationService').resolveSession(session, storedAgent)
    const linkedChannel = resolveLinkedNotifyChannel(session.id, agent.id)
    const mcpServers = (agent.mcps ?? []).map((idOrName) => mcpServerService.findByIdOrName(idOrName) ?? idOrName)
    const skillIds = await this.resolveSkillIds(agent.id)
    const runtimeConfiguration = { ...agent.configuration }
    delete runtimeConfiguration.uar_catalog_link
    return createHash('sha256')
      .update(
        JSON.stringify([
          agent.id,
          agent.name,
          agent.description,
          agent.instructions,
          agent.model,
          agent.planModel,
          agent.smallModel,
          runtimeConfiguration,
          [...(agent.disabledTools ?? [])].sort(),
          modelId,
          reasoningEffort ?? 'default',
          session.workspace,
          mcpServers,
          skillIds,
          linkedChannel,
          application.get('PreferenceService').get('app.browser.agent_control.enabled'),
          [...(this.input.knowledgeBaseIds ?? [])].sort(),
          this.placement?.instanceId
        ])
      )
      .digest('hex')
  }

  private runtimeRequest(pathname: string, init: RequestInit = {}): Promise<Response> {
    if (!this.endpoint) return Promise.reject(new Error('UAR session placement is unavailable'))
    return application.get('UarSidecarService').requestInstance(this.endpoint, pathname, this.principal, init)
  }

  private async responseError(response: Response, prefix: string, projection: UarSecretProjection): Promise<Error> {
    const detail = projection
      .text(await response.text())
      .slice(0, 1_000)
      .trim()
    return new Error(`${prefix} (HTTP ${response.status})${detail ? `: ${detail}` : ''}`)
  }
}
