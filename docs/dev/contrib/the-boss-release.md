---
description: Native integration payloads, serialized publication, and installed acceptance for The Boss
sources:
  - .github/workflows/integration-payload.yml
  - .github/workflows/the-boss-release.yml
  - build/integration-sources.json
  - scripts/import-uar-sidecar-payloads.cjs
  - scripts/package-prometheus.js
  - scripts/package-throughline.cjs
  - scripts/validate-release-package.cjs
  - build/throughline-release/manifest.json
  - src/main/utils/throughlinePack.ts
  - src/main/utils/prometheusPack.ts
  - src/main/utils/builtinSkills.ts
  - .github/workflows/the-boss-finalize-release.yml
  - scripts/publish-complete-release.cjs
  - scripts/release-capacity.cjs
  - scripts/release-preflight.cjs
  - scripts/release-profile.cjs
  - scripts/update-release-entry.cjs
  - src/renderer/pages/settings/PrometheusSettings/IntegrationPage.tsx
---

# The Boss integration release

The 2.2.45 managed Docker stack uses SurrealDB 4.0.0 and Surreal Memory Server 1.11.0. Fresh installations use the image digests in the packaged manifest. For an existing 3.x datastore, back up the volume and follow the [SurrealDB 4.0 upgrade guide](https://surrealdb.com/docs/build/migrating/from-old-surrealdb-versions/3x-to-4x) before starting the upgraded managed stack.

The RC4 sidecars use the commits pinned in `build/integration-sources.json`. The Windows build includes a follow-up for MSVC and the Windows service wrapper. Each desktop payload is published under a platform-specific tag with the source SHA, and the application manifest pins the archive checksum.

The Boss uses **The Boss integration payload** followed by **The Boss Release**.
The upstream Cherry Studio release runbook describes a separate workflow. For this
integration release, the operator has authorized commits and publication and has
selected installed Windows x64 and macOS applications as the functional
acceptance boundaries.
Do not run intermediate test suites, review loops, or standalone verification
builds. Fix compiler and packaging failures in the actual release builds.

## Select the customer release profile

The release workflow is manually dispatched with an explicit frozen application
version and customer profile. `release_version` must match `package.json`, and a
version already associated with another source or profile is rejected. The
`non-uar` profile publishes Windows x64/ARM64 and macOS arm64/x64 with
`THE_BOSS_UAR_ENABLED=0`; it remains the emergency path when UAR sidecar payloads
are unavailable. The 2.2.42 dispatch defaults to `uar-enabled`; selecting the
emergency profile is explicit.

For a UAR customer release, dispatch the workflow with `release_profile` set to
`uar-enabled`. The workflow reads immutable sidecar records from the committed integration manifest. Supply explicit record URLs when selecting an alternate published payload for the same source pins. The workflow
imports and validates the complete Windows x64 and macOS arm64/x64 payload set before
selecting jobs, repeats the import in each native job, and uses the explicit
`build:win:x64:release:uar`, `build:mac:arm64:release:uar`, and
`build:mac:x64:release:uar` package scripts.
Those scripts set `THE_BOSS_UAR_ENABLED=1` for compilation, packaging, and package
validation. Package validation probes the installed sidecar payload before an
installer can be published, and release metadata must carry the same UAR profile.
An existing GitHub release tag can only be resumed with its recorded profile, so
switching between non-UAR and UAR requires a new application version and tag.
The UAR profile supports Windows x64 and macOS arm64/x64 for this release.

### One Mac artifact for local operation and publication

`pnpm build:mac:arm64` uses the public UAR-enabled profile and the immutable
payload records in `build/integration-artifacts.json`. Operate that packaged
application, then publish the same DMG; a second Mac compilation is unnecessary.
For a local native UAR candidate, run `pnpm build:mac:arm64` with
`THE_BOSS_UAR_LOCAL=1`, `THE_BOSS_LOCAL_UAR_SOURCE_DIR` and
`THE_BOSS_LOCAL_UAR_CANDIDATE_RECORD`. The local profile verifies the
candidate against `build/local-uar-source.json`. The resulting installer is
local-only. Release jobs use the explicit release scripts above.

### Mini Skills startup upgrades

Application startup compares the bundled Mini Skills semantic version with the
installed pack's completed manifest version, falling back to `package.json` for
older installations. The app upgrades only when its bundled version is greater.
Equal and newer installed versions are reused. An existing pack with missing or
invalid version metadata is preserved and the reason is logged.

A new installation is copied automatically. During an upgrade, the previous
version remains recorded until all required assets finish copying. Interrupted
copies retry at the next launch. Individual built-in Mini skills are synchronized
from this installed pack using the pack version, so launching an older app
preserves a newer Mini installation. User-authored skills retain their ownership
protection.

### Managed command installation

Windows NSIS registers the public CLIs for the installing user, and app startup retries registration for the active profile. On macOS, the first launch or upgrade updates the managed shell blocks. Open a fresh terminal after installation. The Boss places its command directory first among user entries and runs Mini Skills and Throughline with its private Node.

Use **Repair PATH** to retry a blocked upgrade or locate a Windows machine-PATH executable that takes precedence. Cleanup is limited to Boss-owned command copies and registrations.

### Throughline startup installation

The Boss ships the standalone Throughline release with Storyteller, Project
Wiring, their local CLIs, schemas, templates, and references. The release pin and
original archive live in `build/throughline-release/`. The packaging hook verifies
the archive digest and every file before expanding it. The installer verification
checks the expanded files on each native platform.

On launch, The Boss installs the pack into the app profile. A newer bundled
version upgrades the managed installation. Existing skills from other sources
retain their ownership. The app makes the two skills available without applying
Throughline wiring, trust declarations, or extension actions to a project.
Use `boss-throughline` for the installed CLI and `boss-throughline wiring` for
Project Wiring.

To update the bundled release, use a published Throughline pack, record its tag,
source commit and SHA-256 in the release manifest, and replace the checked
archive. Rebuild and exercise the startup path in an isolated profile.

### Existing embedded UAR data

The managed UAR startup path upgrades a legacy SurrealDB 3.x SurrealKV data
directory before the RC4 sidecar starts. It holds the database lock while
copying and verifying the data, runs the sidecar's offline migration against
the copy, then retains the original under `.runtime-db-upgrade/original` next
to the live database. A retry restores the original path if startup was
interrupted between the two cutover renames. External UAR and managed remote
persistence continue to use their own storage lifecycle.

The RC4 release payload must include the sidecar's offline migration and
locking commands. Validate a populated private profile through the packaged
app before promoting the payload or publishing installers.

## Produce the payload and installers

1. Commit the complete production changes in each source repository. Freeze those
   revisions in `build/integration-sources.json` and the mini gitlink. The mini
   payload includes its scripts, libraries, references, agents, rules, templates,
   configuration, Docker assets, and Node dependencies, alongside every skill.
2. Dispatch `integration-payload.yml` with a new immutable `boss-tools-*` tag.
   Native Windows, macOS, and Linux runners build Compass, Rust Filesystem,
   Prometheus, and pk for x64 and ARM64. Compass enables `surreal-remote`; JSON
   and SQLite remain included. Node archives and parser sources have pinned
   checksums. Service jobs publish both architectures and combine their manifests.
3. Make both GHCR service packages public. Confirm the published manifests are
   readable anonymously so installed users do not need GitHub credentials.
4. Download the generated `integration-artifacts.json` into `build/`, then commit
   it. Never substitute placeholder hashes or URLs. Its source revisions, binary
   hashes, Compass skill archive, and image digests define the payload.
5. Set a new application version, then dispatch `the-boss-release.yml` from that
   committed source with the exact `release_version` and intended customer
   release profile. Version, profile, and source SHA are frozen before a draft
   release is created. Each native runner reports free disk, free/total memory,
   packaged payload size, and the immutable native payload identities before
   packaging. The non-UAR profile produces two Windows setup
   installers and two macOS DMGs. The UAR profile requires three sidecar release
   records and produces Windows x64 and macOS arm64/x64 installers. Compiler checks
   inside the packaging commands are part of the build. Retain the separate
   Windows and macOS signing configuration and report actual signing status in
   the release metadata.
6. Each successful native job uploads its installer to the draft GitHub Release
   and saves its platform manifest as a workflow artifact. Publication waits for
   every selected native job to succeed. The final job downloads each installer
   from the draft release and checks its byte size and SHA-256 against the native
   manifest. It then uploads immutable
   `release-platform-v<version>-<profile>-<platform>-<arch>-<source>.json` records.
7. The final job generates one complete release manifest and confirms no
   platform remains pending. It makes the GitHub Release public before committing
   the manifest to the default branch. The live download page reads that manifest
   directly, with normal GitHub CDN caching. All three download links update
   together without a landing workflow or Lovable republish. Confirm the live
   page shows the intended version and all three links after publication.

For a failed native build, the payload workflow retains completed tool artifacts
and compiler caches. Its `reuse_native_run`, `native_tools`, and `reuse_image_run`
inputs allow completed payloads to be reused while rebuilding affected tools.
Publication still requires every tool/platform record. An `images_only` run can
repair service images independently.

If GitHub schedules only part of the installer matrix, dispatch the missing platforms at the same frozen source. After the native jobs succeed, dispatch **Finalize The Boss release** with the frozen version, source commit, profile and the completed installer run IDs. It checks every platform record and draft installer before publishing the complete manifest. If publication was interrupted after the GitHub Release became public, rerun the same finalizer to finish committing the manifest.

## Installed Windows walkthrough

This walkthrough is for the operator's PC after downloading the published setup
installer for its architecture. A successful build does not complete acceptance.

1. Install and launch The Boss. Open **Settings → Prometheus**. Confirm the
   packaged skill inventory, tool versions, and command directory are displayed.
   Open a new terminal and run `compass --version`, `prometheus --version`, and
   `pk --version`. Use **Repair PATH** if registration needs repair.
2. Open two conversations with different workspace folders. In Prometheus
   settings, select each workspace and index it. Confirm each displays its own
   graph path and managed Compass and Rust Filesystem server names. Ask each
   conversation to use Compass and list files through Rust Filesystem; the
   second workspace must not inherit the first workspace's roots or graph.
3. Install the packaged skills into a workspace. Use a mini skill and a Compass
   skill from that workspace. Confirm pre-existing user-authored skills remain
   intact. `prometheus doctor` uses the packaged mini runtime and reports the
   installed configuration without requiring a Rust toolchain.
4. Select managed services, save the ports and model/provider configuration,
   and use setup/pull and start. Inspect status and logs for SurrealDB, memory,
   and liter-llm. Exercise stop and restart, then confirm stored data remains.
   External mode must connect to existing endpoints without managing containers.
5. Select remote Compass storage and index/query the workspace. Repeat with
   SQLite and JSON. With Automatic selected, stop the managed services and
   confirm the workspace uses its local SQLite graph. An explicit remote choice
   must report the unavailable connection rather than silently switch backends.
6. Run workspace diagnostics from settings. Inspect the individual MCP,
   filesystem, Compass, database, memory, and liter-llm results. Listening alone
   is not operational success. Save any actionable failure output for the fix.
7. Restart The Boss and a terminal. Confirm settings, workspace isolation,
   command availability, skills, and persistent service data survive restart.

Record the installer version and architecture with the operator's result. Any
reported failure requires a code fix, rebuilt installers, and refreshed release
and website data. Leave installed Windows acceptance pending until the operator
reports success.
