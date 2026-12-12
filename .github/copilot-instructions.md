# AMS repository instructions

## Project
AMS is a local-first Windows desktop application for academic planning and study tracking.

## Verified stack
- Electron 32 and Electron Builder
- React 18 with React Router 6
- TypeScript 5.6 and Vite 5
- SQL.js-backed SQLite file storage
- Zustand dependency exists but is not the current primary state mechanism
- Recharts and date-fns

## Architecture
- `electron/main.ts`: app lifecycle, native notifications, backup/restore, and IPC handlers
- `electron/preload.ts`: context-isolated `window.ams` bridge
- `electron/database.ts`: SQLite repository, migrations, validation, and persistence
- `src/App.tsx`: shell, navigation, readiness, and routes
- `src/pages/`: feature screens
- `src/components/`: shared CRUD and UI components
- `src/hooks/`: renderer data hooks
- `src/shared/`: pure business calculations and schema/migration definitions
- `tests/`: Vitest unit/database tests

## Database rules
- Renderer code must not access Node.js or the filesystem directly.
- All database operations must use the `window.ams.db` IPC bridge.
- Preserve existing records and provide transaction-safe migrations.
- Never reset or delete the application database for debugging.
- Never apply migration or seed scripts to personal data without a verified backup.
- Use schema migrations for durable database changes.
- Preserve foreign-key relationships and safe delete behavior.
- The predefined academic profile is only seeded when no programme exists.

## Component conventions
- Preserve the dark-first professional UI and existing navigation.
- Keep page modules focused and reuse `Crud`, `useRows`, and UI components.
- Store field names exactly as their entity-column names.
- Use loading, empty, error, and confirmation states.
- Prevent duplicate form submissions.

## Quality rules
- Fix confirmed defects incrementally.
- Do not add paid services or cloud dependencies.
- Do not hardcode analytics or fake academic progress.
- Keep notification delivery duplicate-safe.
- Avoid major dependency upgrades unless compatibility and security benefit are separately verified.
- Do not add or change credentials, publish configuration, or CI release automation.

## Verified commands
- Install: `npm.cmd install`
- Typecheck/lint: `npm.cmd run lint`
- Tests: `npm.cmd test`
- Desktop development: `npm.cmd run dev`
- Renderer production build: `npm.cmd run build:renderer`
- Windows packages: `npm.cmd run build`
- Electron UI CDP check: `npm.cmd run test:electron-ui` while Electron is running with CDP enabled

## Regression requirements
Before changes are accepted, run lint, tests, and the renderer build. For database or desktop lifecycle changes, also launch Electron, verify IPC readiness, exercise persistence, and restart.
