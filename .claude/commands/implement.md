---
description: Phase 4 — execute tasks.md one task at a time, tests first
---
Use the **implementer** subagent, with the **qa-reviewer** subagent as the
evaluator after each task (one agent generates, another evaluates).

For each unchecked task in `tasks.md`, in order:
1. Write the failing test named by the task. Run it; confirm it fails.
2. Write the minimum code to pass. Run the full test suite.
3. Ask qa-reviewer to verify the diff against the requirement IDs cited.
4. On COMPLIANT: check the task off in tasks.md and commit test+code+doc
   updates together. On PARTIAL/NON_COMPLIANT: fix before moving on.
   On the third failed iteration for the same task: stop, report
   HUMAN_REVIEW with the open issue.
Never batch multiple tasks into one diff.
