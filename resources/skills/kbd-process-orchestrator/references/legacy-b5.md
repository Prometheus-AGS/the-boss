# Owner approval for a legacy B5 repair

Use this route when the bound phase uses legacy evidence and has no validation freeze. The failing session ends with the recorded verdict and owner decision. The owner may close the goal unmet or authorize one scoped repair. Keep the owner's signing key and signing agent outside the implementing session's access.

1. From the consumer project, read the failure and generate its exact signing reason. This command is read-only. Substitute the installed package root, phase and scenario ID in all commands.

   ```text
   node "<package-root>/scripts/kbd-boundary-authorize.mjs" --phase <phase> --boundary B5 --item <scenario> --describe-failure
   ```

2. Inspect the item observation or whole-packet receipt, including its candidate, observed result and evidence. Prepare the affected contract amendment with the scoped owner decision in its `adoptionSource`. The adopted oracle, affected item and remaining repair budget delimit the work. Generate the canonical amendment manifest with the exact reason printed above. Save stdout as UTF-8 in `repair.json`.

   ```text
   node "<package-root>/scripts/kbd-scope-authority-template.mjs" amend-contract --phase <phase> --contract <project-relative-contract-path> --approver <owner-principal> --reason "Legacy B5 repair <scenario> after failure <digest>"
   ```

3. In the independent owner signing environment, review the exact manifest bytes and sign using the established KBD scope-amendment key. The principal must be enrolled in the canonical writer's allowed signers.

   ```text
   ssh-keygen -Y sign -f "<owner-key>" -n prometheus-kbd-scope-amendment repair.json
   ```

4. Submit the signed amendment with the current adoption decision ID as predecessor. Record the checked B5 event before any repair edits. Both commands must succeed.

   ```text
   node "<package-root>/scripts/kbd-contract-adopt.mjs" <project-relative-contract-path> --supersedes <previous-adoption-decision-id> --amendment repair.json --signature repair.json.sig
   node "<package-root>/scripts/kbd-boundary-authorize.mjs" --phase <phase> --boundary B5 --item <scenario> --authorizer <owner-principal>
   ```

5. Complete the approved repair and use the existing item runner for its one targeted rerun. The runner checks the signed amendment against live canonical state and the recorded failure again when reserving the attempt. A missing or stale proof leaves the session stopped for the owner.

   ```text
   node "<package-root>/scripts/kbd-item-run.mjs" run --phase <phase> --item <scenario>
   ```

A version 1 packet contains shell-style strings. A scoped rerun through the item runner requires an operator-approved amendment to a version 2 typed packet naming the affected scenario, commands and control. Until that migration is admitted, retain the original receipt and the owner decision.

Frozen and scenario-admission phases retain the existing signed validation repair route. See [the canonical boundary procedure](boundaries.md#working-one-open-item-at-a-time).
