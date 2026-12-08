import { fsyncSync, closeSync, lstatSync, linkSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync, } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { authority, block, boundedPath, digest } from './lifecycle-policy.mjs';
import { projectFile } from './project-files.mjs';
function writeAtomic(file, data) {
    const temp = join(dirname(file), '.' + basename(file) + '.' + randomUUID() + '.tmp');
    const fd = openSync(temp, 'wx', 0o600);
    try {
        writeFileSync(fd, data);
        fsyncSync(fd);
    }
    finally {
        closeSync(fd);
    }
    try {
        renameSync(temp, file);
    }
    finally {
        rmSync(temp, { force: true });
    }
}
function present(file) {
    try {
        lstatSync(file);
        return true;
    }
    catch (e) {
        if (e.code === 'ENOENT')
            return false;
        throw e;
    }
}
function regular(file) {
    if (!lstatSync(file).isFile())
        throw Error('Expected a regular provisioning record: ' + file);
    return readFileSync(file);
}
function local(project, path) {
    const relativePath = boundedPath(path);
    const actual = projectFile(project, relativePath);
    if (actual !== join(project, relativePath))
        throw Error('Changed provisioning path: ' + relativePath);
    return actual;
}
function inode(path) {
    const stat = lstatSync(path, { bigint: true });
    if (!stat.isDirectory())
        throw Error('Expected an installed skill directory: ' + path);
    return stat.dev + ':' + stat.ino;
}
function inventory(dir, prefix = '') {
    const paths = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const name = prefix + entry.name;
        if (entry.isDirectory())
            paths.push(...inventory(join(dir, entry.name), name + '/'));
        else if (entry.isFile())
            paths.push(name);
        else
            throw Error('Changed skill directory; inspect the provisioning journal.');
    }
    return paths.sort();
}
function undoOne(project, entry) {
    const dest = local(project, entry.destination);
    if (entry.kind === 'install') {
        if (!/^(?:\.agents|\.claude|\.github|\.opencode|\.kimi|\.minimax)\/skills\/[a-z0-9]+(?:-[a-z0-9]+)*$/.test(entry.destination))
            throw Error('Unexpected skill rollback destination');
        if (!present(dest))
            return;
        if (inode(dest) !== entry.inode || JSON.stringify(inventory(dest)) !== JSON.stringify(entry.files.map(f => f.path)) ||
            entry.files.some(f => digest(regular(local(project, entry.destination + '/' + f.path))) !== f.sha256))
            throw Error('Changed project installation. Preserve the files and reconcile the provisioning journal: ' + dest);
        rmSync(dest, { recursive: true });
        return;
    }
    if (!/^\.agent-team\/provisioning\/[a-zA-Z0-9_-]+\.json$/.test(entry.destination))
        throw Error('Unexpected skill receipt path');
    const prior = entry.prior === null ? null : Buffer.from(entry.prior, 'base64');
    const current = present(dest) ? regular(dest) : null;
    if (prior === null ? current === null : current?.equals(prior))
        return;
    if (current === null || digest(current) !== entry.after)
        throw Error('Changed provisioning receipt: ' + dest);
    if (prior === null)
        rmSync(dest);
    else
        writeAtomic(dest, prior);
}
function location(file) {
    const configured = process.env.PROMETHEUS_TEAM_AUTHORITY;
    if (!configured)
        block('amendment-required', 'Restore the original operator authority to reconcile pending provisioning.');
    const host = realpathSync(configured);
    return { host, path: host + '.provisioning-' + digest(file) + '.json' };
}
function owner(lock) {
    if (!present(lock) || !lstatSync(lock).isFile())
        return null;
    try {
        return JSON.parse(regular(lock).toString()).token;
    }
    catch {
        return null;
    }
}
// Called under the existing authoritative state lock. Its documented manual stale-lock recovery remains in force.
export function recoverProvisioning(file, state) {
    const marker = file + '.provisioning-pending';
    if (!present(marker))
        return;
    const pointer = JSON.parse(regular(marker).toString());
    const { host, path } = location(file);
    if (pointer.authority !== digest(host))
        block('amendment-required', 'Restore the original operator authority for this pending transaction.');
    if (!present(path)) {
        rmSync(marker);
        return;
    } // No project change can precede creation of the host journal.
    const log = JSON.parse(regular(path).toString());
    if (log.version !== 1 || log.token !== pointer.token || log.ledger !== file)
        throw Error('Provisioning journal identity conflict');
    authority(log.project, state.team.id);
    const observed = digest(JSON.stringify(state));
    if (observed !== log.after && observed !== log.before)
        throw Error('Roster state changed outside the pending transaction; inspect both receipts.');
    if (observed !== log.after) {
        while (log.undo.length) {
            undoOne(log.project, log.undo[log.undo.length - 1]);
            log.undo.pop();
            writeAtomic(path, JSON.stringify(log));
        }
    }
    for (const id of log.locks) {
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id))
            throw Error('Invalid lock name in provisioning journal');
        const lock = local(log.project, '.agent-team/provisioning/' + id + '.lock');
        if (owner(lock) === log.token)
            rmSync(lock);
    }
    rmSync(path);
    rmSync(marker);
}
export class ProvisioningTransaction {
    file;
    before;
    journal;
    path;
    constructor(file, before) {
        this.file = file;
        this.before = before;
    }
    persist() { writeAtomic(this.path, JSON.stringify(this.journal)); }
    lock(project, id) {
        if (!this.journal) {
            const { host, path } = location(this.file);
            authority(project, this.before.team.id);
            if (path.startsWith(project + sep) || present(path))
                throw Error('Conflicting operator provisioning journal; inspect before continuing.');
            this.path = path;
            this.journal = { version: 1, token: randomUUID(), ledger: this.file, project,
                before: digest(JSON.stringify(this.before)), after: null, undo: [], locks: [] };
            writeAtomic(this.file + '.provisioning-pending', JSON.stringify({ authority: digest(host), token: this.journal.token }));
            this.persist();
        }
        const log = this.journal;
        if (project !== log.project)
            throw Error('A provisioning transaction cannot span projects');
        const lock = local(project, '.agent-team/provisioning/' + id + '.lock');
        if (log.locks.includes(id) && owner(lock) === log.token)
            return;
        if (!log.locks.includes(id)) {
            log.locks.push(id);
            this.persist();
        }
        const temp = join(dirname(lock), log.token + '.lock.tmp');
        writeFileSync(temp, JSON.stringify({ token: log.token, pid: process.pid }), { flag: 'wx', mode: 0o600 });
        try {
            linkSync(temp, lock);
        }
        catch (e) {
            if (e.code !== 'EEXIST')
                throw e;
            block('skill-denied', 'Another provisioning request holds the project lock. Inspect its authoritative state and owner before retrying.');
        }
        finally {
            rmSync(temp, { force: true });
        }
    }
    install(destination, staged, files) {
        this.journal.undo.push({ kind: 'install', destination: this.relative(destination), inode: inode(staged),
            files: files.map(({ path, sha256 }) => ({ path, sha256 })) });
        this.persist();
        renameSync(staged, destination);
    }
    receipt(destination, bytes) {
        this.journal.undo.push({ kind: 'receipt', destination: this.relative(destination),
            prior: present(destination) ? regular(destination).toString('base64') : null, after: digest(bytes) });
        this.persist();
        writeAtomic(destination, bytes);
    }
    relative(destination) {
        const rel = relative(this.journal.project, destination).split(sep).join('/');
        if (local(this.journal.project, rel) !== destination)
            throw Error('Changed provisioning destination');
        return rel;
    }
    preparing(state) {
        if (this.journal) {
            this.journal.after = digest(JSON.stringify(state));
            this.persist();
        }
    }
}
