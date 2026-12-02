import type { RuntimeCommand } from '@cherrystudio/agent-runtime'
import { claudeCommandCatalog } from '@cherrystudio/agent-runtime-claude-code/commands'
import { piBuiltinCommands } from '@cherrystudio/agent-runtime-pi/commands'
import { claudeUserFacingTools } from '@shared/ai/claudecode/toolRegistry'
import { DSH_BUILTIN_TOOLS } from '@shared/ai/dshBuiltinTools'
import { isDshCompatibleModel } from '@shared/ai/dshModelCompatibility'
import { PI_BUILTIN_TOOLS, PI_TOOL_RECALL_TOOL_NAME } from '@shared/ai/piBuiltinTools'
import { isPiCompatibleModel } from '@shared/ai/piModelCompatibility'
import type { AgentPermissionMode } from '@shared/data/api/schemas/agents'
import { isManagedCherryAiDefaultModel } from '@shared/data/presets/cherryai'
import type { AgentType } from '@shared/data/types/agent'
import type { Model } from '@shared/data/types/model'
import { parseUniqueModelId } from '@shared/data/types/model'
import type { Provider } from '@shared/data/types/provider'
import { isGatewayRoutableModel, isNonChatModel } from '@shared/utils/model'

import type { SlashCommand } from './slashCommands'

export const UAR_FEATURE_DISABLED_ERROR = 'Universal Agent Runtime is disabled in this release'

/** Build-time release capability. Keeping the default enabled supports unbundled development tools. */
export function isUarEnabled(): boolean {
  return typeof __UAR_ENABLED__ === 'undefined' ? true : __UAR_ENABLED__
}

export function assertUarEnabled(): void {
  if (!isUarEnabled()) throw new Error(UAR_FEATURE_DISABLED_ERROR)
}

export interface AgentRuntimeCapabilities {
  /** i18n key for runtime selector option. */
  labelKey: string
  labelFallback: string
  /** Cherry permission modes. Native controls come from the connected CLI. */
  permissionModes: readonly AgentPermissionMode[]
  /** plan/small model fields. */
  modelTiers: boolean
  /** Heartbeat orchestration. */
  heartbeat: boolean
  knowledgeBases: boolean
  mcp: boolean
  skills: boolean
  /** Runtime's built-in tools are surfaced in the agent-tools access list (`useAgentTools`) through
   *  the Claude tool-registry pipeline. claude-only today — pi's built-ins come from `builtinTools`
   *  and are not access-controlled ClaudeToolDescriptors, so pi sets this false. */
  claudeRegistryTools: boolean
  slashCommands: readonly SlashCommand[]
  createDefaults: { permissionMode: AgentPermissionMode }
  /** Extra restriction on top of the base agent-friendly filter; null = none. `provider` is
   *  undefined for orphan models — each runtime decides fail-open vs fail-closed there. */
  isModelCompatible: ((provider: Provider | undefined, model: Model) => boolean) | null
  /** providerMetadata.cherry.transport tag stamped by the runtime's stream adapter. */
  transport: string
  /** Edit-dialog catalog rows. */
  builtinTools: (platform?: string) => readonly {
    id: string
    labelKey: string
    descriptionKey: string
    labelFallback?: string
    descriptionFallback?: string
    category: string
  }[]
}

const ALL_PERMISSION_MODES = [
  'default',
  'plan',
  'acceptEdits',
  'auto',
  'bypassPermissions'
] as const satisfies readonly AgentPermissionMode[]

export const AGENT_RUNTIME_BUILTIN_COMMANDS = {
  local: [],
  'claude-code': claudeCommandCatalog.builtinCommands,
  pi: piBuiltinCommands,
  'pi-durable': piBuiltinCommands,
  dsh: [],
  uar: []
} satisfies Record<AgentType, readonly RuntimeCommand[]>

function toSlashCommands(commands: readonly RuntimeCommand[]): SlashCommand[] {
  return commands.map(({ name, description, subcommands, goalStatus }) => ({
    command: `/${name}`,
    description,
    ...(subcommands && { subcommands }),
    ...(goalStatus && { goalStatus })
  }))
}

const DSH_BUILTIN_COMMANDS = [
  { command: '/compact', description: 'Compact conversation history to free up context' },
  { command: '/goal', description: 'Set or manage the session goal: [<objective>|edit <objective>|pause|resume|clear]' }
] as const satisfies readonly SlashCommand[]

const dshCherryTools = () =>
  claudeUserFacingTools()
    .filter((tool) => tool.name.startsWith('mcp__'))
    .map((tool) => ({
      id: tool.name,
      labelKey: `agent.tools.builtin.${tool.key}.label`,
      descriptionKey: `agent.tools.builtin.${tool.key}.description`,
      labelFallback: tool.label,
      descriptionFallback: tool.description,
      category: tool.category
    }))

const PI_CAPABILITIES = {
  labelKey: 'library.config.agent.field.runtime.option.pi',
  labelFallback: 'Pi',
  // Pi has no plan mode. Its `auto` is Cherry's own rule-based gate in the pi approval extension,
  // not Claude's model-side classifier — same user-facing promise, different mechanism.
  permissionModes: ALL_PERMISSION_MODES.filter((mode) => mode !== 'plan'),
  modelTiers: false,
  heartbeat: true,
  knowledgeBases: true,
  // Native Pi MCP tools retain Cherry's approval gate.
  mcp: true,
  skills: true,
  claudeRegistryTools: false,
  slashCommands: toSlashCommands(piBuiltinCommands),
  createDefaults: { permissionMode: 'auto' },
  // Orphan models are rejected (pre-descriptor behavior): pi needs the provider's endpoint
  // config to resolve a wire protocol, so no provider ⇒ not drivable. The managed CherryAI
  // free-quota default is barred too — like claude, pi must not drive it directly.
  isModelCompatible: (provider, model) =>
    !!provider &&
    isPiCompatibleModel(provider, model) &&
    !isManagedCherryAiDefaultModel(model.providerId, model.apiModelId ?? parseUniqueModelId(model.id).modelId),
  transport: 'pi-agent',
  builtinTools: (platform?: string) =>
    PI_BUILTIN_TOOLS.filter(
      (tool) => platform === undefined || !('platform' in tool) || tool.platform === platform
    ).map((tool) => ({
      id: tool.name,
      labelKey: `agent.tools.builtin.${tool.name}.label`,
      descriptionKey: `agent.tools.builtin.${tool.name}.description`,
      category: tool.category
    }))
} as const satisfies AgentRuntimeCapabilities

export const AGENT_RUNTIME_CAPABILITIES = {
  local: {
    labelKey: 'local_agents.title',
    labelFallback: 'Local agents',
    permissionModes: [],
    modelTiers: false,
    heartbeat: false,
    knowledgeBases: false,
    mcp: false,
    skills: false,
    claudeRegistryTools: false,
    slashCommands: [],
    createDefaults: { permissionMode: 'default' },
    isModelCompatible: () => false,
    transport: 'local-agent',
    builtinTools: () => []
  },
  'claude-code': {
    labelKey: 'library.config.agent.field.runtime.option.claude_code',
    labelFallback: 'Claude Agent',
    permissionModes: ALL_PERMISSION_MODES,
    modelTiers: true,
    heartbeat: true,
    knowledgeBases: true,
    mcp: true,
    skills: true,
    claudeRegistryTools: true,
    slashCommands: toSlashCommands(claudeCommandCatalog.builtinCommands),
    createDefaults: { permissionMode: 'auto' },
    // Claude Code reaches non-native providers through the local API Gateway, so its picker must use
    // the same routability rule as the gateway model catalog.
    isModelCompatible: (_provider, model) => isGatewayRoutableModel(model),
    transport: 'claude-agent',
    builtinTools: () =>
      claudeUserFacingTools().map((tool) => ({
        id: tool.name,
        labelKey: `agent.tools.builtin.${tool.key}.label`,
        descriptionKey: `agent.tools.builtin.${tool.key}.description`,
        labelFallback: tool.label,
        descriptionFallback: tool.description,
        category: tool.category
      }))
  },
  pi: PI_CAPABILITIES,
  'pi-durable': {
    ...PI_CAPABILITIES,
    labelKey: 'library.config.agent.field.runtime.option.pi_durable',
    labelFallback: 'Pi Durable',
    builtinTools: (platform?: string) =>
      PI_CAPABILITIES.builtinTools(platform).filter((tool) => tool.id !== PI_TOOL_RECALL_TOOL_NAME)
  },
  dsh: {
    labelKey: 'library.config.agent.field.runtime.option.dsh',
    labelFallback: 'DeepSeek Harness',
    // Plan mode is enforced by the bridge policy (dsh's own plan mode is guidance-only);
    // `auto` stays out — dsh has no model-side auto-approval classifier.
    permissionModes: ALL_PERMISSION_MODES.filter((mode) => mode !== 'auto'),
    modelTiers: false,
    heartbeat: false,
    knowledgeBases: true,
    // The complete session MCP set is bridged into approval-gated dsh native tools.
    mcp: true,
    // Enabled Cherry-managed skills mount as the composition's only skill roots (customSkillDirs).
    skills: true,
    claudeRegistryTools: false,
    slashCommands: DSH_BUILTIN_COMMANDS,
    createDefaults: { permissionMode: 'acceptEdits' },
    // Orphan models are rejected: dsh needs the provider's endpoint config to resolve a wire
    // protocol, so no provider ⇒ not drivable. The managed CherryAI default is barred like pi's.
    isModelCompatible: (provider, model) =>
      !!provider &&
      isDshCompatibleModel(provider, model) &&
      !isManagedCherryAiDefaultModel(model.providerId, model.apiModelId ?? parseUniqueModelId(model.id).modelId),
    transport: 'dsh-agent',
    builtinTools: () => [
      ...DSH_BUILTIN_TOOLS.map((tool) => ({
        id: tool.name,
        labelKey: `agent.tools.builtin.${tool.name}.label`,
        descriptionKey: `agent.tools.builtin.${tool.name}.description`,
        category: tool.category
      })),
      ...dshCherryTools()
    ]
  },
  uar: {
    labelKey: 'library.config.agent.field.runtime.option.uar',
    labelFallback: 'Universal Agent Runtime',
    permissionModes: ALL_PERMISSION_MODES,
    modelTiers: false,
    heartbeat: false,
    knowledgeBases: false,
    mcp: true,
    skills: true,
    claudeRegistryTools: false,
    slashCommands: [],
    createDefaults: { permissionMode: 'default' },
    isModelCompatible: (provider, model) => {
      if (!provider) return false
      const endpoint = model.endpointTypes?.[0] ?? provider.defaultChatEndpoint
      return (
        endpoint === 'anthropic-messages' ||
        endpoint === 'openai-chat-completions' ||
        endpoint === 'openai-responses' ||
        endpoint === 'ollama-chat'
      )
    },
    transport: 'uar-agent',
    builtinTools: () => []
  }
} as const satisfies Record<AgentType, AgentRuntimeCapabilities>

/** Channel overrides require a runtime that applies them on each turn. */
export function getChannelPermissionModes(agentType: AgentType): readonly AgentPermissionMode[] {
  if (agentType === 'dsh' || agentType === 'uar') return []
  return AGENT_RUNTIME_CAPABILITIES[agentType].permissionModes
}

export function isAgentModelSelectable(agentType: AgentType | undefined, model: Model, provider?: Provider): boolean {
  const compatible = agentType ? AGENT_RUNTIME_CAPABILITIES[agentType].isModelCompatible : undefined
  return !isNonChatModel(model) && (compatible?.(provider, model) ?? true)
}
