import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync, } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';
import { boundedPath, block, canonical, deploymentIdentity, digest, LifecycleBlock, rows, } from './lifecycle-policy.mjs';
import { object, strings, text } from './state-validation.mjs';
import { projectFile } from './project-files.mjs';
import { skillTarget } from './skills-discovery.mjs';
function approved(pin, assignment, policy) {
    const matches = rows(policy.skills ?? [], 'approved skills').filter(s => s.id === pin.id &&
        s.digest === pin.digest &&
        s.revision === pin.revision &&
        s.source === pin.source &&
        s.reviewRef === pin.reviewRef);
    if (!matches.length &&
        rows(policy.skills ?? [], 'approved skills').some(s => s.id === pin.id && s.digest !== pin.digest))
        block('skill-digest-mismatch', 'Obtain a fresh review for the changed digest.');
    if (matches.length !== 1)
        block('skill-denied', 'Review and authorize this exact digest, upstream and revision.');
    const review = matches[0];
    if (review.approved !== true ||
        !strings(review.roles, 'approved roles').includes(String(assignment.owner)) ||
        !strings(review.harnesses, 'compatible harnesses').includes(String(assignment.harness)))
        block('skill-denied', 'Obtain existing project, role and harness approval for this exact artifact.');
    if (!review.license || !review.provenanceRef || !review.namedGap || !review.inventoryRef)
        block('skill-provenance', 'Inspect upstream, license and the first-party inventory.');
    if (!review.formatRef || review.formatPassed !== true)
        block('skill-format', 'Review Agent Skills format, progressive disclosure and file references.');
    if (!review.effectsRef || review.effectsApproved !== true)
        block('skill-effects', 'Review every resource and script against authorized effects.');
    if (!review.dependenciesRef || review.dependenciesPinned !== true)
        block('skill-dependency', 'Pin and inspect the transitive dependency closure.');
    const granted = strings(assignment.allowedEffects ?? [], 'authorized effects');
    for (const file of rows(review.files, 'reviewed files')) {
        if (file.path !== 'SKILL.md' &&
            (!file.reviewRef || !Array.isArray(file.effects) || !Array.isArray(file.dependencies)))
            block('skill-effects', 'Inspect the pinned resources and scripts and record their effects and dependencies.');
        if (strings(file.effects ?? [], 'reviewed effects').some(e => !granted.includes(e)))
            block('skill-effects', 'The reviewed artifact requires an effect outside this role grant.');
        if (rows(file.dependencies ?? [], 'reviewed dependency closure').some(dep => !dep.source || !/^[a-f0-9]{64}$/.test(String(dep.sha256)) || !dep.closureReviewed))
            block('skill-dependency', 'Pin and review every dependency in the closure before activation.');
    }
    const identity = deploymentIdentity(policy, text(assignment.routeRef, 'assigned route'));
    const benefit = object(review.benefit, 'paired receipt');
    if (benefit.route !== assignment.routeRef ||
        canonical(benefit.deployment ?? null) !== canonical(identity) ||
        benefit.harness !== assignment.harness ||
        benefit.digest !== pin.digest ||
        !benefit.checkRef ||
        !benefit.receipt ||
        benefit.passed !== true ||
        typeof benefit.baselineCorrect !== 'number' ||
        typeof benefit.assistedCorrect !== 'number' ||
        benefit.assistedCorrect <= benefit.baselineCorrect ||
        benefit.regressions !== 0)
        block('skill-no-benefit', 'Record the paired predeclared check for this digest, harness and route.');
    return review;
}
function immutableFiles(review) {
    const files = rows(review.files, 'reviewed files')
        .map(f => ({
        path: boundedPath(f.path),
        sha256: text(f.sha256, 'file digest'),
        url: text(f.url, 'pinned URL'),
    }))
        .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
    if (!files.length ||
        files.length > 256 ||
        !files.some(f => f.path === 'SKILL.md') ||
        files.some(f => !/^([a-f0-9]{64})$/.test(f.sha256)) ||
        new Set(files.map(f => f.path.toLowerCase())).size !== files.length)
        block('skill-format', 'Supply a complete unambiguous reviewed file manifest.');
    for (const f of files) {
        const url = new URL(f.url);
        if (url.username || url.password || url.search || url.hash)
            block('skill-provenance', 'Use credential-free pinned source URLs without query parameters.');
    }
    const identity = files.length === 1 ? files[0].sha256 : digest(canonical(files.map(({ path, sha256 }) => ({ path, sha256 }))));
    if (identity !== review.digest)
        block('skill-digest-mismatch', 'Review the complete immutable file manifest.');
    return files;
}
function inventory(dir, prefix = '') {
    const files = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const p = prefix + entry.name;
        if (entry.isDirectory())
            files.push(...inventory(join(dir, entry.name), p + '/'));
        else if (entry.isFile())
            files.push(p);
        else
            block('skill-version-conflict', 'Preserve the existing installation and resolve non-regular files.');
    }
    return files.sort();
}
function matches(dir, files) {
    if (!existsSync(dir) || !lstatSync(dir).isDirectory())
        return false;
    const paths = inventory(dir);
    return (paths.length === files.length &&
        files.every((f, i) => paths[i] === f.path && digest(readFileSync(join(dir, f.path))) === f.sha256));
}
async function retrieve(file, policy) {
    const cache = typeof policy.cacheDirectory === 'string' ? join(realpathSync(policy.cacheDirectory), file.sha256) : null;
    if (cache && existsSync(cache)) {
        const bytes = readFileSync(cache);
        if (digest(bytes) !== file.sha256)
            block('skill-digest-mismatch', 'Remove the corrupt cache entry and obtain the reviewed digest.');
        return bytes;
    }
    if (policy.offline === true)
        block('skill-cache-miss', 'Supply the approved bytes in the verified cache before dispatch.');
    const url = new URL(file.url);
    const loopback = ['127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.username ||
        url.password ||
        url.search ||
        url.hash ||
        !(url.protocol === 'https:' || (loopback && url.protocol === 'http:')) ||
        (policy.localOnly === true && !loopback))
        block('skill-denied', 'Use an approved upstream allowed by the project data policy.');
    let response;
    try {
        response = await fetch(url, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(15000) });
    }
    catch {
        block('skill-cache-miss', 'Restore access to the pinned upstream or supply its verified cache entry.');
    }
    if (!response.ok || !response.body)
        block('skill-cache-miss', 'Restore access to the exact pinned upstream or populate the verified cache.');
    const reader = response.body.getReader(), chunks = [];
    let size = 0;
    for (;;) {
        const part = await reader.read();
        if (part.done)
            break;
        size += part.value.length;
        if (size > 8 * 1024 * 1024) {
            await reader.cancel();
            block('skill-denied', 'Artifact file exceeds the inert staging limit.');
        }
        chunks.push(Buffer.from(part.value));
    }
    const bytes = Buffer.concat(chunks);
    if (digest(bytes) !== file.sha256)
        block('skill-digest-mismatch', 'Quarantine the changed upstream bytes for fresh review.');
    return bytes;
}
async function inspectFormat(dir, id, files) {
    const source = readFileSync(join(dir, 'SKILL.md'), 'utf8').replace(/^\uFEFF/, '');
    const match = /^---\r?\n([\s\S]+?)\r?\n---\r?\n([\s\S]*)$/.exec(source);
    if (!match || !match[2].trim() || match[1].length > 65536)
        block('skill-format', 'Supply valid YAML frontmatter and substantive instructions.');
    const yaml = await import(new URL('../vendor/js-yaml.mjs', import.meta.url).href);
    let meta;
    try {
        meta = object(yaml.load(match[1], { schema: yaml.FAILSAFE_SCHEMA }), 'skill frontmatter');
    }
    catch {
        block('skill-format', 'Repair invalid or ambiguous skill frontmatter.');
    }
    if (meta.name !== id ||
        typeof meta.description !== 'string' ||
        !meta.description.trim() ||
        [...meta.description].length > 1024 ||
        (meta.compatibility !== undefined &&
            (typeof meta.compatibility !== 'string' || meta.compatibility.length > 500)) ||
        (meta.metadata !== undefined &&
            (meta.metadata === null ||
                typeof meta.metadata !== 'object' ||
                Array.isArray(meta.metadata) ||
                Object.values(meta.metadata).some(v => typeof v !== 'string'))))
        block('skill-format', 'Check directory identity, description, compatibility and metadata against Agent Skills.');
    const paths = new Set(files.map(f => f.path));
    for (const link of match[2].matchAll(/\[[^\]]*\]\(([^\s)]+)\)/g)) {
        const target = link[1].split('#')[0];
        if (!target || /^[a-z][a-z0-9+.-]*:/i.test(target))
            continue;
        if (!paths.has(posix.normalize(target)))
            block('skill-format', 'Include every referenced project-relative resource in the reviewed file closure.');
    }
}
async function stageFiles(dir, files, policy, id) {
    let total = 0;
    for (const f of files) {
        const target = join(dir, f.path);
        const bytes = await retrieve(f, policy);
        total += bytes.length;
        if (total > 32 * 1024 * 1024)
            block('skill-denied', 'Narrow the artifact to the approved staging budget.');
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 });
    }
    if (!matches(dir, files))
        block('skill-digest-mismatch', 'Recheck the complete staged file closure.');
    await inspectFormat(dir, id, files);
}
export async function stageCandidate(project, id, policy) {
    const candidate = rows(policy.candidates ?? [], 'named-gap candidates').find(c => c.id === id);
    if (!candidate ||
        candidate.retrieveApproved !== true ||
        !candidate.namedGap ||
        !candidate.inventoryRef ||
        !candidate.revision ||
        !candidate.provenanceRef)
        block('skill-provenance', 'Establish the gap, first-party inventory and approved upstream before retrieving review material.');
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || id.length > 64)
        block('skill-format', 'Use a conforming skill name.');
    const files = immutableFiles(candidate), base = projectFile(project, '.agent-team/inert-review');
    if (base !== join(project, '.agent-team', 'inert-review'))
        block('skill-denied', 'Keep the review directory outside native discovery paths.');
    mkdirSync(base, { recursive: true });
    const scratch = mkdtempSync(join(base, 'review-'));
    try {
        await stageFiles(scratch, files, policy, id);
        return {
            id,
            digest: candidate.digest,
            source: candidate.source,
            revision: candidate.revision,
            staging: scratch,
            files: files.map(f => ({ path: f.path, sha256: f.sha256 })),
            format: 'passed',
            activated: false,
            next: 'Inspect all staged bytes, transitive dependencies, provenance, license, scope and paired benefit before authorizing activation.',
        };
    }
    catch (error) {
        rmSync(scratch, { recursive: true, force: true });
        throw error;
    }
}
export async function skillPlan(project, assignment, policy) {
    const plan = [];
    for (const pin of rows(assignment.skills, 'skill pins')) {
        const id = text(pin.id, 'skill id');
        try {
            if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || id.length > 64)
                block('skill-format', 'Use an Agent Skills directory name.');
            const files = immutableFiles(approved(pin, assignment, policy));
            const target = skillTarget(project, text(assignment.harness, 'harness'), id, policy);
            const dest = projectFile(project, relative(project, target.directory).split('\\').join('/'));
            const status = dest !== target.directory
                ? 'version-conflict'
                : !existsSync(dest)
                    ? 'missing'
                    : !matches(dest, files)
                        ? 'version-conflict'
                        : (await target.discover())
                            ? 'present-visible'
                            : 'present-not-visible';
            plan.push({
                id,
                digest: pin.digest,
                destination: dest,
                status,
                required: pin.required,
                reasonCode: status === 'missing'
                    ? null
                    : status === 'present-visible'
                        ? 'skill-present'
                        : status === 'version-conflict'
                            ? 'skill-version-conflict'
                            : 'skill-not-visible',
            });
        }
        catch (error) {
            if (!(error instanceof LifecycleBlock))
                throw error;
            plan.push({ id, status: 'blocked', reasonCode: error.reasonCode, recovery: error.recovery });
        }
    }
    return plan;
}
export async function resolveSkills(project, assignment, policy, transaction) {
    const receipts = [];
    for (const pin of rows(assignment.skills, 'skill pins')) {
        const id = text(pin.id, 'skill id');
        if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || id.length > 64)
            block('skill-format', 'Use an Agent Skills directory name.');
        if (pin.required === false &&
            strings(policy.optionalWithoutSkill ?? [], 'explicit optional skips').includes(id)) {
            receipts.push({ id, reasonCode: 'skill-optional' });
            continue;
        }
        const review = approved(pin, assignment, policy), files = immutableFiles(review);
        const target = skillTarget(project, text(assignment.harness, 'harness'), id, policy);
        const dest = projectFile(project, relative(project, target.directory).split('\\').join('/'));
        if (dest !== target.directory)
            block('skill-version-conflict', 'Resolve linked installation paths without replacing existing files.');
        const receiptDir = projectFile(project, '.agent-team/provisioning');
        if (receiptDir !== join(project, '.agent-team', 'provisioning'))
            block('skill-denied', 'Use a project-owned staging directory outside native discovery.');
        mkdirSync(receiptDir, { recursive: true });
        transaction.lock(project, id);
        let scratch;
        try {
            const receiptPath = join(receiptDir, text(assignment.harness, 'harness') + '-' + id + '.json');
            const present = existsSync(dest);
            if (present && !matches(dest, files))
                block('skill-version-conflict', 'Preserve the existing project copy and reconcile its version.');
            if (!present) {
                scratch = mkdtempSync(join(receiptDir, 'stage-'));
                await stageFiles(scratch, files, policy, id);
                mkdirSync(dirname(dest), { recursive: true });
                if (existsSync(dest))
                    block('skill-version-conflict', 'Inspect the new project installation before retrying.');
                transaction.install(dest, scratch, files);
                scratch = undefined;
            }
            if (present)
                await inspectFormat(dest, id, files);
            if (!(await target.discover()) || !matches(dest, files)) {
                block('skill-not-visible', 'Check target project trust and skills/list. Restore fresh native discovery before dispatch.');
            }
            const receipt = {
                id,
                digest: pin.digest,
                source: pin.source,
                revision: pin.revision,
                reviewRef: pin.reviewRef,
                destination: dest,
                role: assignment.owner,
                harness: assignment.harness,
                nativeDiscovery: assignment.harness === 'codex' ? 'skills/list:repo:enabled' : 'host-adapter:project:enabled',
                roleIsolation: false,
                prior: present ? 'matching' : 'missing',
                reasonCode: present ? 'skill-present' : 'skill-installed',
            };
            const prior = existsSync(receiptPath)
                ? object(JSON.parse(readFileSync(receiptPath, 'utf8')), 'prior lock')
                : null;
            const record = {
                ...receipt,
                prior: prior?.digest === pin.digest ? prior.prior : receipt.prior,
                roles: [
                    ...new Set([
                        ...(prior?.digest === pin.digest ? strings(prior.roles ?? [], 'locked roles') : []),
                        String(assignment.owner),
                    ]),
                ],
                rollback: 'Remove only the recorded project directory when the original state was missing and every digest still matches.',
            };
            transaction.receipt(receiptPath, JSON.stringify(record, null, 2) + '\n');
            receipts.push(receipt);
        }
        finally {
            if (scratch)
                rmSync(scratch, { recursive: true, force: true });
        }
    }
    return receipts;
}
