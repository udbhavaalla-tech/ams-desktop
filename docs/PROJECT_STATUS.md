# Project status

## Baseline and current state

- Branch `codex/ams-development-20261222`, base `5ca5fed`. The worktree contains the prior calendar and IPC changes plus the planner increment. The original Copilot worktree and `master` were not modified.
- Electron owns SQL.js persistence, migrations and native APIs. React and TypeScript run in the isolated renderer; preload exposes named IPC operations. Vite builds the renderer.
- Existing modules cover academics, tasks and delegation, calendar, timetable, study sessions, reminders, habits, analytics, agent registry and backup/restore. Agent execution is local record keeping.
- Current milestone: 1, Academic Intelligence. Planner preview, reviewed persistence and conflict checks are implemented. Examination readiness, revision history and their integration remain pending.

## Foundation audit

- Reuse `src/shared/business.ts` for recurrence and metrics, `src/shared/studyPlanner.ts` for allocation, `electron/database.ts` for persistence, `useRows` for screen data and named preload methods for writes.
- Migration 9 adds the plan table and indexes without rewriting existing academic records. Writes replace only unlocked sessions within the reviewed window in one transaction. Manual adjustments are protected.
- Vitest covers pure calculations and disposable SQL.js databases; the Windows workflow runs lint, tests and renderer build. Baseline: 35 tests, lint and renderer build passed.
- Risks: existing SQL.js exports the full database on write; local availability must be configured; calendar entries without an end block the rest of the day. Planner does not yet consider revision due dates or exam readiness. Windows packaging and backup round trip remain unverified.
- Next objective: implement persistent topic revision records and scheduling, then exam readiness and planner integration. Keep milestone 1 open until all acceptance criteria pass.
