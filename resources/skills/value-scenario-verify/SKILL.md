---
name: value-scenario-verify
description: Verify an adopted finite scenario set at the authorized completed value-phase boundary using the project's existing real-path runner, with a safe oracle-sensitivity challenge, preserved attempts and canonical evidence. Not a runner, repair loop or early check.
license: MIT
compatibility: Node.js 22 or newer. Runs the runner and commands named in the adopted contract's boundaryPacket; API and CLI scenarios need no browser, Rust toolchain, shell or Python helper, or background service.
metadata:
  version: "1.2.0"
  tags: "testing, verification, vlbv, evidence, kbd"
---

# Value scenario verification

## Mandatory value and business-rule trace

Always think in terms of user goals and value—not in tests or assumptions.

Before selecting work or defining acceptance, state the real actor's intended
outcome and its value. In the existing accepted specification or behavior
contract, write plain-language business rules: conditions, expected outcome,
exact representative examples/evidence, exceptions, and unresolved assumptions.
Do not proceed on an unresolved assumption that changes the intended outcome.
Every adopted VLBV scenario must identify the rule it verifies through the
existing `sourceRequirement`, explain value in `usefulOutcome` and `reasonNow`,
and bind its oracle, controls and evidence to that outcome. A labelled assumption
is not a confirmed business rule; use existing owner calibration/adoption to
resolve it before claiming acceptance.

Include only reachable real user journeys, plausible supported failures,
material risks or required safeguards. Omit impossible/artificial cases and
outcomes nobody values; do not invent cases to satisfy counts. Positive and
negative controls remain required where the adopted contract requires them and
must materially distinguish the intended outcome from a false positive.

When a case fails, classify its impact on a reachable, material accepted outcome
before a repair loop. An out-of-scope test failure does not justify changing
proven infrastructure or blocking review. Record and route genuine scope/check
conflicts through existing governance; never silently delete, mask, or weaken a
required check or signed scope. Preserve current phase-end BDD/VLBV, build,
release and approval processes. Tests verify business value, not define it.


Invoke the `value-scenario-verify` skill with a contract reference. This
instruction-only procedure is steps 1–4 of the B4 sequence (admit, freeze, run the
boundary packet once, record) and the targeted rerun of an authorized B5 repair,
as defined once in `kbd-process-orchestrator/references/boundaries.md`. It routes
an adopted boundary packet through existing tools. It does not
intercept commands and grants no permission the host does not provide.

Emit `Starting value-scenario-verify — <phase>` before work. Emit completion with
the actual scoped verdict only after observations are recorded. BLOCKED or
NOT_EXERCISED is never a completed acceptance claim.

## Admit the boundary

Resolve the canonical phase and run, the latest non-superseded contract binding,
and the contract's scenario IDs, exclusions, current candidate, oracle, evidence
invalidation keys, budgets, owned resources and cleanup. Reconcile uncertain
effects from earlier attempts before any retry.

Every agreed production obligation must be complete. A task, hour, commit,
checkpoint, reviewer request or compiler problem is not this boundary, and
unfinished production prevents running it. Readiness for implementation is not
permission to test: run the readiness check, then require separate current
authority for this boundary and its effects. If the frozen contract needs a
material amendment (including `status.implementationComplete`), use the existing
adoption path with `--supersedes`; never edit a bound contract or forge approval.

```
node "<package-root>/scripts/kbd-phase-readiness-check.mjs" --phase "<phase>"
```

Then record the owner's boundary authorization once, before the first attempt
(B4; `--boundary B5` for an authorized repair). Closure lists runner output under
`boundaryPacket.runnerOutputGlobs` that is older than this event (report only):

```
node "<package-root>/scripts/kbd-boundary-authorize.mjs" --phase "<phase>" --authorizer "<who>"
```

Replace `<package-root>` with the absolute root of the loaded mini package; keep
the consumer working directory and quote paths.

## Run the smallest adequate real path

Use the exact commands in `boundaryPacket.commands`, once, in order, through the
project's existing runner (for example `bdd-cucumber-js` features on Node). Use
the real process, network, filesystem or CLI boundary: a Node/API or CLI journey
needs no browser. A mock that replaces the behavior under test is a substituted
boundary, recorded as such. A missing runner, permission, fixture, identity or
isolation is BLOCKED; never install tools or silently skip an adopted case.

Invoke each packet command exactly as given, once: no appended commands, pipes,
`echo` wrappers or retries. The runner's receipt records its own exit status and
observations. Read receipts, results and evidence files with file-reading tools;
do not run additional commands to inspect, re-run or summarize them. Any command
outside the packet is outside this boundary's authority.

Freeze source, configuration, fixture and candidate digests before running.
Assert the contract's externally meaningful observation against an independent
source of truth. Then challenge each material oracle family safely: run the
agreed plausible false positive or negative control (for example a deliberately
wrong expected value or a mutated copy under the scratch fixture root) and
confirm the real assertion fails. Never mutate production sources or shared
state for this. A disconnected `return false` step proves nothing about
sensitivity, and process exit zero alone is not an observation.

## Retain every material attempt

Save original runner output and observations before deriving any verdict. Record
contract/run/phase/scenario/assertion identity, expected-truth source, digests,
actual argv, what was attempted and observed, real versus substituted boundaries,
failed and successful attempts, consumed-budget high-water marks, repair lineage,
uncertain effects, restoration and cleanup.

| Situation | Disposition |
|---|---|
| Real exercised product oracle unmet | FAIL, with the observation |
| Required assertion never exercised, disabled or always true | NOT_EXERCISED; cannot pass |
| Stale candidate, configuration, oracle or evidence | BLOCKED; keep the stale attempt |
| Runner, prerequisite, fixture, permission or isolation unavailable | BLOCKED, not a product failure |
| Cleanup failed or effects uncertain | BLOCKED; reconcile before retry |
| Correct scoped observation, effective negative control, limits and cleanup met | PASS within that scope |

Never overwrite an earlier failure with a later green receipt. Budget exhaustion
checkpoints BLOCKED without dropping mandatory constraints. An authorized repair
(B5) finishes its complete implementation batch before one targeted reverification
of only the affected scenarios and their negative controls, consuming
`budgets.repairAttempts`;
preserve prior consumption and re-evaluate affected evidence. Start no automatic
repair loop, new task, new phase, publication or successor.

## Return evidence to the existing writer

For a phase adopting `scenarioAdmission`, submit the enrolled runner’s checker
receipt through the installed item adapter. Read native readiness for the
selected ID, required control, owner and next action. A signed control-only B5
retains the accepted checker receipt and dispatches just the named comparison.
On resume, carry the contract and calibration references, receipt IDs, failed
attempts, consumption and unresolved effects. Reread native readiness before
another dispatch. The native terminal event records closure. See
[the scenario admission procedure](../kbd-process-orchestrator/references/boundaries.md#working-one-open-item-at-a-time).

Record observations through CLI flags. With native scenario admission, submit
the enrolled checker's gate ID. Native readiness determines the result.

```
node "<package-root>/scripts/kbd-item-run.mjs" record --phase "<phase>" --item "<scenario>" --receipt "<checker-gate-id>"
```

For a legacy item attempt, name its own captured outputs and the production sources.
For a legacy whole packet, use project-relative paths to the original runner output.
Supply the observed verdict, what was attempted, and the actual observation.

```
node "<package-root>/scripts/kbd-item-run.mjs" record --phase "<phase>" --item "<scenario>" --verdict FAIL --attempted "<entry exercised>" --observed "<actual mismatch>" --evidence "<attempt output filename>" --source "<source file>"
node "<package-root>/scripts/kbd-item-run.mjs" record-packet --phase "<phase>" --item "<scenario>" --verdict FAIL --attempted "<entry exercised>" --observed "<actual mismatch>" --evidence "<runner output path>" --source "<source file>"
```

Repeat `--evidence` for assertions and control observations, and `--source` for
each relevant production input. A whole-packet `PASS` requires a bound `output-regex`
oracle comparator with an anchored pattern in `oracle.observation`, and a
separate anchored `negativeControl.expectedRejection`. Name the two actual
captures with `--positive-evidence <path> --control-evidence <path>`. The
positive capture must match the adopted oracle, and the control must miss it
and match the adopted rejection. For narrative or exit-dependent predicates,
use the signed item or enrolled checker receipt. An unusable oracle is
`BLOCKED`. Add `--harness`, `--harness-version`, and
`--model` for executor identity. For cumulative accounting, supply
`--budget-source "<meter>"` and repeat `--budget timeMinutes=measured:4`
for the reported dimensions (timeMinutes, toolCalls, repairAttempts, noProgress
and tokens; measured or estimate). Unreported meters remain unknown.

For a failed whole-packet build use `record-packet --phase "<phase>" --failed-build
"<build-command-id>" --receipt "<gate receipt file>" --verdict BLOCKED` with
the same observation, output and source flags. The writer links every dependent
scenario to that receipt. An item run already preserves its own failed build
in the attempt ledger. Include the original failure in the phase reflection.
A later targeted repair uses the owner-authorized B5 item route.

Read the goal decision before another dispatch. For accepted phase closure use:

```
node "<package-root>/scripts/kbd-phase-close-eval.mjs" --phase "<phase>"
```

Only that evaluator closes a bound phase; FAIL or BLOCKED stays recorded and the
phase stays open. Unsupported terminal vocabulary (cancelled, deferred, "closed
unmet") stays refused and is never mapped to PASS.

Report these separately: authored implementation, measured contract acceptance,
demonstrated runtime value, unresolved gaps, and release authority. Independent
final review stays separate.
