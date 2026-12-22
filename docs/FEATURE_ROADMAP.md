# Feature roadmap

## Milestones

1. **Academic Intelligence — in progress.** Adaptive Planner: deterministic scoring, availability, fixed commitments, review, persistence, protected edits and planned/recorded time. Test conflicts, regeneration and restart. Add exam dates, topic readiness and mock results with programme isolation. Add revision history, configurable intervals, due/overdue views and planner integration. Verify the exam preparation workflow end to end.
2. **Agent infrastructure — pending.** Extend the existing registry and delegation records with capability permissions, execution states, logs and failure recovery. Test permissions and retries before dispatch.
3. **Automation — pending.** Persist workflow runs, scheduling, deduplication, retry limits and restart recovery. Test interrupted and simultaneous execution.
4. **Importer and offline infrastructure — pending.** Preview and validate PDF, CSV, XLSX and DOCX data before atomic import; detect duplicates. Track local changes and conflicts with a provider neutral queue. Test malformed files and interrupted operations.
5. **Weekly Intelligence — pending.** Derive reports from recorded data, expose date ranges and history, label estimates and recommendations, and verify boundaries and empty periods.

External providers and cloud synchronization require separate approval. Each milestone requires unit, database, integration and regression coverage, TypeScript checks and a production build.
