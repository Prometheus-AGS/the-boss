---
description: Dated record of every upstream CherryHQ/cherry-studio merge into The Boss fork, plus open branding items carried between merges
sources:
  - docs/dev/contrib/upstream-merges.md
  - .agents/skills/upstream-merge/SKILL.md
---

# Upstream merge log

What each merge actually hit. Rules belong in [the playbook](./upstream-merges.md);
this page is history and carry-over. Newest entry first. The `upstream-merge` skill
appends here as its last step.

## 2026-12-02 — upstream v2.2.6 (`daf4eb1a0d`)

- **Taken:** 426 upstream commits through `daf4eb1a0d`. Retained the fork's 2.2.52 application version and release identity. Added the upstream 2.2.4–2.2.6 notes to the bundled history.
- **Runtime:** integrated the upstream execution, reply-part ledger, and local-agent changes with the existing UAR and DeepSeek Harness drivers. Preserved the UAR instance and BossFang connection configuration, channel permissions, and runtime-specific MCP tool visibility.
- **Persistence:** preserved the SQL and journal entries already shipped by The Boss, including migrations 0042 and 0043. Carried forward the upstream schema changes in new migrations with snapshots that retain the MCP server working directory.
- **Packaging:** adopted the upstream runtime workspace builds and Pi ACP bundle. Retained the Boss customer release pipeline and explicit China package entry points. The follow-up upstream merge includes the Windows installer shortcut fix at `60b0075dc5`.
- **Integrations:** pinned published Mini Skills 1.23.1 at `4d1138253e` and synchronized the 106-skill mirror. UAR 1.4.0-rc.6 remains pinned because 1.4.0-rc.7 has no release tag or desktop payload records. Compass and Surreal Memory Server match their source repositories' current main commits.

## 2026-11-24 — upstream v2.2.3 (`514d3cb0ef`)

- **Taken:** 164 upstream commits after reconciling local main with the published Boss 2.2.51 tree. The local candidate is The Boss 2.2.52.
- **Conflicts:** retained the Boss packaging and release identity, regenerated the lockfile with matching Claude SDK binaries, and combined upstream agent creation, MCP skills, task reuse, and follow-up changes with fork-specific runtime and workspace behavior. Corrected DSH callers affected by moved prompt and skill APIs. Preserved UAR model assignment in the new agent profile.
- **Channel permissions:** restricted per-turn channel overrides to runtimes that apply them. UAR and DSH channels inherit the agent mode. Stored unsupported overrides now fail explicitly before dispatch. Withheld Agent configuration tools on UAR and DSH because their bridges cannot apply approved replacement input.
- **Locales:** merged both catalogs by key. Korean keeps the upstream translations with English fallback for Boss-specific strings, consistent with the earlier Czech merge.
- **Integrations:** imported the three published UAR 1.4.0-rc.6 desktop payload records from `84840af1eb`. Pinned Mini Skills 1.21.0 at `fe31b83b49` and regenerated the skill mirror. The Surreal Memory Server source and image digest already match the current published Boss pins.
- **Gate:** `pnpm build:mac:arm64` passed, including DMG verification, the mounted application signature, and the packaged UAR integrity check. The local DMG is Developer ID signed and unnotarized. All 205 focused tests passed. Source lint reported zero errors after excluding generated and local artifacts. Documentation, translation coverage, and Mini mirror checks passed.

## 2026-11-17 — upstream v2.2.2 (`1355ed53c3`)

- **Taken:** 56 upstream commits through `1355ed53c3`, following reconciliation with the published Boss 2.2.49 source.
- **Conflicts:** combined upstream failure classification with Boss MCP output projection, retained Boss backup identity compatibility, adopted the moved error-reporting tests, and retained both chat integration imports. Regenerated the dependency lock from the merged manifests.
- **Integrations:** pinned Mini Skills 1.17.0 at `2b085a88e834e8af62a59ce46dd7cc5b37eeb619` and refreshed the bundled skill mirror.
- **Startup:** compare bundled and installed Mini semantic versions. Equal, newer, and uncomparable populated installations are preserved. Interrupted upgrades retain their prior version and retry. Individual Mini skill synchronization uses the installed pack and its version.
- **Gate:** `pnpm build:mac:arm64` passed, including DMG checksums and the mounted application signature. Nine isolated packaged startup scenarios passed, covering upgrades, equal/newer preservation, interrupted-copy retry, stale-marker recovery, unknown-version preservation, fresh installation, and user-authored skill preservation. Source lint had zero errors; documentation and 149045 translation checks passed. The local DMG is Developer ID signed and unnotarized.

## 2026-11-13 — upstream v2.2.1 (`89ed7aa1df`)

- **Taken:** 144 upstream commits since the previous merge, including Pi 1.5.2, updated MCP OAuth and Polish localization.
- **Identity:** retained The Boss 2.2.47 and kept upstream 2.2.0 and 2.2.1 notes under separate headings in the matching historical entries.
- **Persistence:** carried the fork’s MCP working directory through the two new upstream SQLite snapshots.
- **Integrations:** pinned Prometheus mini skills 1.15.0 and UAR main `713466935665` for the local Apple Silicon candidate.

## 2026-11-09 — upstream v2.1.10 (2a5a12a179)

- **Taken:** 403 upstream commits through 2a5a12a179.
- **Documentation:** adopted upstream’s docs/dev layout, moved the fork’s release and integration guides with their references, and preserved the bilingual contributor guide.
- **Identity:** retained The Boss product metadata and release history. Included upstream 2.1.9 and 2.1.10 in the historical notes.
- **Gate:** local installer and publication verification pending.

## 2026-10-29 — upstream v2.1.8 (`4637aa0b56`)

- **Taken:** 66 upstream commits after the existing fork baseline, through `4637aa0b56`.
- **Conflicts:** kept The Boss documentation links in the MCP preset and settings, combined the fork’s DeepSeek dependencies with upstream Pi 1.4.0, regenerated the lockfile and preference schema from the merged definitions.
- **Rebranded:** new macOS permission descriptions and tool-install error messages.
- **Retained:** The Boss identity, integration settings, UAR and BossFang packaging, and the mini skill-pack gitlink. Upstream’s Pi 1.4.0 patch replaces its 1.0.0 predecessor; the fresh dependency installation applied the merged patch set.
- **Gate:** native payload builds, packaged Mac build, integration validation, and release publication remain pending. Windows payload preparation exposed an invalid UAR KBD symlink; the build checkout excludes KBD history on Windows with operator approval.
- **Lessons:** none.

## 2026-10-24 — upstream v2.1.7 (`4558f53c96`)

- **Taken:** 22 upstream commits from `909214f68d` through `4558f53c96` into the Boss 2.2.41 source.
- **Conflict:** `src/shared/data/preference/preferenceSchemas.ts` — regenerated from the auto-merged target-key definitions, retaining both Boss integration preferences and upstream's `chat.message.keep_intermediate_text` preference. Timestamp-only generator changes in the other three outputs were discarded.
- **Rebranded:** no new Cherry product or assistant identity was introduced by this upstream delta.
- **Retained:** Boss branding, UAR lifecycle integration, mini gitlink, release workflow, and the existing Streamdown patch hunk. Upstream's additional Streamdown patch hunk and new code-highlighting dependencies were adopted; its retired `@streamdown/code` patch was removed with the upstream implementation.
- **Gate:** static merge and fork-preservation review completed; full lint, integration, and release gates remain at the completed Boss release boundary.
- **Lessons:** none.

## 2026-10-22 — upstream v2.1.7 (`909214f68d`)

- **Taken:** 7 upstream commits from `41c240712e` through `909214f68d`, on top of the committed October 22 Boss integration branch.
- **Conflicts:** none; the merge was previewed with `git merge-tree` and applied without unmerged paths.
- **Rebranded:** no new product or assistant identity was introduced by this seven-commit delta.
- **Retained:** Boss branding, UAR lifecycle integration, mini gitlink, and release workflow remained on the fork side of the merge. The earlier large integration merge is `a52f785e21`.
- **Gate:** pending the completed 2.2.41 release source boundary.
- **Lessons:** none.

## 2026-10-01 — Cherry Studio main (upstream Grok compatibility)

- **Baseline:** Boss `7653c6a3e22a778f202b1d8a1f8a1edca36f47a1`; upstream `e2f53146eb6944718b091661df0854c75a4d933a` (94 incoming commits).
- **Version:** retain The Boss 2.2.9; upstream 2.1.4 must not downgrade the fork.
- **Conflicts:** combine upstream native-module filters with UAR payload exclusions; preserve Boss home directory with upstream isolated developer profiles; retain UAR enablement while adopting upstream removal of DSH from new-agent choices; retain both channel imports.
- **Persistence:** all shipped Boss migrations through 0025 are unchanged. Generate a fresh 0026 from the merged schemas for remote commands, diagnostics and paired-device identity/grants. Do not reuse upstream snapshot identities.
- **Preferences:** regenerate from merged source definitions; restore timestamp-only generated changes.
- **Locales:** per-key three-way merge of 26 catalogs; preserve Boss keys and branding. Adopt current network and invitation descriptions. Preserve distinct Boss/upstream 2.1.3 release notes in source-labelled sections within the existing unique-version schema. Regenerate built-in product knowledge from resolved sources.
- **Dependencies:** regenerate lockfile from upstream baseline with fork dependencies and patches; use Node 24. The first install under Node 26 left missing native bindings; a forced installation under Node 24 completed.
- **Retained worktrees:** no unmerged commits on the primary local branch. Convergence docs commit 480703469a remains separate. Older UAR branch commits f045e9636b, bae9d0aaf4, d40c2f2cd4 and launch-isolation e11fedb1ef remain ancestry-unmerged and are not silently imported; 51c231efe7 and 996f8d0460 have patch equivalents in main. Local modifications and untracked files remain in their original checkouts.
- **Grok protocol:** retain the existing OAuth subscription provider and saved IDs. Compare official xai-org/grok-build source `2bdd1d6a6369de0e8c68132ea4539e9abd9e14a8` (source version 1.0.45) with npm `@xai-official/grok` 1.0.46. Target the published compatibility version; add proxy authentication-response and interactive-mode headers, truthful The Boss client identity, and token-request version headers. Preserve core scopes, PKCE, refresh and subscription-only billing. Add localized recovery messages for authentication, model, entitlement and client-version errors. No Grok executable is bundled.
- **Evidence boundary:** missing headers and stale version are source-confirmed discrepancies; recent local logs contain no Grok requests. Max entitlement success has not been reproduced or demonstrated. The source and npm versions differ; this entry does not claim their implementations are identical.
- **Built source:** `b8924a6215ea21037cc867b6d578f249d4c04989`, following merge `ec199e2e15`. `pnpm build:mac:arm64` completed compilation; the first packaging attempt stopped at an uninitialized nested liter-llm checkout. Initialize its pinned `0617979022aea621dd13541dee07ad84ffcf7d21` revision and rerun only electron-builder packaging, then `validate-release-package.cjs darwin-arm64`: passed. An earlier superseded attempt was stopped to include the signed-out Pi OAuth correction found at the completed boundary.
- **Local artifact:** `dist/The-Boss-2.2.9-mac-arm64.dmg`, 704158896 bytes, SHA-256 `6b39b03aa4560e0190b224cb320ab42732eb863065b4556e7af6fdc48cf170e8`. Developer ID signed, mounted-image signature validated, not notarized, not published. UAR-enabled local profile includes pinned sidecar `afeb528b794961483862436edac6b7063065d66e`; mini inventory is 107 skills and 3795 runtime files.
- **Operated:** launch the exact packaged app with an isolated user-data directory. Its actual startup migrates a populated migration-0025 database to 0026, preserves a custom provider, retains `mcp_server.cwd`, and creates the new remote-command/diagnostic tables. Onboarding still shows “Set up LLM Providers.” Integration-settings and UAR administration snapshot IPC return successfully. Grok provider UI launches the browser OAuth flow and shows waiting/cancel feedback.
- **Checks:** build TypeScript compilation and i18n completeness passed (92976 translations). Repository-wide lint stopped on 111 findings, primarily pinned skill payloads; unrelated automatic edits were reverted. Documentation link checking stopped on three pre-existing links in bundled Vercel skills. No unit suites ran.
- **Signed-in retry:** xAI browser consent displayed a manual authorization code while the app awaited its loopback callback. Official source supports manual entry; add the Grok-only masked input and typed IPC with current-window/request ownership, PKCE, expiry and callback-URL state validation. All 13 renderer locales are translated. Neither codes nor tokens are logged. The operator subsequently completed sign-in; the rebuilt app retained that token. The new manual-code branch is compiled but was not needed in the successful retry and remains without a completed live exchange receipt.
- **Replacement build:** source `dd8e8ceed7f8943c6ef66ff9431737d3f87f46ad`; full `pnpm build:mac:arm64` passed after correcting a compiler-reported asynchronous IPC return type. The DMG mounted and its application signature passed validation. It supersedes the earlier local artifact: 704198526 bytes, SHA-256 `40cada16def8f09bd61a5cf41682147f1a034f95732ae3726059d639cc04fca9`. Signed, not notarized, not published. Translation completeness passed for 93054 entries.
- **Live Grok operation:** the exact packaged Mac app (PID 75563, isolated persistent profile, CDP 9237) reports an OAuth token. Production `ai.text.generate` returned `GROK_BOSS_READY.`; normal chat streamed 23 chunks and completed successfully. A Pi agent using `grok-cli::grok-build` streamed `GROK_AGENT_READY`, then answered `orchard` from prior-turn context. Cancellation after a text delta was accepted and reached terminal `paused` state. The conversation and model selection were visible in the actual app. These operations use the OAuth subscription transport; no API-key fallback was configured. The account tier and any provider-internal model alias resolution were not independently established.
- **Remaining limits:** native Windows x64 operation, manual-code exchange, notarization and publication remain separate evidence gaps. Existing migration/settings receipts remain applicable; they were not rerun. No unit suites ran. Git commits are locally SSH-signed; GitHub reports `no_user` for the configured author email.

## Open items

Branding work known to be outstanding. Close an item by moving it into the entry of
the merge (or commit) that fixed it.

- **Release notes** — `electron-builder.yml` `releaseInfo.releaseNotes` is upstream's
  "Cherry Studio X.Y.Z" text, replaced wholesale every release. Needs a fork-owned
  source (e.g. generated in `.github/workflows/the-boss-release.yml`) rather than a
  per-merge edit.
- **Product name in translations** — 42 non-English strings still say "Cherry",
  "Cherry Studio", or "Cherry-Studio" where `en-us` says "The Boss" (as of
  2026-09-22): 28 renderer (`de-de` 7, mostly `settings.dependencies.remove*ConfirmMessage`
  elsewhere) and 14 main-process (`apiGateway.docs.*`, plus 2 in `de-de`).
- **Product name in code and bundled agents** — `apiGateway/app.ts` (`'Cherry Studio API'`),
  two headless reasons in `builtinAgentGuardRules.ts`, and the built-in agents' bundled
  skills (`resources/builtin-agents/cherry-assistant/.claude/skills/**`,
  `resources/skills/cherry-tool-guide/**`).
- **Existing rows keep old names** — the default assistant seeder runs only on a
  fresh database, so installs seeded before the 2026-09-22 rename keep
  "Cherry Assistant". A rename seeder for the default assistant (like the one
  `cherrySupportSeeder` has for `Cherry 支持`) would fix them.

## Entry template

```markdown
## YYYY-MM-DD — upstream vX.Y.Z (<merge commit>)

- **Taken:** N upstream commits, <base>..<upstream sha>
- **Conflicts:** <file> — <resolution>
- **Rebranded:** <what upstream introduced that we renamed>
- **Left as upstream:** <accepted leftovers, and why>
- **Gate:** pnpm lint ✓, <tests run> ✓
- **Lessons:** <new rule added to the playbook, or "none">
```

## 2026-09-24 — upstream main (merge/upstream-2026-09-24)

- **Taken:** 34 upstream commits, up to `upstream/main`.
- **Conflicts:** `src/renderer/i18n/locales/zh-cn.json` — took upstream's Chinese
  `backup.error.newer_version` / `backup.error.operation_busy` over the fork's English
  placeholders, with Cherry Studio → The Boss.
- **Rebranded:** the `backup.error.newer_version` product name above.
- **Left as upstream:** 2 Cherry lines in test/e2e files.
- **Version:** stays 2.2.0; upstream's `package.json` is 2.1.2 and taking it would sit
  below the fork's shipped 2.1.3.
- **Gate:** `pnpm typecheck` ✓, `pnpm i18n:check` ✓ (after `pnpm i18n:sync` re-sorted the
  auto-merged catalogs).
- **Lessons:** none.

## 2026-09-22 — assistant rename (follow-up, no upstream commits)

- **Rebranded:** default assistant name (`DEFAULT_ASSISTANT_NAME`, zh `Boss 助手`),
  both built-in agent manifests (names and identity instructions), the runtime
  fallback instructions, the Support guard-rule and error text, and
  `chat.default.name` / Boss Support strings in every locale. English was
  already correct; the other twelve locales still said Cherry.
- **Found:** `DEFAULT_ASSISTANT_NAME` was still `'Cherry Assistant'` while the
  seeder's version hash claimed "Boss", so new users were seeded with the Cherry
  name.
- **Lessons:** added the Naming table and two detection values to the playbook.

## 2026-09-22 — upstream v2.1.2 (`2548629140`)

- **Taken:** 32 upstream commits, merge base `c3eda0c2b2`.
- **Conflicts:**
  - `package.json` — kept `name: TheBoss`, took `version: 2.1.2`.
  - `scripts/data-classify/data/target-key-definitions.json` — both sides only
    added keys (upstream: `shortcut.tab.close`, `shortcut.app.window.close`; fork:
    `app.prometheus.home_push.enabled`). The conflict came from fork commit
    `1937e4ab9d` re-sorting the whole file. Took upstream's text and order and
    appended the fork key.
  - `src/shared/data/preference/preferenceSchemas.ts` — regenerated; three other
    generated files had timestamp-only diffs and were reverted.
- **Rebranded:** three new renderer strings in 13 locales
  (`settings.skills.editor.conflict`, `settings.skills.remote.staleDescription`,
  `settings.skills.enableToTry.description`).
- **Left as upstream:** release notes, e2e and test fixtures, one log message.
- **Gate:** `pnpm lint` ✓; tests for the overlapping files plus the Prometheus and menu tests (272) ✓.
- **Lessons:** keyed-JSON and generated-file rules added to the playbook.
