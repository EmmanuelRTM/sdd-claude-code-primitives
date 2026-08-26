---
description: Phase 2 — produce design.md from an approved requirements.md
argument-hint: [feature-name]
---
Use the **architect** subagent for this entire command.

Feature: $ARGUMENTS (default: the most recent spec under specs/).

Gate check first: if `requirements.md` is missing, or contains unresolved
`[NEEDS CLARIFICATION]` markers, return status BLOCKED and stop.

Then create `design.md` in the same folder: architecture overview, module
layout (each module single-responsibility, < 500 lines), data model, API
contracts (OpenAPI in ./contracts/ when HTTP is involved), error handling,
configuration & secrets (env vars only), and a test strategy that maps every
requirement ID to at least one planned test.

Stop and request human approval before /tasks.
