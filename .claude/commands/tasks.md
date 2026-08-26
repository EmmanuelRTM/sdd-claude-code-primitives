---
description: Phase 3 — decompose approved spec + design into small, testable tasks
argument-hint: [feature-name]
---
Use the **task-planner** subagent for this entire command.

Gate check: requirements.md and design.md must exist and be approved;
otherwise return BLOCKED with what is missing.

Create `tasks.md`: dependency-ordered tasks, each (a) completable in one
sitting, (b) independently verifiable, (c) tagged with the requirement IDs it
satisfies, (d) starting with the test to write first. Mark independent tasks
[P] as parallelizable. Stop and request human approval before /implement.
