import { readFileSync } from 'node:fs';
import { projectFile } from '../project-files.mjs';
import { relative } from 'node:path';
import { integer, object, owner, strings, text } from '../state-validation.mjs';
import { authority, block, boundedPath, canonical, checkBudget, covers, digest, lifecycleVersion, named, routeDecision, deploymentIdentity, rows } from '../lifecycle-policy.mjs';
import { resolveSkills, type ProvisioningTransaction } from '../assigned-skills.mjs';
import { recordEvent, taskAction } from '../state-tasks.mjs';
import type { Json, ObjectValue, TeamState, TeamTask } from '../types.mjs';

export function bindings(state: TeamState): ObjectValue[] {
  return rows(state.lifecycle?.assignments ?? [], 'assignments');
}
export function reserveEffect(state: TeamState, input: ObjectValue): void {
  const assignment = named(state.lifecycle?.assignments, text(input.taskId, 'task ID'), 'assignment');
  const task = state.tasks.find(t => t.id === assignment.id);
  if (
    !task ||
    task.owner !== input.owner ||
    assignment.generation !== input.generation ||
    task.revision !== input.expectedTaskRevision ||
    task.status !== 'running'
  )
    block('stale-result', 'Read the current owner, generation and running task before recording an effect.');
  const effectId = text(input.effectId, 'stable effect ID');
  const effect = text(input.effect, 'authorized effect');
  if (!strings(assignment.allowedEffects, 'effects').includes(effect))
    block('amendment-required', 'Resolve the effect under the existing permission policy.');
  if (state.events.some(e => e.kind === 'roster.effect-reserved' && e.detail.effectId === effectId))
    block(
      'effect-uncertain',
      'Read back the originally reserved effect. A duplicate reservation cannot authorize redispatch.'
    );
  recordEvent(state, 'roster.effect-reserved', {
    effectId,
    effect,
    taskId: task.id,
    owner: task.owner,
    generation: assignment.generation!,
  });
}
export function observedTask(policy: ObjectValue, task: TeamTask, state: TeamState): ObjectValue {
  const matches = rows(policy.workers ?? [], 'worker observations').filter(
    w =>
      w.task === task.id &&
      w.owner === task.owner &&
      w.taskRevision === task.revision &&
      w.harness === task.harness
  );
  if (matches.length !== 1) block('worker-active', 'Supply one unambiguous host observation for the affected worker and revision.');
  const observation = matches[0]!;
  if (observation.fenced !== true || !observation.receipt || observation.effectsComplete !== true)
    block(
      'worker-active',
      'Quiesce the old native worker, establish that it can no longer write and read its complete effect inventory.'
    );
  if (observation.pid !== undefined) {
    const pid = integer(observation.pid, 'observed worker PID');
    if (pid <= 1) block('worker-active', 'Read the native worker process identity again.');
    try {
      process.kill(pid, 0);
      block('worker-active', 'Wait for the fenced worker to exit.');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ESRCH')
        block('worker-active', 'Wait for native quiescence or request a verifiable authority revocation.');
    }
  }
  const observations = rows(observation.effects, 'observed effects');
  if (
    observations.some(
      e => !['applied', 'definitively-absent'].includes(String(e.outcome)) || !e.id || !e.receipt
    ) ||
    new Set(observations.map(e => e.id)).size !== observations.length
  )
    block(
      'effect-uncertain',
      'Read back each outstanding effect at its authoritative destination. Keep its effect ID and do not redispatch.'
    );
  const generation = bindings(state).find(b => b.id === task.id)?.generation;
  const outstanding = state.events.filter(
    e => e.kind === 'roster.effect-reserved' && e.detail.taskId === task.id && e.detail.generation === generation
  );
  if (outstanding.some(e => !observations.some(o => o.id === e.detail.effectId)))
    block('effect-uncertain', 'Read back every reserved effect ID for the affected assignment.');
  for (const effect of observations) {
    if (effect.readbackFile) {
      let bytes: Buffer;
      try {
        bytes = readFileSync(text(effect.readbackFile, 'effect receipt path'));
      } catch {
        block('effect-uncertain', 'Inspect the recorded destination for the original effect ID.');
      }
      if (digest(bytes) !== effect.readbackSha256)
        block('effect-uncertain', 'Reconcile the changed destination receipt before transferring ownership.');
      const actual = object(JSON.parse(bytes.toString('utf8')), 'effect observation');
      if (actual.id !== effect.id || actual.outcome !== effect.outcome)
        block('effect-uncertain', 'Read back the same effect identity and outcome.');
    }
  }
  return observation;
}
export function briefFor(
  state: TeamState,
  requested: ObjectValue,
  policy: ObjectValue,
  project: string,
  checkpoint: string
): ObjectValue {
  const id = text(requested.id, 'assignment id'),
    who = owner(state, requested.owner);
  const permit = named(policy.assignments, id, 'assignment');
  const rolePermit = named(permit.roles, who, 'role');
  const brief = object(rolePermit.brief, 'approved role brief');
  if (
    brief.id !== id ||
    brief.owner !== who ||
    !strings(rolePermit.checkpoints, 'authorized checkpoints').includes(checkpoint)
  )
    block('amendment-required', 'Reconcile this assignment with its approved role and phase.');
  for (const key of ['question', 'objective', 'stopCondition', 'harness']) text(brief[key], key);
  for (const key of ['inputs', 'outputs', 'scope', 'evidence', 'allowedTools', 'allowedEffects', 'dependsOn'])
    strings(brief[key], key);
  for (const pin of rows(brief.skills, 'skill pins')) {
    for (const key of ['id', 'source', 'revision', 'reviewRef']) text(pin[key], key);
    if (!/^[a-f0-9]{64}$/.test(String(pin.digest)) || typeof pin.required !== 'boolean')
      block('skill-digest-mismatch', 'Bind every required or optional skill to its exact reviewed digest.');
  }
  checkBudget(brief.budget, permit.ceiling);
  const paths = strings(brief.writeBoundaries, 'write boundaries').map(boundedPath);
  for (const p of paths)
    if (relative(project, projectFile(project, p)).split('\\').join('/') !== p)
      block('writer-conflict', 'Resolve aliased write boundaries to a single canonical resource.');
  if (
    checkpoint === 'discovery' &&
    (strings(brief.allowedEffects, 'effects').some(e => e !== 'own-findings') ||
      paths.some(p => p !== permit.findingsPath) ||
      rolePermit.discoveryReadOnly !== true)
  )
    block('amendment-required', 'Limit discovery to read-only tools and the assigned findings artifact.');
  const route = routeDecision(brief, policy, state);
  if (!route.selected)
    block(
      String(route.reasonCode),
      'Select an eligible authorized route or revise the assignment within the existing policy.'
    );
  const selected = object(route.selected, 'selected route');
  const selectedId = requested.routeRef ?? selected.id;
  if (!strings(route.eligible, 'eligible routes').includes(text(selectedId, 'route id')))
    block('route-policy', 'Reassess the requested route and its remaining budget.');
  const assignment: ObjectValue = { id, owner: who, generation: 0, routeRef: selectedId!, writeBoundaries: paths };
  for (const key of [
    'harness',
    'objective',
    'question',
    'inputs',
    'outputs',
    'evidence',
    'dependsOn',
    'scope',
    'allowedTools',
    'allowedEffects',
    'stopCondition',
    'budget',
    'skills',
  ])
    assignment[key] = structuredClone(brief[key]!);
  return assignment;
}
export function checkConflicts(assignments: ObjectValue[]): void {
  const owners: { id: Json; path: string }[] = [];
  const byId = new Map(assignments.map(a => [text(a.id, 'assignment'), a]));
  const visited = new Set<string>();
  function visit(id: string, prior: Set<string>): void {
    if (visited.has(id)) return;
    const row = byId.get(id);
    if (!row || prior.has(id)) block('amendment-required', 'Resolve missing or cyclic dependencies in the plan.');
    const chain = new Set(prior).add(id);
    for (const dep of strings(row.dependsOn, 'dependencies')) visit(dep, chain);
    visited.add(id);
  }
  for (const a of assignments) {
    visit(text(a.id, 'assignment'), new Set());
    for (const p of strings(a.writeBoundaries, 'boundaries')) {
      if (
        owners.some(
          other =>
            other.id !== a.id &&
            (covers(other.path.toLowerCase(), p.toLowerCase()) ||
              covers(p.toLowerCase(), other.path.toLowerCase()))
        )
      )
        block('writer-conflict', 'Assign overlapping paths or resources to one active writer.');
      owners.push({ id: a.id!, path: p });
    }
  }
}
export function lifecycleDecision(
  state: TeamState,
  checkpoint: string,
  decision: string,
  reasonCode: string,
  recovery: string | null = null
): ObjectValue {
  const result: ObjectValue = {
    schemaVersion: lifecycleVersion,
    teamId: state.team.id,
    revision: integer(state.lifecycle?.revision ?? 0, 'roster revision'),
    checkpoint,
    decision,
    reasonCode,
    recovery,
    evidence: [],
    assignments: bindings(state),
  };
  if (state.lifecycle?.origin) result.origin = state.lifecycle.origin;
  result.evidence = strings(state.lifecycle?.findings ?? [], 'findings');
  return result;
}
async function provision(
  state: TeamState,
  assignment: ObjectValue,
  transaction: ProvisioningTransaction
): Promise<void> {
  const project = text(state.lifecycle!.project, 'project'),
    policy = authority(project, state.team.id);
  const identity = deploymentIdentity(policy, text(assignment.routeRef, 'route ID'));
  const accepted = rows(state.lifecycle!.deployments ?? [], 'accepted deployments').find(
    r => r.id === assignment.id
  );
  if (!accepted || canonical(identity) !== canonical(accepted.identity!))
    block(
      'route-binding',
      'The alias or deployment changed. Preview an explicit change-route intent and recheck affected skill evidence.'
    );
  const checked = briefFor(state, assignment, policy, project, text(state.lifecycle!.checkpoint, 'checkpoint'));
  checked.generation = assignment.generation!;
  const limits = object(checked.budget, 'current authorized limits'),
    remaining = object(assignment.budget, 'remaining budget');
  checkBudget(remaining, limits);
  checked.budget = remaining;
  const permit = named(policy.assignments, String(assignment.id), 'assignment');
  const role = named(permit.roles, String(assignment.owner), 'role');
  const effective = routeDecision({ ...object(role.brief, 'brief'), budget: remaining }, policy, state, text(assignment.routeRef, 'bound route'));
  if (!strings(effective.eligible, 'eligible routes').includes(String(assignment.routeRef))) {
    const rejected = rows(effective.rejected, 'rejected routes').find(r => r.id === assignment.routeRef);
    block(
      String(rejected?.reasonCode ?? 'route-budget'),
      'Refit the assignment and remaining budget before dispatch.'
    );
  }
  if (canonical(checked) !== canonical(assignment))
    block('amendment-required', 'Review the changed assignment and apply an explicit roster intent.');
  recordEvent(state, 'roster.route-observed', {
    taskId: assignment.id!,
    generation: assignment.generation!,
    selection: effective,
  });
  const receipts = await resolveSkills(project, assignment, policy, transaction);
  if (receipts.length) recordEvent(state, 'roster.skills-observed', { taskId: assignment.id!, generation: assignment.generation!, receipts });
}
export async function provisionChanged(
  before: TeamState,
  state: TeamState,
  transaction: ProvisioningTransaction
): Promise<void> {
  for (const a of bindings(state)) {
    const old = bindings(before).find(b => b.id === a.id);
    if (
      !old ||
      canonical(old) !== canonical(a) ||
      (state.lifecycle?.checkpoint === 'plan' && before.lifecycle?.checkpoint !== 'plan')
    )
      await provision(state, a, transaction);
  }
}
export async function admitTask(
  state: TeamState,
  input: ObjectValue,
  transaction: ProvisioningTransaction
): Promise<void> {
  const task = object(input.task, 'task');
  const assignment = named(state.lifecycle?.assignments, text(task.id, 'task ID'), 'assignment');
  if (assignment.owner !== task.owner || assignment.generation !== task.generation)
    block('stale-result', 'Submit a read-only note or obtain the current handoff.');
  const active = state.tasks.find(t => t.id === task.id);
  if (!active || active.revision !== task.expectedTaskRevision)
    block('stale-result', 'Re-read this assignment before dispatch.');
  const previousAdmission = active.status === 'blocked' && state.events.some(
    e => e.kind === 'roster.admitted' && e.detail.taskId === active.id && e.detail.generation === assignment.generation
  );
  if (previousAdmission) {
    const policy = authority(text(state.lifecycle!.project, 'project'), state.team.id);
    const obs = observedTask(policy, active, state);
    recordEvent(state, 'roster.redispatch-reconciled', {
      taskId: active.id, generation: assignment.generation!, workerReceipt: obs.receipt!, effects: obs.effects!,
    });
  }
  // Validate the ordinary start transition before project installation.
  taskAction(state, { ...task, action: 'start' });
  const admitted = named(state.lifecycle!.assignments, active.id, 'assignment');
  if (previousAdmission) admitted.generation = integer(admitted.generation, 'generation') + 1;
  await provision(state, admitted, transaction);
  recordEvent(state, 'roster.admitted', {
    taskId: task.id!,
    generation: admitted.generation!,
    owner: assignment.owner!,
    routeRef: assignment.routeRef!,
  });
}
