---
name: kbd-goal-check
description: Read the adopted KBD goal and its canonical scenario evidence, report PASS, CONTINUE or STOP, and end an owner-pending or failed session on any harness.
license: MIT
metadata:
  version: '1.2.0'
  tags: 'process, goal, evaluator, kimi, loop, condition-check'
---

# KBD goal check

Use the active phase ID from the current waypoint. Evaluate an existing goal after its execution turn as a separate evaluator. Use the installed package root and keep the consumer project as the working directory. Verdict recording is described in the value-scenario-verify skill.

Before yielding the turn, record and print canonical readiness with:

```
node "<package-root>/scripts/kbd-goal-check.mjs" --phase "<phase>" --record
```

Copy the result line and its decision (affected scenario, owner, next action and evidence) to the transcript. A fresh reader can omit `--record` to read current readiness. The phase directory holds `goal-session.json`, and terminal receipts are retained in `evidence/goal-decisions/`. A checker invocation does not run the packet or close the phase.

| Result | Action |
|---|---|
| PASS | End the goal session. All required outcomes have current evidence. |
| CONTINUE | Take only the named authorized action. An unexercised scenario remains NOT_EXERCISED. |
| STOP FAIL | Preserve the exercised mismatch. The owner chooses scoped B5 or closure of the goal unmet. |
| STOP BLOCKED | Preserve the missing prerequisite or unusable observation and hand the decision to its owner. |
| STOP AWAITING_OWNER | End the session with the specific outstanding decision. |
| STOP BUDGET | End the session with the consumed allowance and outstanding work. Leave a running job alone. |

Native goal conditions must accept both terminal results and read the transcript before requesting another turn. A queue enqueues only on CONTINUE. A Stop hook requests continuation only on CONTINUE. In a plain session print the same readiness and return directly. A terminal handoff is the final turn. The checker's exit status describes command success; the first stdout line carries the decision.

## Owner decisions and running jobs

When the owner must act, record the specific decision in the same invocation with `--awaiting-owner "<decision>"`. A failed B4 or blocked prerequisite already identifies the owner decision. Use no extra polling turn for owner approval.

For a running job, add `--job "<job-id>" --observation "<running observation>"` to record its first observation. A follow-up status observation adds `--check-id "<unique observation receipt>"`. Reuse that ID only to replay the same observation after transport uncertainty. Read current readiness before polling. Each new follow-up consumes the adopted allowance. Record completion with `--job "<job-id>" --job-finished` after the result is available. A resumed session reads the original deadline and check count.

The default adopted limits are ten minutes and two follow-up checks per job. Older contracts with no stated wait allowance require an owner decision before polling. Phase time and tool allowances can stop waiting earlier. The first-run failure threshold is one per phase. A failed shared prerequisite counts once, independently of the number of blocked scenarios. The first failure already ends the session. B5 always requires separate owner authorization. See the [legacy B5 owner procedure](../kbd-process-orchestrator/references/legacy-b5.md).

## Resolve a recorded stop

Use the following commands from the consumer project. The owner can choose `resume` or `close-unmet`. Prepare the exact bytes with the installed command, using the enrolled operator principal as `--approver`:

```
node "<package-root>/scripts/kbd-goal-check.mjs" --phase "<phase>" --prepare-owner-decision resume --approver "<principal>" --manifest-out resolution.json
```

The owner inspects the project, run, phase, contract, stop digest and disposition, then signs in their own signing environment. Keep the private key outside the agent session.

```
ssh-keygen -Y sign -f "<owner-key>" -n prometheus-kbd-scope-amendment resolution.json
node "<package-root>/scripts/kbd-goal-check.mjs" --phase "<phase>" --owner-decision resume --approver "<principal>" --signature resolution.json.sig --record
```

Use the same disposition in both commands. Resume clears the pending handoff and evaluates current evidence and remaining budgets. A surviving mismatch still stops. Closing the goal unmet retains the failure and the signed owner choice. B5 and phase closure have their own authorization paths.
