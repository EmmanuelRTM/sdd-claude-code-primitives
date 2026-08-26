---
name: ears-spec-writing
description: Write testable software requirements using EARS notation (Easy Approach to Requirements Syntax) and Given/When/Then. Use whenever creating or editing requirements.md, acceptance criteria, or user stories.
---
# EARS spec writing

EARS (Mavin et al., IEEE RE'09, created at Rolls-Royce) constrains natural
language so requirements stay unambiguous and verifiable. Use SHALL for
every system obligation.

## The five patterns
| Pattern | Template | Example |
|---|---|---|
| Ubiquitous | The <system> SHALL <response> | The dashboard SHALL display video title, channel, and view count for each result |
| Event-driven | WHEN <trigger>, the <system> SHALL <response> | WHEN the user submits a search term, the system SHALL request matching public videos |
| State-driven | WHILE <state>, the <system> SHALL <response> | WHILE a request is in flight, the UI SHALL show a loading indicator |
| Optional feature | WHERE <feature>, the <system> SHALL <response> | WHERE dark mode is enabled, the UI SHALL use the dark palette |
| Unwanted behavior | IF <condition>, THEN the <system> SHALL <response> | IF the upstream API fails, THEN the system SHALL show a retry message without exposing error internals |

Combine when needed: "WHILE offline, WHEN the user searches, the system
SHALL ...". Use Given/When/Then for user-facing scenario tests (Gherkin).

## Document skeleton (requirements.md)
1. Introduction — problem, users, success criteria (measurable).
2. Requirements — for each: `## R<n>: <name>`, a user story
   (As a / I want / so that), then numbered EARS acceptance criteria
   `R<n>.<m>`.
3. Edge cases — empty states, limits, failures, abuse.
4. Out of scope — explicit deferrals.
5. Open questions — every assumption as [NEEDS CLARIFICATION: ...].

## Quality bar (ISO/IEC/IEEE 29148)
Each requirement must be: necessary, unambiguous, complete, singular
(one SHALL per criterion), feasible, verifiable, consistent, traceable.

## Forbidden ambiguity words
fast, user-friendly, robust, appropriate, adequate, seamless, intuitive,
handle, support, etc., as needed, and/or. Replace with observable numbers
and outcomes ("p95 under 800 ms", "shows message X").

## Self-check before returning
- Can a stranger write the failing test from each criterion alone?
- Did you specify what happens when things go wrong, not only when they go right?
- Zero design/stack decisions present?
