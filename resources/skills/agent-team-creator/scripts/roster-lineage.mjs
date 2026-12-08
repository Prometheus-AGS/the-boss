import { block, checkBudget, covers, rows } from './lifecycle-policy.mjs';
import { integer, object, strings, text } from './state-validation.mjs';
const consumable = ['seconds', 'costMicros', 'quota', 'retries'];
const limits = ['contextTokens', 'outputTokens', 'reasoningTokens'];
function invalid(message) {
    return block('amendment-required', message);
}
// Validate the whole transformation on the writer's private draft, before state
// publication or provisioning. Historical tasks and usage receipts retain their IDs.
export function redistribute(state, before, after, edits, request) {
    const topology = edits.filter(e => e.action === 'split' || e.action === 'merge');
    const members = new Set();
    const prior = new Map(before.map(a => [String(a.id), a]));
    const next = new Map(after.map(a => [String(a.id), a]));
    const tasks = new Map(state.tasks.map(t => [t.id, t]));
    for (const group of rows(request.redistributions ?? [], 'split and merge groups')) {
        const from = strings(group.from, 'predecessor assignment IDs');
        const to = rows(group.to, 'successor allocations');
        const action = from.length === 1 && to.length > 1 ? 'split'
            : from.length > 1 && to.length === 1 ? 'merge' : invalid('Identify one-to-many split or many-to-one merge.');
        const source = from.map(id => {
            const seat = prior.get(id);
            if (!seat || next.has(id) || members.has(id) || !topology.some(e => e.id === id && e.action === action && e.retire === true))
                invalid('Identify each distinct retired predecessor in the explicit topology change.');
            members.add(id);
            return seat;
        });
        const evidence = new Set(from.flatMap(id => tasks.get(id).evidence));
        const remaining = new Set(from.flatMap(id => tasks.get(id).remaining));
        const assigned = new Set();
        const available = (field) => source.map(s => integer(object(s.budget, 'remaining budget')[field], field));
        const summed = (values) => {
            const total = values.reduce((n, v) => n + v, 0);
            if (!Number.isSafeInteger(total))
                invalid('Use allocations within the supported integer range.');
            return total;
        };
        const allocations = [];
        for (const entry of to) {
            const id = text(entry.id, 'successor assignment ID');
            const seat = next.get(id);
            if (!seat || prior.has(id) || members.has(id) || !topology.some(e => e.id === id && e.action === action && e.retire !== true))
                invalid('Identify each distinct new successor in the explicit topology change.');
            members.add(id);
            for (const field of ['allowedTools', 'allowedEffects', 'writeBoundaries']) {
                const granted = source.flatMap(s => strings(s[field], field));
                if (strings(seat[field], field).some(value => !granted.some(old => field === 'writeBoundaries' ? covers(old, value) : old === value)))
                    invalid('Obtain an amendment for broader permissions before redistributing the existing grants.');
            }
            const budget = checkBudget(entry.budget, seat.budget);
            for (const field of limits)
                if (integer(budget[field], field) > Math.max(...available(field)))
                    invalid('Keep each successor within the authorized context and output limits.');
            const work = strings(entry.remaining, 'transferred work');
            const checks = strings(entry.evidence, 'applicable predecessor evidence');
            if (checks.some(ref => !evidence.has(ref)))
                invalid('Reference only evidence recorded on the predecessors.');
            for (const item of work) {
                if (!remaining.has(item) || assigned.has(item))
                    invalid('Map each unfinished item to exactly one successor.');
                assigned.add(item);
            }
            seat.budget = structuredClone(budget);
            const task = tasks.get(id);
            task.remaining = [...work];
            task.evidence = [...new Set(checks)];
            allocations.push(budget);
        }
        if (assigned.size !== remaining.size)
            invalid('Assign all unfinished predecessor work before the transfer.');
        for (const field of consumable) {
            if (summed(allocations.map(b => integer(b[field], field))) !== summed(available(field)))
                invalid('Allocate the remaining ' + field + ' exactly once across the replacement assignments.');
        }
    }
    if (topology.some(e => !members.has(String(e.id))))
        invalid('Supply the predecessor and successor allocations for this split or merge.');
    if (state.lifecycle?.checkpoint === 'plan' || state.lifecycle?.checkpoint === 'execute') {
        const retired = before.filter(a => !next.has(String(a.id)));
        for (const seat of after.filter(a => !prior.has(String(a.id)) && !members.has(String(a.id)))) {
            const overlaps = retired.some(old => strings(old.writeBoundaries, 'retired boundaries').some(a => strings(seat.writeBoundaries, 'new boundaries').some(b => covers(a.toLowerCase(), b.toLowerCase()) || covers(b.toLowerCase(), a.toLowerCase()))));
            if (overlaps)
                invalid('Retain the assignment ID for a transfer or map its remaining budget and work in a split or merge.');
        }
    }
}
