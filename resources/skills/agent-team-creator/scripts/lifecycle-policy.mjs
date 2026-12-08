import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { sep } from 'node:path';
import { integer, object, strings, text } from './state-validation.mjs';
import { selectModel } from './models.mjs';
export const lifecycleVersion = 'staged-agent-team-lifecycle/v1';
export class LifecycleBlock extends Error {
    reasonCode;
    recovery;
    constructor(reasonCode, recovery) {
        super(reasonCode + ': ' + recovery);
        this.reasonCode = reasonCode;
        this.recovery = recovery;
    }
}
export function block(code, recovery) {
    throw new LifecycleBlock(code, recovery);
}
export function digest(bytes) {
    return createHash('sha256').update(bytes).digest('hex');
}
export function canonical(value) {
    if (Array.isArray(value))
        return '[' + value.map(canonical).join(',') + ']';
    if (value !== null && typeof value === 'object')
        return ('{' +
            Object.keys(value)
                .sort()
                .map(key => JSON.stringify(key) + ':' + canonical(value[key]))
                .join(',') +
            '}');
    return JSON.stringify(value);
}
export function rows(value, label) {
    if (!Array.isArray(value))
        throw Error(label + ' must be an array');
    return value.map(item => object(item, label));
}
export function named(value, id, label) {
    const matches = rows(value, label).filter(row => row.id === id);
    if (matches.length !== 1)
        block('amendment-required', 'Resolve the exact authorized ' + label + ' entry for ' + id);
    return matches[0];
}
// Injected by the operator/harness. A portable request can never choose its authority file.
export function authority(project, teamId) {
    const authorityFile = process.env.PROMETHEUS_TEAM_AUTHORITY;
    if (!authorityFile)
        block('amendment-required', 'Bind the existing operator policy and host observations before applying this roster.');
    const root = realpathSync(project);
    const file = realpathSync(authorityFile);
    if (file === root || file.startsWith(root + sep) || !statSync(file).isFile())
        block('amendment-required', 'Use an operator-controlled authority file outside the assignment workspace.');
    const value = object(JSON.parse(readFileSync(file, 'utf8')), 'operator authority');
    if (value.schemaVersion !== 1 ||
        value.teamId !== teamId ||
        realpathSync(text(value.project, 'authority.project')) !== root)
        block('amendment-required', 'Bind authority for this exact project and team.');
    return value;
}
export function boundedPath(value) {
    const path = text(value, 'write boundary');
    if (path.includes('\\') || path.includes(':') || path.split('/').some(p => !p || p === '.' || p === '..'))
        throw Error('Expected a canonical project-relative path or namespaced resource');
    return path;
}
export function covers(parent, child) {
    return parent === child || child.startsWith(parent + '/');
}
export function checkBudget(value, ceiling) {
    const budget = object(value, 'assignment budget'), max = object(ceiling, 'authorized budget');
    for (const field of [
        'contextTokens',
        'reasoningTokens',
        'outputTokens',
        'seconds',
        'costMicros',
        'quota',
        'retries',
    ]) {
        if (integer(budget[field], field) > integer(max[field], field))
            block('amendment-required', 'Use the existing amendment procedure for a larger ' + field + ' ceiling.');
    }
    return budget;
}
export function deploymentIdentity(policy, routeId) {
    const row = named(policy.routes, routeId, 'configured route');
    const alias = text(row.alias ?? row.id, 'configured alias');
    const catalog = policy.catalog
        ? rows(object(policy.catalog, 'catalog').models, 'catalog models').find(m => m.id === alias)
        : null;
    return {
        routeId,
        alias,
        provider: row.provider ?? catalog?.provider ?? null,
        model: row.model ?? catalog?.catalogId ?? alias,
        revision: row.modelRevision ?? null,
        accountClass: row.accountClass ?? null,
        harness: row.harness,
    };
}
// Native #295 reports bind the slice once at the report root and keep per-role rows inside admissions.
function admissionRows(value, sliceId) {
    const reports = Array.isArray(value) ? value : [value];
    const matches = [];
    let bound = false;
    for (const candidate of reports) {
        const report = object(candidate, 'capability route admission');
        if (text(report.sliceId, 'admission slice ID') !== sliceId)
            continue;
        bound = true;
        if (report.schemaVersion === 'factory-capability-route-admission/v1') {
            matches.push(...rows(report.admissions, 'route admissions'));
        }
        else {
            text(report.role, 'admission role');
            text(report.routeId, 'admission route');
            matches.push(report);
        }
    }
    return bound ? matches : null;
}
export function routeDecision(brief, policy, state, boundRoute) {
    const taskPolicy = state.tasks.find(task => task.id === brief.id)?.modelPolicy ?? {};
    const admissions = admissionRows(policy.routeAdmissions ?? [], text(brief.id, 'assignment'));
    const req = object(brief.requirements, 'role requirements');
    const budget = object(brief.budget, 'budget');
    const failures = [], eligible = [];
    const required = strings(req.capabilities, 'required capabilities');
    for (const row of rows(policy.routes, 'configured routes')) {
        const id = text(row.id, 'route id');
        const caps = strings(row.capabilities, 'route capabilities');
        const alias = text(row.alias ?? id, 'configured alias');
        const catalog = policy.catalog
            ? rows(object(policy.catalog, 'normalized route catalog').models, 'catalog models').find(m => m.id === alias)
            : null;
        const configured = {
            id: alias,
            available: row.authorized === true,
            capabilities: Object.fromEntries(caps.map(cap => [cap, true])),
            pricing: row.pricing ?? {},
            tier: row.tier ?? null,
        };
        const selected = object(selectModel(state.team, text(brief.owner, 'owner'), rows(brief.skills, 'skill pins').map(s => text(s.id, 'skill id')), taskPolicy, {
            schemaVersion: 1,
            models: [catalog ?? configured],
        }), 'layered role model selection');
        const priorRows = admissions?.filter(a => a.role === brief.owner && a.routeId === id) ?? [];
        const prior = priorRows.length === 1 ? priorRows[0] : undefined;
        const metadata = rows(row.metadata ?? [], 'registry source snapshots');
        const registryLimits = metadata
            .filter(m => typeof m.contextWindow === 'number' &&
            typeof m.observedAt === 'string' &&
            Number.isFinite(Date.parse(m.observedAt)))
            .map(m => Number(m.contextWindow));
        const effectiveContext = Math.min(integer(row.deploymentContext, 'observed deployment window'), ...registryLimits);
        const identity = {
            alias,
            resolvedProvider: row.provider ?? null,
            resolvedModel: row.model ?? catalog?.catalogId ?? null,
            revision: row.modelRevision ?? null,
            accountClass: row.accountClass ?? null,
            harness: row.harness,
            effectiveContext,
            metadata,
            provenance: row.receipt ?? null,
        };
        const data = strings(row.dataClasses, 'allowed data classes');
        let reason = '';
        if (row.authorized !== true || row.entitled !== true || row.invocable !== true)
            reason = 'route-unauthorized';
        else if (policy.catalog && !catalog)
            reason = 'route-unauthorized';
        else if (!selected.selected)
            reason = 'route-capability';
        else if (admissions && !prior)
            reason = 'route-unauthorized';
        else if (prior && prior.status !== 'ready')
            reason = prior.reasonCode === 'blocked-data-policy' ? 'route-policy' : 'route-budget';
        else if (!data.includes(text(req.dataClass, 'data class')) || ((req.localOnly === true || policy.localOnly === true) && row.local !== true))
            reason = 'route-policy';
        else if (row.harness !== brief.harness || (req.override === true && row.override !== true))
            reason = 'route-binding';
        else if (required.some(cap => !caps.includes(cap)))
            reason = 'route-capability';
        else if (req.independentOf && (!row.contextId || row.contextId === req.independentOf))
            reason = 'route-independence';
        else if (integer(budget.contextTokens, 'input') +
            integer(budget.outputTokens, 'output') +
            integer(budget.reasoningTokens, 'reasoning') >
            effectiveContext ||
            Number(budget.outputTokens) > integer(row.maxOutput, 'max output'))
            reason = 'route-context';
        else if (integer(row.worstCaseCostMicros, 'cost estimate') > integer(budget.costMicros, 'cost ceiling') ||
            integer(row.worstCaseQuota, 'quota estimate') > integer(budget.quota, 'quota ceiling') ||
            integer(row.worstCaseSeconds, 'time estimate') > integer(budget.seconds, 'time ceiling'))
            reason = 'route-budget';
        if (reason)
            failures.push({ id, reasonCode: reason, identity });
        else
            eligible.push({
                id,
                identity,
                priorAdmission: prior ?? null,
                modelRevision: row.modelRevision ?? null,
                observations: row.observations ?? [],
                worstCaseCostMicros: row.worstCaseCostMicros,
                worstCaseSeconds: row.worstCaseSeconds,
                worstCaseQuota: row.worstCaseQuota,
            });
    }
    // Only paired observations on this workload and actual harness count for ranking.
    const score = (row) => {
        const results = rows(row.observations ?? [], 'observations').filter(r => r.profile === req.profile &&
            r.harness === brief.harness &&
            r.routeId === row.id &&
            r.modelRevision === row.modelRevision &&
            typeof r.observedAt === 'string' &&
            Number.isFinite(Date.parse(r.observedAt)));
        return results.length ? results.filter(r => r.correct === true).length / results.length : -1;
    };
    eligible.sort((a, b) => score(b) - score(a) ||
        Number(a.worstCaseCostMicros) - Number(b.worstCaseCostMicros) ||
        Number(a.worstCaseSeconds) - Number(b.worstCaseSeconds) ||
        String(a.id).localeCompare(String(b.id)));
    const selected = boundRoute === undefined ? eligible[0] : eligible.find(route => route.id === boundRoute);
    return {
        selected: selected ?? null,
        fallback: eligible.find(route => route !== selected) ?? null,
        eligible: eligible.map(r => r.id),
        rejected: failures,
        confidence: selected && score(selected) >= 0 ? 'observed' : 'provisional',
        reasonCode: eligible.length ? 'route-selected' : (failures[0]?.reasonCode ?? 'route-unauthorized'),
    };
}
