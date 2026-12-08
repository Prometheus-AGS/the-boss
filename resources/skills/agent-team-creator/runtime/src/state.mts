import { closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Team, TeamState } from './types.mjs';
import { ProvisioningTransaction, recoverProvisioning } from './provisioning-journal.mjs';
import { LifecycleBlock } from './lifecycle-policy.mjs';
import { integer, object, validateMutation, validateState } from './state-validation.mjs';
export { taskAction } from './state-tasks.mjs';
export { completeKbdTask } from './state-kbd.mjs';

function statePath(file: string, createDirectory = false): string {
  const absolute = resolve(file);
  if (createDirectory) mkdirSync(dirname(absolute), { recursive: true });
  const path = join(realpathSync(dirname(absolute)), basename(absolute));
  if (existsSync(path) && (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink())) throw new Error('State must be a regular file, not a symlink');
  return path;
}

function lock(file: string): () => void {
  const path = `${file}.lock`;
  const token = randomUUID();
  let fd: number;
  try { fd = openSync(path, 'wx', 0o600); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new Error(`State lock held: ${path}. No automatic stale-lock takeover; inspect the recorded owner before manual recovery.`);
    throw error;
  }
  try { writeFileSync(fd, JSON.stringify({ token, pid: process.pid, at: new Date().toISOString() })); fsyncSync(fd); }
  catch (error) { closeSync(fd); rmSync(path, { force: true }); throw error; }
  closeSync(fd);
  return () => {
    try {
      if (JSON.parse(readFileSync(path, 'utf8')).token === token) rmSync(path);
    } catch { /* A removed/replaced lock is never stolen from another writer. */ }
  };
}

function atomicWrite(file: string, state: TeamState): void {
  const temporary = join(dirname(file), `.${basename(file)}.${randomUUID()}.tmp`);
  const fd = openSync(temporary, 'wx', 0o600);
  try { writeFileSync(fd, `${JSON.stringify(state, null, 2)}\n`); fsyncSync(fd); }
  catch (error) { closeSync(fd); rmSync(temporary, { force: true }); throw error; }
  closeSync(fd);
  try {
    for (let attempt = 0; ; attempt++) {
      try { renameSync(temporary, file); break; }
      catch (error) {
        const transient = ['EPERM', 'EBUSY', 'EACCES'].includes((error as NodeJS.ErrnoException).code ?? '');
        if (process.platform !== 'win32' || !transient || attempt >= 6) throw error;
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25 * 2 ** attempt);
      }
    }
  } finally { rmSync(temporary, { force: true }); }
}

export function readState(file: string): TeamState {
  return validateState(JSON.parse(readFileSync(statePath(file), 'utf8')));
}

export function initState(file: string, team: Team): TeamState {
  const path = statePath(file, true);
  const release = lock(path);
  try {
    if (existsSync(path)) throw new Error(`State already exists: ${path}`);
    const state = validateState({ schemaVersion: 1, revision: 0, team: structuredClone(team), tasks: [], handoffs: [], outbox: [], events: [] });
    atomicWrite(path, state);
    return state;
  } finally { release(); }
}

function prepare(before: TeamState, expectedRevision: number): TeamState {
  if (before.revision !== expectedRevision) throw new Error(`State revision conflict: expected ${expectedRevision}, current ${before.revision}`);
  if (before.revision === Number.MAX_SAFE_INTEGER) throw new Error('State revision exhausted');
  return structuredClone(before);
}

function commit(file: string, before: TeamState, state: TeamState, transaction?: ProvisioningTransaction): TeamState {
  validateMutation(before, state);
  if (JSON.stringify(before) === JSON.stringify(state)) return state;
  state.revision = before.revision + 1;
  transaction?.preparing(state);
  atomicWrite(file, state);
  return state;
}

function readForMutation(file: string): TeamState {
  const state = readState(file);
  recoverProvisioning(file, state);
  return state;
}

export async function applyIntentAsync(file:string, expectedRevision:number, intentId:string, requestDigest:string, callback:(state:TeamState, transaction:ProvisioningTransaction)=>Promise<import('./types.mjs').ObjectValue>):Promise<import('./types.mjs').ObjectValue> {
  const path=statePath(file);
  const release=lock(path);
  try {
    const before=readForMutation(path);
    const accepted=before.events.find(e=>e.kind==='roster.applied' && e.detail.id===intentId);
    if(accepted){
      if(accepted.detail.requestDigest!==requestDigest) throw new LifecycleBlock('intent-conflict','Use a new intent ID after reviewing the accepted receipt.');
      return {...object(accepted.detail.result,'accepted decision'),decision:'replayed',reasonCode:'intent-replayed'};
    }
    if(before.revision!==expectedRevision) throw new LifecycleBlock('revision-conflict','Read current state and preview a new intent against it.');
    const state=prepare(before,expectedRevision);
    const transaction = new ProvisioningTransaction(path, before);
    try {
      const result = await callback(state, transaction);
      commit(path, before, state, transaction);
      return result;
    } finally { recoverProvisioning(path, readState(path)); }
  } finally {release();}
}
export function mutateState(file: string, expectedRevision: number, callback: (state: TeamState) => void): TeamState {
  const path = statePath(file);
  const release = lock(path);
  try {
    integer(expectedRevision, 'expectedRevision');
    const before = readForMutation(path);
    const state = prepare(before, expectedRevision);
    const result: unknown = callback(state);
    if (result && typeof (result as { then?: unknown }).then === 'function') throw new Error('Async callback requires mutateStateAsync');
    return commit(path, before, state);
  } finally { release(); }
}

export async function mutateStateAsync(file: string, expectedRevision: number, callback: (state: TeamState, transaction: ProvisioningTransaction) => Promise<void>): Promise<TeamState> {
  const path = statePath(file);
  const release = lock(path);
  try {
    integer(expectedRevision, 'expectedRevision');
    const before = readForMutation(path);
    const state = prepare(before, expectedRevision);
    const transaction = new ProvisioningTransaction(path, before);
    try {
      await callback(state, transaction);
      return commit(path, before, state, transaction);
    } finally { recoverProvisioning(path, readState(path)); }
  } finally { release(); }
}
