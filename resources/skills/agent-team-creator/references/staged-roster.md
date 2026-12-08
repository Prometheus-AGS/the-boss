# Staged agent teams

A team can investigate before Plan and change owners during execution. The operator opts into this workflow per project. The creator CLI owns the coordination file. Native harness permissions still govern processes, tools and writes. A single builder with independent verification remains available.

The portable response contract is shipped in `schemas/staged-team-decision.v1.schema.json`. A blocked operation returns a reason code and recovery action. Before native dispatch, inspect the accepted state revision and admission event. `models-select` ranks eligible options. The decision in `roster-context` identifies the bound route and its highest-ranked eligible fallback.

## Start from the goal

Initialize the existing schema-v1 team through `init`. Keep the coordination file and the host policy outside worker write scopes. Set `PROMETHEUS_TEAM_AUTHORITY` in the trusted operator process to the host's private projection of existing grants, observations and reviews. The file binds `schemaVersion: 1`, the real project path and the team ID. Workers receive the bounded brief and their native permissions. Keep operator files and credentials out of discovery artifacts and the portable manifest.

Run the following commands with the creator's compiled `scripts/cli.mjs` and `--input <request.json>`. Every state command uses the same `state` path. The gate for native dispatch is an accepted `roster-start` for the exact assignment generation.

| Command | Inputs and result |
| --- | --- |
| `guide` with `checkpoint: discovery` or `roster-draft` | Supply the project, lead assignment ID, goal, sources and optional origin. The draft selects an authorized lead and distinct, independently useful questions. |
| `roster-diff` | Supply desired capability IDs, owners, reasons, current source references and explicit reasons for retired slices. Returns the edits from the existing roster. |
| `roster-preview` | Supply the proposed changes, intent ID and the current state and roster revisions. Inspect the resulting assignments, effects, budget and reasons before applying. |
| `roster-apply` | Submit the approved preview input. An exact retry returns the accepted receipt. Changed bytes under an existing intent ID are refused. A blocked decision includes the recovery action. |
| `roster-start` | Supply the state revision and a task with its ID, owner, generation and expected task revision. The runtime rechecks the authorized route, remaining budget and required skills. Dispatch only after reading the admission event. |
| `roster-context` | Supply the assignment ID. Returns the workspace, scoped brief, roster and task revisions, selected route, remaining budget, usage receipts, skill pins, findings and evidence. The packet retains the versioned origin, assumptions and open questions. Carry it into Plan and handoff. |
| `roster-effect` | Reserve a stable effect ID before performing the authorized action. Supply the task ID, current owner, generation, task revision and permitted effect. On duplicate reservation, read back the original destination. |
| `roster-account` | Submit the host usage receipt ID and current state revision. The accounting event charges the observed generation once. |
| `roster-assess` | Read blockers and supply optional evidence-bearing signals for duplicate, unowned or conflicting work, persistent disagreement, exhausted budgets and dependency changes. Suggestions require an operator decision. |
| `models-select` | For a staged assignment supply project, state, assignmentId and roleId. Review the eligible primary and fallback and each rejection, including deployment limits, native binding and evidence confidence. |
| `skill-stage` | Supply project, state and a named candidate ID. Review the returned inert directory and complete file manifest before approving activation. |
| `skill-plan` | Supply project, state, assignment ID and owner. Inspect each required pin's local inventory, selected harness visibility and review decision. |

### Example transfer

```json
{
  "state": "/operator/ledger.json",
  "project": "/workspace/example",
  "checkpoint": "execute",
  "expectedRevision": 7,
  "expectedRosterRevision": 2,
  "intentId": "index-transfer-01",
  "changes": [
    {"id": "index", "owner": "writer-b", "action": "reassign", "reason": "Index acknowledgement was lost. Host readback settled the effect."}
  ]
}
```

After post-Plan admission use Execute for live changes and resume. An approved amendment binds `id`, `assignmentId`, `rosterRevision`, `action`, `owner` and `assignmentDigest` to the exact new assignment. Include `remainingBudget` when explicitly approving a refill.

A transition may keep, add, retire, reassign, split, merge, change route or scale down to the lead. Represent a split or merge by explicit edits for each affected capability ID. A retirement uses `retire: true` on the relevant split, merge or scale-down edit. For each split or merge include a `redistributions` group with predecessor IDs in `from`. Each `to` entry identifies the new ID, its allocated `budget`, applicable predecessor `evidence` and outstanding `remaining` items. Allocate the predecessors’ remaining time, cost, quota and retries exactly once. The original tasks retain their evidence and usage history. Supply `addRoles` to adopt previously approved role definitions. For wider permissions, promises or ceilings, resolve the existing amendment and identify it in the change. On revision conflict reload, inspect the changed work, and preview again with a fresh intent.

## Host observations and reviews

Each authorized assignment contains its capability ID, ceiling, and allowed roles. Each role has its permitted checkpoints and a brief with owner, objective, question, scope, inputs, outputs, evidence, dependencies, tools, effects, stop condition, writable boundaries, harness, requirements, budget and exact skill pins. Discovery permits designate the single findings path and confirm native read-only enforcement elsewhere. A story is a reference with story ID, revision, review status and staleness. A draft or unavailable story can still supply questions. Tool access always derives from the host. Store findings, assumptions and open questions with the roster and bind the accepted sources in the Plan handoff.

Configured route records identify alias, resolved model and provider, model revision, account class, native harness, effective deployment context and output limit, approved data classes and locality, observed capabilities, latency and worst-case cost or quota. Retain dated Models.dev, LiteLLM and provider snapshots in `metadata`. Effective limits use the bounded deployment and sourced catalog values. Supply the existing normalized discovery `catalog` and capability planner `routeAdmissions` when available. Entitlement, invocation evidence and per-role override support require separate observations. Use prior approved receipts or an authorized non-sensitive probe. Rank eligible routes using same-profile, same-harness and same-model-revision observations. A public benchmark cannot authorize a route.

For a live writer transfer the host supplies the task ID, owner, harness, current task revision, native quiescence or revocation receipt and complete outstanding effect inventory. A still-live process or ambiguous effect keeps the old owner. A filesystem observer can bind its effect ID and settled outcome to a readback file and SHA-256. An absent receipt alone cannot establish a negative outcome. Preserve actual usage with receipt IDs and retain independent evidence. An old worker may submit a read-only finding through the team lead. Its generation cannot complete the new owner's work.

Review candidates only for a named inventory gap. Pin the source revision and SHA-256 for every relative file in the artifact. A single-file skill uses its raw SHA-256. A multi-file pin hashes canonical JSON of sorted `{path,sha256}` entries. A review covers the license, provenance, Agent Skills format, referenced resources, scripts and complete dependency closure. Record dependency pins, possible effects, checks, compatibility and suspicious or unclear behavior. Reject unresolved findings. Stage only reviewed-source bytes. Hooks, scripts and dependency installers have no installation step.

Compare the same route and harness with and without the skill, using an expected output fixed in advance. Retain measured quality, regressions, overhead, interventions and limits. The affirmative review binds the exact digest, role, harness, resolved deployment identity and receipt. Each script and resource needs its own review reference, authorized effects and pinned transitive dependencies. Project inventory reports missing, version conflict, present-visible, present-not-visible or blocked. During apply and start, the runtime verifies approved cache bytes or fetches the exact upstream, installs under a project-local path and asks the target harness for a fresh inventory. Runtime locks and a pending journal protect the change. After an interrupted write, inspect the authoritative state lock and establish that its recorded owner has exited before releasing that state lock. Retry the original intent with the original operator policy. The writer reconciles the private journal against the committed state, restores only its own matching files on an uncommitted transaction, and preserves committed installations. Changed files require operator reconciliation.

Codex accepts an absolute `codexExecutable` in host policy or resolves the installed CLI from the host path, excluding project directories and npm dependency shims. Codex uses its native app-server `skills/list` with a forced reload and requires the exact enabled project path. Other harnesses require an existing trusted, digest-pinned, read-only inventory adapter with a supported project directory. Mini runs a pinned host-owned `.mjs` inventory adapter with the current Node executable, including on Windows. The host adapter receives `--project <root> --harness <name> --fresh`; it returns the project, harness, freshness and discovered skills with ID, path, scope and enabled state. Unsupported hosts report a blocker. Project-visible skills may be visible to all roles; the manifest records this limitation. Preserve pre-existing installations, keep the receipt and use its rollback instructions.

## Verification and learning

The critic may propose a change. An independent verifier checks the promised behavior on the identified build, and the existing judge consumes that evidence at the established boundary. Reflect records the roster revisions, receipts, costs, elapsed time, actual quota, interventions and observed benefit or harm. Keep the simpler baseline when evidence is limited. A suggestion or learned preference cannot install a skill, raise a budget or authorize a new owner.
