# Agent protocol

The current registry records agents, divisions, tools, projects, assignments and reviews locally. Registration does not grant external execution rights.

Milestone 2 will add explicit capability contracts and permissions for reads, internal changes, external operations and destructive operations. Execution must validate capabilities and require Director approval for sensitive side effects. Keep credentials out of inputs, outputs and logs.

Record initiating agent, task, capability, timestamp, lifecycle status, result and sanitized error for each attempt. Planned states: queued, assigned, running, completed, failed, cancelled and awaiting approval. Retain attempt history and bound retries. No external provider is connected yet.
