import { execFile, spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { accessSync, constants, readFileSync, realpathSync } from 'node:fs';
import { delimiter, isAbsolute, join, sep } from 'node:path';
import { promisify } from 'node:util';
import { block, digest, rows } from './lifecycle-policy.mjs';
import { text } from './state-validation.mjs';
// npm injects project and ancestor node_modules/.bin shims into PATH. Discovery must
// call the operator's native installation, independently of application dependencies.
function hostSearchPath(project) {
    return (process.env.PATH ?? '').split(delimiter).filter(entry => {
        if (!isAbsolute(entry) || /(?:^|[\\/])node_modules[\\/]\.bin(?:[\\/]|$)/i.test(entry))
            return false;
        try {
            const dir = realpathSync(entry);
            return dir !== project && !dir.startsWith(project + sep);
        }
        catch {
            return false;
        }
    });
}
function nativeCodex(project, policy, dirs) {
    const name = process.platform === 'win32' ? 'codex.exe' : 'codex';
    const candidates = policy.codexExecutable === undefined
        ? dirs.map(dir => join(dir, name)) : [text(policy.codexExecutable, 'host Codex executable')];
    for (const candidate of candidates) {
        if (!isAbsolute(candidate))
            continue;
        try {
            const executable = realpathSync(candidate);
            if (executable.startsWith(project + sep))
                continue;
            accessSync(executable, constants.X_OK);
            return executable;
        }
        catch { /* Continue searching host-owned locations. */ }
    }
    block('skill-unsupported', 'Bind an installed native Codex executable outside the project in operator policy.');
}
export function skillTarget(project, harness, id, policy) {
    if (harness === 'codex') {
        const directory = join(project, '.agents', 'skills', id);
        return { directory, discover: () => {
                const dirs = hostSearchPath(project);
                return codexDiscovers(project, id, join(directory, 'SKILL.md'), nativeCodex(project, policy, dirs), dirs.join(delimiter));
            } };
    }
    // Native discovery varies by host. Adapters are private operator bindings, never supplied by an artifact.
    const adapter = rows(policy.discoveryAdapters ?? [], 'native discovery adapters').find(a => a.harness === harness);
    if (!adapter || adapter.readOnly !== true)
        block('skill-unsupported', 'Bind a verified native project inventory adapter, or select an available harness.');
    const prefix = text(adapter.projectDirectory, 'native skills directory');
    if (![
        '.agents/skills',
        '.claude/skills',
        '.github/skills',
        '.opencode/skills',
        '.kimi/skills',
        '.minimax/skills',
    ].includes(prefix))
        block('skill-unsupported', 'Use a supported native project-local skills directory.');
    const entry = text(adapter.executable, 'native discovery executable');
    if (!isAbsolute(entry))
        block('skill-unsupported', 'Pin the trusted host inventory adapter by absolute path and digest.');
    const executable = realpathSync(entry);
    if (executable.startsWith(project + sep) || digest(readFileSync(executable)) !== adapter.sha256)
        block('skill-denied', 'Revalidate the host-owned inventory adapter outside the project.');
    const directory = join(project, prefix, id);
    return {
        directory,
        discover: async () => {
            try {
                const args = ['--project', project, '--harness', harness, '--fresh'];
                const nodeAdapter = executable.endsWith('.mjs');
                const { stdout } = await promisify(execFile)(nodeAdapter ? process.execPath : executable, nodeAdapter ? [executable, ...args] : args, { cwd: project, timeout: 15000, maxBuffer: 1048576, shell: false });
                const report = JSON.parse(stdout);
                return (report.project === project &&
                    report.harness === harness &&
                    report.fresh === true &&
                    rows(report.skills, 'native skills').some(s => s.id === id && s.scope === 'project' && s.enabled === true && s.path === join(directory, 'SKILL.md')));
            }
            catch {
                return false;
            }
        },
    };
}
async function codexDiscovers(project, id, manifest, executable, path) {
    // Only discovery RPCs are sent. No thread, turn, model, plugin or shell command is started.
    const child = spawn(executable, ['app-server'], { cwd: project, env: { ...process.env, PATH: path }, stdio: ['pipe', 'pipe', 'ignore'], shell: false });
    return new Promise(resolve => {
        let done = false, bytes = 0;
        const timer = setTimeout(() => finish(false), 15000);
        const lines = createInterface({ input: child.stdout });
        function finish(value) {
            if (done)
                return;
            done = true;
            clearTimeout(timer);
            lines.close();
            child.stdin.end();
            child.kill();
            resolve(value);
        }
        function send(message) {
            child.stdin.write(JSON.stringify(message) + '\n');
        }
        child.on('error', () => finish(false));
        child.on('exit', () => finish(false));
        child.stdin.on('error', () => finish(false));
        lines.on('line', line => {
            bytes += Buffer.byteLength(line);
            if (bytes > 8 * 1024 * 1024)
                return finish(false);
            try {
                const response = JSON.parse(line);
                if (response.error)
                    return finish(false);
                if (response.id === 1) {
                    send({ method: 'initialized' });
                    send({ id: 2, method: 'skills/list', params: { cwds: [project], forceReload: true } });
                }
                else if (response.id === 2) {
                    const match = response.result?.data?.find((row) => realpathSync(row.cwd) === project);
                    const skills = match?.skills;
                    finish(!!skills?.some(s => s.name === id && s.enabled === true && s.scope === 'repo' && realpathSync(s.path) === manifest));
                }
            }
            catch {
                finish(false);
            }
        });
        send({
            id: 1,
            method: 'initialize',
            params: { clientInfo: { name: 'prometheus_skills', version: '1' }, capabilities: { experimentalApi: true } },
        });
    });
}
