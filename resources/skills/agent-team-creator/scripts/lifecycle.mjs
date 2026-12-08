import { redistribute } from './roster-lineage.mjs';
import { realpathSync } from 'node:fs';
import { checkLegacyClaims, integer, object, owner, strings, text } from './state-validation.mjs';
import { authority, block, canonical, checkBudget, covers, digest, named, deploymentIdentity, rows } from './lifecycle-policy.mjs';
import { validateTeam } from './validation.mjs';
import { recordEvent } from './state-tasks.mjs';
import { bindings, observedTask, briefFor, checkConflicts, lifecycleDecision } from './roster/assignments.mjs';
export { reserveEffect, lifecycleDecision, provisionChanged, admitTask } from './roster/assignments.mjs';
function recordedRoute(state, assignment) {
    const event = state.events.slice().reverse().find(e => e.kind === 'roster.route-observed' &&
        e.detail.taskId === assignment.id && e.detail.generation === assignment.generation);
    return event ? object(event.detail.selection, 'recorded route decision') : null;
}
export function assess(state, input) {
    const suggestions = [];
    for (const task of state.tasks) {
        if (task.status === 'blocked')
            suggestions.push({
                task: task.id,
                trigger: 'blocker',
                actions: ['keep', 'reassign', 'split'],
                evidence: task.evidence,
                remaining: task.remaining,
            });
        const assignment = bindings(state).find(a => a.id === task.id);
        if (assignment && !['complete', 'cancelled'].includes(task.status)) {
            const budget = object(assignment.budget, 'remaining budget');
            const selection = recordedRoute(state, assignment);
            const route = selection?.selected ? object(selection.selected, 'observed route') : null;
            const exhausted = route
                ? Number(budget.quota) < Number(route.worstCaseQuota) ||
                    Number(budget.costMicros) < Number(route.worstCaseCostMicros) ||
                    Number(budget.seconds) < Number(route.worstCaseSeconds)
                : budget.seconds === 0 || (budget.quota === 0 && budget.costMicros !== 0);
            if (exhausted)
                suggestions.push({
                    task: task.id,
                    trigger: 'exhausted-budget',
                    actions: ['keep', 'change-route', 'scale-down'],
                    evidence: task.evidence,
                });
        }
    }
    const actions = {
        'duplicate-work': ['merge', 'remove'],
        'unowned-work': ['add', 'reassign'],
        'conflicting-work': ['reassign', 'split'],
        'persistent-disagreement': ['add', 'change-route'],
        'exhausted-budget': ['change-route', 'scale-down'],
        'dependency-changed': ['keep', 'split', 'merge'],
    };
    for (const signal of rows(input.signals ?? [], 'review signals')) {
        const reason = text(signal.trigger, 'suggestion trigger');
        if (!Object.hasOwn(actions, reason))
            throw Error('Unsupported review trigger');
        const evidence = strings(signal.evidence, 'suggestion evidence');
        if (!evidence.length)
            throw Error('Supply observable evidence for an operator suggestion');
        suggestions.push({ task: text(signal.task, 'task'), trigger: reason, evidence, actions: actions[reason] });
    }
    return {
        decision: lifecycleDecision(state, 'execute', 'suggested', 'review-suggested'),
        suggestions,
        rosterRevision: state.lifecycle?.revision ?? 0,
    };
}
const spendFields = ['seconds', 'quota', 'costMicros', 'retries'];
export function accountUsage(state, input) {
    const project = text(state.lifecycle?.project, 'project');
    const policy = authority(project, state.team.id), receipt = named(policy.usage ?? [], text(input.receiptId, 'usage receipt'), 'host usage receipt');
    const previous = state.events.find(e => e.kind === 'roster.usage' && e.detail.receiptId === receipt.id);
    const receiptHash = digest(canonical(receipt));
    if (previous) {
        if (previous.detail.digest !== receiptHash)
            block('intent-conflict', 'Resolve the changed usage receipt with the host.');
        return;
    }
    const assignment = named(state.lifecycle.assignments, text(receipt.taskId, 'task id'), 'assignment');
    if (assignment.generation !== receipt.generation || assignment.routeRef !== receipt.routeRef)
        block('stale-result', 'Reconcile late usage with the original assignment and effect inventory.');
    const budget = object(assignment.budget, 'remaining budget'), used = object(receipt.used, 'observed usage');
    for (const field of spendFields)
        budget[field] = Math.max(0, integer(budget[field], field) - integer(used[field], field));
    recordEvent(state, 'roster.usage', {
        taskId: assignment.id,
        receiptId: receipt.id,
        digest: receiptHash,
        generation: assignment.generation,
        used,
        remaining: { ...budget },
    });
}
export function contextFor(state, id) {
    const assignment = named(state.lifecycle?.assignments, id, 'assignment');
    const task = state.tasks.find(t => t.id === id);
    const accepted = state.events
        .slice()
        .reverse()
        .find(e => e.kind === 'roster.applied');
    const decision = recordedRoute(state, assignment);
    const install = state.events
        .slice()
        .reverse()
        .find(e => e.kind === 'roster.skills-observed' && e.detail.taskId === id && e.detail.generation === assignment.generation);
    return {
        teamId: state.team.id,
        rosterRevision: state.lifecycle.revision,
        intentId: accepted?.detail.id ?? null,
        routeDecision: decision,
        assignment,
        scope: assignment.scope,
        workspace: state.lifecycle.project,
        owner: task.owner,
        taskRevision: task.revision,
        evidence: task.evidence,
        remaining: task.remaining,
        remainingBudget: assignment.budget,
        usageReceipts: state.events
            .filter(e => e.kind === 'roster.usage' && e.detail.taskId === id)
            .map(e => e.detail),
        skillReceipts: install?.detail.receipts ?? [],
        sources: state.lifecycle.sources ?? [],
        findings: state.lifecycle.findings ?? [],
        origin: state.lifecycle.origin ?? null,
        assumptions: state.lifecycle.assumptions ?? [],
        openQuestions: state.lifecycle.openQuestions ?? [],
    };
}
// Compare the next accepted capability assignments against the existing roster without launching work.
export function discoveryDraft(state, input) {
    const project = realpathSync(text(input.project, 'project')), policy = authority(project, state.team.id);
    const lead = text(input.leadAssignment, 'lead assignment');
    const questions = new Set(), changes = [];
    for (const p of rows(policy.assignments, 'allowed assignments')) {
        const role = rows(p.roles, 'authorized seats').find(r => r.discoveryReadOnly === true && strings(r.checkpoints, 'checkpoints').includes('discovery'));
        if (!role)
            continue;
        const brief = object(role.brief, 'discovery brief');
        if (p.id !== lead &&
            (role.independentlyUseful !== true || !brief.question || questions.has(String(brief.question))))
            continue;
        questions.add(text(brief.question, 'discovery question'));
        changes.push({
            id: p.id,
            owner: role.id,
            action: 'add',
            reason: p.id === lead
                ? 'Lead owns the goal and findings handoff.'
                : 'Independently answerable question: ' + String(brief.question),
        });
    }
    if (!changes.some(c => c.id === lead))
        block('amendment-required', 'Identify an authorized lead discovery brief.');
    return {
        project,
        checkpoint: 'discovery',
        expectedRevision: state.revision,
        expectedRosterRevision: state.lifecycle?.revision ?? 0,
        goal: text(input.goal ?? state.team.outcome, 'operator goal'),
        origin: input.origin ?? null,
        changes,
        sources: strings(input.sources ?? [], 'goal or story references'),
    };
}
export function planDiff(state, input) {
    const prior = bindings(state), desired = rows(input.desired, 'adopted capability assignments');
    const changes = desired.map(row => {
        const id = text(row.id, 'slice'), previous = prior.find(a => a.id === id);
        const change = previous
            ? previous.owner !== row.owner
                ? 'reassign'
                : row.routeRef && row.routeRef !== previous.routeRef
                    ? 'change-route'
                    : row.revised === true
                        ? 'reassign'
                        : 'keep'
            : 'add';
        return {
            id,
            owner: text(row.owner, 'role'),
            action: change,
            reason: text(row.reason, 'evidence for decision'),
            ...(row.routeRef ? { routeRef: row.routeRef } : {}),
        };
    });
    for (const a of prior.filter(a => !desired.some(d => d.id === a.id))) {
        const retired = named(input.retired ?? [], String(a.id), 'retirement reason');
        changes.push({ id: a.id, action: 'remove', reason: text(retired.reason, 'retirement evidence') });
    }
    return {
        project: input.project,
        expectedRevision: state.revision,
        expectedRosterRevision: state.lifecycle?.revision ?? 0,
        checkpoint: 'plan',
        goal: input.goal ?? state.lifecycle?.goal ?? state.team.outcome,
        sources: strings(input.sources, 'adopted story, findings and plan references'),
        changes,
    };
}
export function applyRoster(state, request) {
    const checkpoint = text(request.checkpoint, 'checkpoint');
    if (!['discovery', 'plan', 'execute'].includes(checkpoint))
        throw Error('Unknown checkpoint');
    if (checkpoint === 'discovery' && state.lifecycle?.checkpoint && state.lifecycle.checkpoint !== 'discovery')
        block('revision-conflict', 'Use an execution reassessment for an existing plan.');
    if (state.lifecycle?.checkpoint === 'execute' && checkpoint === 'plan')
        block('revision-conflict', 'Apply live changes at the execution checkpoint.');
    const liveRevision = state.lifecycle?.checkpoint === 'plan' || state.lifecycle?.checkpoint === 'execute';
    const project = realpathSync(text(request.project, 'project'));
    const policy = authority(project, state.team.id);
    if (state.lifecycle && state.lifecycle.project !== project)
        block('amendment-required', 'Use the original project binding.');
    if (state.lifecycle?.goal &&
        request.goal !== undefined &&
        request.goal !== state.lifecycle.goal &&
        request.goal !== policy.amendedGoal)
        block('amendment-required', 'Bind the changed promise to the existing approved amendment before applying it.');
    for (const id of strings(request.addRoles ?? [], 'new roster roles')) {
        if (state.team.roles.some(r => r.id === id))
            continue;
        const definition = named(policy.roleDefinitions ?? [], id, 'approved role definition');
        state.team = validateTeam({ ...state.team, roles: [...state.team.roles, definition] });
    }
    const deployments = new Map(rows(state.lifecycle?.deployments ?? [], 'accepted deployments').map(r => [r.id, r]));
    const briefCeilings = new Map(rows(state.lifecycle?.briefCeilings ?? [], 'accepted host ceilings').map(entry => [String(entry.id), object(entry.budget, 'host ceiling')]));
    const edits = rows(request.changes, 'roster changes');
    const current = bindings(state), byId = new Map(current.map(a => [a.id, a]));
    if (request.expectedRosterRevision !== integer(state.lifecycle?.revision ?? 0, 'roster revision'))
        block('revision-conflict', 'Re-read the current roster revision before applying this intent.');
    const touched = new Set(), receipts = [];
    for (const edit of edits) {
        const id = text(edit.id, 'assignment'), action = text(edit.action, 'action');
        if (touched.has(id))
            throw Error('Multiple edits for the same assignment');
        touched.add(id);
        if (!['keep', 'add', 'remove', 'reassign', 'split', 'merge', 'change-route', 'scale-down'].includes(action))
            throw Error('Unsupported roster action');
        text(edit.reason, 'decision reason');
        const old = byId.get(id);
        const task = state.tasks.find(t => t.id === id);
        const retiring = action === 'remove' ||
            (action === 'scale-down' && edit.retire === true) ||
            ((action === 'merge' || action === 'split') && edit.retire === true);
        if (retiring && !old)
            throw Error('Cannot retire an unknown assignment');
        const next = retiring ? null : briefFor(state, edit, policy, project, checkpoint);
        let amendment;
        if (edit.supersedes) {
            const grants = Array.isArray(policy.approvedAmendments) ? policy.approvedAmendments : [];
            const assignmentDigest = digest(canonical(next));
            const matching = grants.filter((g) => !!g && typeof g === 'object' && !Array.isArray(g) && g.id === edit.supersedes &&
                g.assignmentId === id && g.rosterRevision === request.expectedRosterRevision &&
                g.action === action && g.owner === (next?.owner ?? old?.owner) &&
                g.assignmentDigest === assignmentDigest);
            if (matching.length !== 1)
                block('amendment-required', 'Bind the approved amendment to this roster revision, assignment, action, owner and proposed assignment digest ' + assignmentDigest + '.');
            amendment = matching[0];
        }
        if ((action === 'add' && old) || (action === 'keep' && !old))
            throw Error('Action does not match current roster');
        const previousHostCeiling = briefCeilings.get(id);
        if (next)
            briefCeilings.set(id, structuredClone(object(next.budget, 'authorized host ceiling')));
        else
            briefCeilings.delete(id);
        if (old && next) {
            next.generation = old.generation;
            if (!amendment) {
                if (liveRevision || checkpoint === 'execute') {
                    const addedEffects = strings(next.allowedEffects, 'effects').filter(e => !strings(old.allowedEffects, 'granted effects').includes(e));
                    const addedTools = strings(next.allowedTools, 'tools').filter(t => !strings(old.allowedTools, 'granted tools').includes(t));
                    const widerScope = strings(next.writeBoundaries, 'boundaries').some(path => !strings(old.writeBoundaries, 'granted boundaries').some(prior => covers(prior, path)));
                    if (addedEffects.length || addedTools.length || widerScope)
                        block('amendment-required', 'Bind the approved permission or scope amendment before changing this live assignment.');
                }
            }
            // Preserve observed consumption across both ordinary revisions and explicit ceiling amendments.
            const budget = object(next.budget, 'proposed budget');
            const prior = object(old.budget, 'remaining budget');
            const usage = state.events.filter(e => e.kind === 'roster.usage' && e.detail.taskId === id);
            for (const field of spendFields) {
                const consumed = usage.reduce((n, e) => n + integer(object(e.detail.used, 'observed usage')[field], field), 0);
                const proposedCeiling = integer(budget[field], field);
                const previousRemaining = integer(prior[field], field);
                const approvedCeiling = previousHostCeiling ? integer(previousHostCeiling[field], field) : previousRemaining + consumed;
                if (!amendment && proposedCeiling > approvedCeiling)
                    block('amendment-required', 'Bind the authorized amendment for the increased resource ceiling.');
                const unspent = Math.max(0, proposedCeiling - consumed);
                budget[field] = amendment?.remainingBudget ? unspent : Math.min(previousRemaining, unspent);
            }
            for (const field of ['contextTokens', 'outputTokens', 'reasoningTokens']) {
                const proposed = integer(budget[field], field);
                const approved = integer((previousHostCeiling ?? prior)[field], field);
                if (!amendment && proposed > approved)
                    block('amendment-required', 'Bind the amendment for the larger token limit.');
                if (!amendment)
                    budget[field] = Math.min(proposed, integer(prior[field], field));
            }
            if (amendment?.remainingBudget !== undefined)
                next.budget = { ...checkBudget(amendment.remainingBudget, budget) };
        }
        const identity = next ? deploymentIdentity(policy, text(next.routeRef, 'selected route')) : null;
        const deployed = deployments.get(id);
        const changedDeployment = old && next && (!deployed || canonical(deployed.identity) !== canonical(identity));
        if (changedDeployment && action !== 'change-route' && old?.routeRef === next?.routeRef)
            block('route-binding', 'Review the remapped deployment through an explicit change-route intent.');
        if (old && next && canonical(old) === canonical(next) && !changedDeployment)
            continue;
        if (identity)
            deployments.set(id, { id, identity });
        else
            deployments.delete(id);
        if (action === 'keep')
            block('amendment-required', 'Preview the changed brief, route, budget or skill as an explicit revision.');
        if (task) {
            if (['complete', 'cancelled'].includes(task.status)) {
                if (old && retiring && state.events.some(e => e.detail.taskId === id &&
                    e.detail.generation === old.generation && ['roster.admitted', 'roster.effect-reserved'].includes(e.kind))) {
                    const obs = observedTask(policy, task, state);
                    receipts.push({ task: id, workerReceipt: obs.receipt, effects: obs.effects });
                }
                if (!retiring)
                    block('revision-conflict', 'Preserve terminal evidence and create a separate assignment for follow-up work.');
            }
            else {
                // Every active transfer includes host observations, even if the ledger says blocked.
                if (old || task.status !== 'pending') {
                    const obs = observedTask(policy, task, state);
                    receipts.push({ task: id, workerReceipt: obs.receipt, effects: obs.effects });
                }
                if (next) {
                    if (old) {
                        const remaining = object(old.budget, 'remaining budget'), proposed = object(next.budget, 'revised budget');
                        if (!amendment)
                            checkBudget(proposed, remaining);
                    }
                    task.owner = owner(state, next.owner);
                    task.harness = next.harness;
                    task.dependsOn = strings(next.dependsOn, 'dependencies');
                    if (task.status === 'running')
                        task.status = 'blocked';
                }
                else
                    task.status = 'cancelled';
                task.revision++;
            }
        }
        else if (next) {
            state.tasks.push({
                id,
                title: text(next.objective, 'objective'),
                owner: owner(state, next.owner),
                harness: next.harness,
                status: 'pending',
                revision: 0,
                dependsOn: strings(next.dependsOn, 'dependencies'),
                remaining: [],
                evidence: [],
            });
        }
        if (next) {
            next.generation = integer(old?.generation ?? 0, 'generation') + 1;
            byId.set(id, next);
        }
        else
            byId.delete(id);
    }
    const assignments = [...byId.values()];
    redistribute(state, current, assignments, edits, request);
    checkConflicts(assignments);
    if (!assignments.length)
        block('amendment-required', 'Retain a lead or use the existing no-team path.');
    const origin = request.origin === undefined ? state.lifecycle?.origin : request.origin;
    if (origin) {
        const story = object(origin, 'origin');
        text(story.storyId, 'story id');
        text(story.revision, 'story revision');
        if (!['draft', 'reviewed'].includes(String(story.status)) || typeof story.stale !== 'boolean')
            throw Error('Invalid story reference');
    }
    const revision = integer(state.lifecycle?.revision ?? 0, 'roster revision') + 1;
    state.lifecycle = {
        revision,
        project,
        checkpoint,
        assignments,
        deployments: [...deployments.values()],
        briefCeilings: [...briefCeilings].map(([id, budget]) => ({ id, budget })),
        sources: strings(request.sources ?? state.lifecycle?.sources ?? [], 'source references'),
        goal: text(request.goal ?? state.lifecycle?.goal, 'operator goal'),
        findings: strings(request.findings ?? state.lifecycle?.findings ?? [], 'findings'),
        assumptions: strings(request.assumptions ?? state.lifecycle?.assumptions ?? [], 'assumptions'),
        openQuestions: strings(request.openQuestions ?? state.lifecycle?.openQuestions ?? [], 'open questions'),
        ...(origin ? { origin } : {}),
    };
    checkLegacyClaims(state);
    const why = checkpoint === 'discovery'
        ? origin && object(origin, 'story').stale === true
            ? 'story-stale'
            : origin && object(origin, 'story').status === 'draft'
                ? 'story-draft'
                : assignments.length === 1
                    ? 'single-agent'
                    : 'discovery-authorized'
        : checkpoint === 'plan'
            ? 'plan-reconciled'
            : 'transfer-applied';
    const disposition = checkpoint === 'discovery'
        ? ['story-draft', 'story-stale'].includes(why)
            ? 'suggested'
            : 'ready'
        : 'applied';
    const result = lifecycleDecision(state, checkpoint, disposition, why);
    recordEvent(state, 'roster.applied', {
        id: text(request.intentId, 'intent id'),
        requestDigest: digest(canonical(request)),
        changes: edits,
        observations: receipts,
        redistributions: request.redistributions ?? [],
        result,
    });
    return result;
}
