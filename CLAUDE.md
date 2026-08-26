# Project steering — Spec-Driven Development (SDD)

This repository practices **spec-anchored SDD**: the spec in `/specs` is the
source of truth. Code that contradicts its spec is a bug in one of the two.

## Non-negotiable workflow
1. `/specify` → write or update `specs/<NNN-feature>/requirements.md` (EARS).
2. `/plan` → write `design.md`. Wait for human approval.
3. `/tasks` → write `tasks.md` (small, testable, traceable tasks).
4. `/implement` → one task at a time, tests first, smallest diff that passes.

Never write feature code for a feature that has no approved spec.
When behavior must change, change the spec first, then the code.

## Engineering rules (constitution: specs/constitution.md)
- SOLID; single responsibility per module; files under 500 lines — split and import.
- Test-first: write the failing test before the implementation.
- Never hardcode secrets. Configuration comes from environment variables.
- Keep docs and specs updated in the same commit as the code they describe.
- Every task cites the requirement IDs it satisfies (traceability: req → test → code).

## Agents available (see .claude/agents/)
spec-writer · architect · task-planner · implementer · qa-reviewer
Each agent has explicit authority limits, an input/output contract,
allowed statuses (COMPLIANT / PARTIAL / BLOCKED / HUMAN_REVIEW ...), and
fallback rules. Orchestration model: one agent generates, another
evaluates, gates decide advancement, humans decide material impact.
(Optionally drop your own orchestration reference doc under docs/.)
