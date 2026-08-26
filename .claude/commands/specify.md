---
description: Phase 1 — turn a feature idea into an EARS requirements.md (no tech decisions)
argument-hint: <feature description>
---
Use the **spec-writer** subagent for this entire command.

Feature request: $ARGUMENTS

1. Determine the next feature number by listing `specs/` (e.g. 002 after 001).
2. Create `specs/<NNN-kebab-name>/requirements.md` using the
   ears-spec-writing skill: intro, user stories, EARS acceptance criteria,
   edge cases, out-of-scope list. WHAT and WHY only — no stack, no design.
3. Mark anything you had to assume with `[NEEDS CLARIFICATION: question]`.
4. Stop and show the file. Ask the human to approve or edit.
   Do NOT proceed to /plan until requirements.md is approved.
