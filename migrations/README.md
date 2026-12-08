**THIS DIRECTORY IS NOT FOR RUNTIME USE**

**Migration files are append-only**
The chain was consolidated into a single initial migration and shipped with `v2.0.0-rc.1`, so it now runs against databases holding real user data. Never reinitialize, rewrite, or renumber a migration that has shipped, and never advise deleting `Data/cherrystudio.sqlite` — schema changes go in as new appended migrations.

Upstream migration 0042 has one historical exception for the Agent tool-result backfill. Its journal entry stayed fixed, and upstream backup restore recognizes its two SQL hashes. The Boss retains its already-shipped 0044 migration at that timestamp. See the [upstream compatibility decision](../.agents/notes/implemented/bug-fix/2026-11-08-agent-session-tool-output-storage.md#consequences).

- Using `better-sqlite3` as the `sqlite3` driver, and `drizzle` as the ORM and database migration tool
- Table schemas are defined in `src\main\data\db\schemas`
- `migrations/sqlite-drizzle` contains auto-generated migration data. Please **DO NOT** modify it.
- If table structure changes, we should run migrations.
- To generate migrations, use the command `pnpm db:migrations:generate`
