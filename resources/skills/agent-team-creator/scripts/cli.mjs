import fs from 'node:fs';
import path from 'node:path';
import { guide } from './guidance.mjs';
import { validateTeam, object, text, strings, asJson, target } from './validation.mjs';
import { exportTeam } from './adapters.mjs';
import { writeExport } from './export-files.mjs';
import { installProject } from './project-install.mjs';
import { bindUiRoles } from './ui-bindings.mjs';
import { readState, initState, mutateState, mutateStateAsync, taskAction, completeKbdTask } from './state.mjs';
import { createHandoff, acceptHandoff } from './handoff.mjs';
import { applyIntentAsync } from './state.mjs';
import { accountUsage, reserveEffect, applyRoster, assess, contextFor, discoveryDraft, planDiff, lifecycleDecision, provisionChanged, admitTask } from './lifecycle.mjs';
import { authority, canonical, digest, named, routeDecision, LifecycleBlock } from './lifecycle-policy.mjs';
import { skillPlan, stageCandidate } from './assigned-skills.mjs';
import { inspectHandoff } from './handoff-provenance.mjs';
import { discoverModels, selectModel } from './models.mjs';
import { queueMemory, publishMemory } from './memory.mjs';
import { dispatchUarAuthoring, isUarAuthoringCommand, uarAuthoringCommands } from './uar-package/commands.mjs';
import { refuseUarActivation, uarBindingInstall, uarBindingPreflight, uarBindingStatus, uarCapabilities, uarPackageInstall, uarPackagePreflight, uarPackageStatus, } from './uar-client.mjs';
function revision(input) {
    const r = input.expectedRevision;
    if (!Number.isSafeInteger(r) || Number(r) < 0)
        throw Error('expectedRevision must be a nonnegative integer from the current state');
    return r;
}
const stateFile = (input) => path.resolve(text(input.state, 'state'));
async function dispatch(command, input) {
    if (isUarAuthoringCommand(command))
        return dispatchUarAuthoring(command, input);
    switch (command) {
        case 'skill-plan': {
            const project = text(input.project, 'project'), st = readState(stateFile(input)), policy = authority(project, st.team.id);
            const permit = named(policy.assignments, text(input.id, 'assignment id'), 'assignment');
            const role = named(permit.roles, text(input.owner, 'role'), 'role');
            const brief = object(role.brief, 'authorized brief'), route = routeDecision(brief, policy, st);
            const active = Array.isArray(st.lifecycle?.assignments) ? st.lifecycle.assignments.map(a => object(a, 'assignment')).find(a => a.id === input.id && a.owner === input.owner) : null;
            const routeRef = active?.routeRef ?? (route.selected ? object(route.selected, 'selected route').id : null);
            return { project, assignment: input.id, resolution: await skillPlan(project, { ...brief, routeRef }, policy) };
        }
        case 'skill-stage': {
            const project = text(input.project, 'project'), teamId = readState(stateFile(input)).team.id;
            return stageCandidate(project, text(input.id, 'candidate ID'), authority(project, teamId));
        }
        case 'roster-start': {
            const file = stateFile(input);
            try {
                return await mutateStateAsync(file, revision(input), (state, tx) => admitTask(state, input, tx));
            }
            catch (error) {
                if (error instanceof LifecycleBlock)
                    return lifecycleDecision(readState(file), 'execute', 'blocked', error.reasonCode, error.recovery);
                throw error;
            }
        }
        case 'roster-effect': return mutateState(stateFile(input), revision(input), st => reserveEffect(st, input));
        case 'roster-account': return mutateState(stateFile(input), revision(input), st => accountUsage(st, input));
        case 'roster-context': return contextFor(readState(stateFile(input)), text(input.id, 'assignment ID'));
        case 'roster-draft': return discoveryDraft(readState(stateFile(input)), input);
        case 'roster-diff': return planDiff(readState(stateFile(input)), input);
        case 'roster-assess': return assess(readState(stateFile(input)), input);
        case 'roster-preview':
        case 'roster-apply': {
            const file = stateFile(input), before = readState(file);
            try {
                if (command === 'roster-preview') {
                    if (before.revision !== revision(input))
                        throw new LifecycleBlock('revision-conflict', 'Read the current revision before preview.');
                    const result = applyRoster(structuredClone(before), input);
                    return { ...result, decision: 'suggested' };
                }
                return await applyIntentAsync(file, revision(input), text(input.intentId, 'intent id'), digest(canonical(input)), async (state, tx) => {
                    const result = applyRoster(state, input);
                    await provisionChanged(before, state, tx);
                    return result;
                });
            }
            catch (error) {
                if (error instanceof LifecycleBlock)
                    return lifecycleDecision(readState(file), text(input.checkpoint, 'checkpoint'), 'blocked', error.reasonCode, error.recovery);
                throw error;
            }
        }
        case 'guide':
            if (input.checkpoint === 'discovery')
                return discoveryDraft(readState(stateFile(input)), input);
            return guide(input);
        case 'validate': return { valid: true, team: validateTeam(input.team) };
        case 'init': return initState(stateFile(input), bindUiRoles(validateTeam(input.team)));
        case 'install-project': return installProject(input);
        case 'status': return readState(stateFile(input));
        case 'team-update': return mutateState(stateFile(input), revision(input), state => {
            if (state.lifecycle)
                throw Error('Update the referenced immutable team definition and reconcile active assignments through an operator roster intent.');
            const team = validateTeam(input.team);
            if (team.id !== state.team.id)
                throw Error('team-update cannot change team identity');
            if (state.tasks.some(t => !team.roles.some(r => r.id === t.owner)))
                throw Error('Cannot remove a role referenced by a task; preserve history and reassign active work explicitly');
            state.team = team;
        });
        case 'export': {
            const team = validateTeam(input.team ?? readState(stateFile(input)).team);
            const result = exportTeam(team, target(input.target ?? team.harness));
            for (const role of team.roles)
                if (!role.owns.length)
                    result.diagnostics.push(`${role.id}: file ownership is not yet assigned; resolve it before parallel edits.`);
            return { ...writeExport(text(input.out, 'out'), result), verification: result.verification, capabilities: result.capabilities, diagnostics: result.diagnostics, instructions: result.instructions };
        }
        case 'task': return mutateState(stateFile(input), revision(input), state => taskAction(state, object(input.task, 'task action')));
        case 'complete-kbd': return mutateState(stateFile(input), revision(input), state => {
            completeKbdTask(state, object(input.task, 'task action'), text(input.cwd, 'cwd'));
        });
        case 'handoff-create': return mutateState(stateFile(input), revision(input), state => {
            createHandoff(state, object(input.handoff, 'handoff'), text(input.cwd, 'cwd'));
        });
        case 'handoff-inspect': return inspectHandoff(readState(stateFile(input)), text(input.id, 'handoff id'), text(input.cwd, 'cwd'), input);
        case 'handoff-accept': return mutateState(stateFile(input), revision(input), state => {
            const destination = object(input.destination, 'destination');
            const harness = target(destination.harness);
            if (harness === 'bossfang')
                throw Error('Destination harness must name an execution harness');
            acceptHandoff(state, text(input.id, 'handoff id'), { owner: text(destination.owner, 'destination owner'), harness });
        });
        case 'models-discover': return discoverModels(input);
        case 'models-select':
            if (input.assignmentId !== undefined) {
                const state = readState(stateFile(input)), policy = authority(text(input.project, 'project'), state.team.id);
                const permit = named(policy.assignments, text(input.assignmentId, 'assignment id'), 'assignment');
                const role = named(permit.roles, text(input.roleId, 'role'), 'role');
                return routeDecision(object(role.brief, 'approved role brief'), policy, state);
            }
            return selectModel(validateTeam(input.team), text(input.roleId, 'roleId'), strings(input.skills ?? [], 'skills'), (input.taskPolicy ?? {}), input.catalog);
        case 'memory-queue': return mutateState(stateFile(input), revision(input), state => { queueMemory(state, object(input.entry, 'entry'), input); });
        case 'memory-publish': {
            let receipt = null;
            const state = await mutateStateAsync(stateFile(input), revision(input), async (state) => { receipt = await publishMemory(state, object(input.publication, 'publication'), input); });
            return { state, publication: receipt };
        }
        case 'uar-capabilities': return uarCapabilities(input);
        case 'uar-package-preflight': return uarPackagePreflight(input);
        case 'uar-package-install': return uarPackageInstall(input);
        case 'uar-package-status': return uarPackageStatus(input);
        case 'uar-binding-preflight': return uarBindingPreflight(input);
        case 'uar-binding-install': return uarBindingInstall(input);
        case 'uar-binding-status': return uarBindingStatus(input);
        case 'uar-activate': return refuseUarActivation();
        default: throw Error(`Unknown command: ${command}`);
    }
}
const commands = ['roster-effect', 'roster-account', 'roster-draft', 'skill-plan', 'skill-stage', 'roster-context', 'roster-diff', 'roster-start', 'roster-assess', 'roster-preview', 'roster-apply', 'guide', 'validate', 'init', 'status', 'team-update', 'export', 'install-project', 'task', 'complete-kbd', 'handoff-create', 'handoff-inspect', 'handoff-accept', 'models-discover', 'models-select', 'memory-queue', 'memory-publish', ...uarAuthoringCommands, 'uar-capabilities', 'uar-package-preflight', 'uar-package-install', 'uar-package-status', 'uar-binding-preflight', 'uar-binding-install', 'uar-binding-status', 'uar-activate'];
async function main() {
    if (Number(process.versions.node.split('.')[0]) < 22)
        throw Error('Node.js 22 or newer is required');
    const [command, ...args] = process.argv.slice(2);
    if (!command || command === '--help') {
        process.stdout.write(JSON.stringify({ usage: 'node <skill>/scripts/cli.mjs <command> --input <request.json>', commands, note: 'JSON requests preserve spaces and native configuration. UAR package installation is catalog-only; team activation is refused until I2.' }, null, 2) + '\n');
        return;
    }
    let input = {};
    if (args[0] === '--input' && args[1]) {
        input = object(JSON.parse(fs.readFileSync(args[1], 'utf8').replace(/^\uFEFF/, '')));
        args.splice(0, 2);
    }
    else if (command !== 'install-project')
        throw Error('Expected <command> --input <request.json>');
    if (command === 'install-project')
        while (args.length) {
            const flag = args.shift();
            if (flag === '--check')
                input.check = true;
            else if (flag === '--dry-run')
                input.dryRun = true;
            else if (['--project', '--team', '--target'].includes(flag ?? '')) {
                const value = args.shift();
                if (!value || value.startsWith('--'))
                    throw Error(`Missing value for ${flag}`);
                input[flag === '--team' ? 'teamId' : flag.slice(2)] = value;
            }
            else
                throw Error(`Unknown install-project option: ${flag}`);
        }
    if (args.length)
        throw Error('Unexpected arguments');
    const result = asJson(await dispatch(command, input));
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
    if (command === 'install-project' && input.check === true && object(result).clean === false)
        process.exitCode = 2;
}
main().catch(error => {
    process.stderr.write(JSON.stringify(error instanceof LifecycleBlock ? { error: error.message, reasonCode: error.reasonCode, recovery: error.recovery } : { error: error instanceof Error ? error.message : 'Operation failed' }) + '\n');
    process.exitCode = 1;
});
