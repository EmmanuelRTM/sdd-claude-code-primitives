# SDD Starter Kit — Claude Code primitives for Spec-Driven Development

A ready-to-copy scaffold that turns the SDD workflow (Specify → Plan →
Tasks → Implement) into enforced Claude Code primitives, structured after a
multi-agent orchestration architecture: one agent generates, another
evaluates, gates decide advancement, humans decide material impact.

## What's inside
| Path | Primitive | Purpose |
|---|---|---|
| CLAUDE.md | Steering | Workflow + engineering rules Claude loads every session |
| specs/constitution.md | Governance | Non-negotiable principles (P1–P7), each evidence-backed |
| .claude/commands/{specify,plan,tasks,implement}.md | Slash commands | The four SDD phases with human approval gates |
| .claude/agents/*.md | Subagents | spec-writer, architect, task-planner, implementer, qa-reviewer — each with identity, authority limits, I/O contracts, allowed statuses, fallback rules |
| .claude/skills/ears-spec-writing | Skill | EARS + Given/When/Then patterns, 29148 quality bar, ambiguity blacklist |
| .claude/skills/spec-review | Skill | Adversarial review checklists per artifact |
| .claude/hooks/ + settings.json | Hooks | PreToolUse: block source edits with no spec (P1). PostToolUse: run tests after edits (P4) |
| specs/001-youtube-dashboard/ | Worked example | TubeBoard: requirements (EARS) → design → tasks → OpenAPI contract → executable Gherkin |

## Try it
1. Copy this folder into a new repo and open it with Claude Code.
2. Run `/implement` to build TubeBoard from the approved example spec, or
   `/specify <your feature idea>` to start your own.
3. Watch the gates: the hook blocks feature code without specs; the
   qa-reviewer must return COMPLIANT before a task is checked off.

Requires: Node `^22.22.2 || ^24.15.0 || >=26.0.0` for the example stack (ESM;
`package.json` pins the range the installed dev stack actually supports —
jsdom 30 rejects Node 22.0.0–22.22.1 and all of 25); `YOUTUBE_API_KEY` in
`.env` (`cp .env.example .env`, never committed — see design.md R4).

## Design lineage & evidence
Workflow: GitHub Spec Kit (github.com/github/spec-kit) and AWS Kiro three-
file specs (kiro.dev/docs/specs). Requirements notation: EARS (Mavin et
al., IEEE RE'09) and ISO/IEC/IEEE 29148. Test-first: Nagappan et al. 2008
(40–90% defect reduction). Early-phase economics: Boehm & Basili, IEEE
Computer 2001. Specs improving LLM output: Mathews & Nagappan, ASE 2024;
Feng et al., FSE 2026. Agent patterns: Anthropic "Building effective
agents" and "Effective context engineering for AI agents".

## Format compliance (audited against official docs)
Verified against code.claude.com/docs — sub-agents, hooks, and skills pages:
- **Subagents** (`.claude/agents/*.md`): `name` (lowercase-hyphen) and
  `description` are the two required frontmatter fields; `tools` is a valid
  comma-separated allowlist; `model` defaults to `inherit` when omitted.
  spec-writer and qa-reviewer preload their skill via the documented
  `skills:` frontmatter field (full skill content injected at startup).
- **Skills** (`.claude/skills/<dir>/SKILL.md`): frontmatter restricted to
  the Agent Skills open-standard fields (`name`, `description`), so they
  are portable beyond Claude Code; the slash name comes from the directory.
- **Commands** (`.claude/commands/*.md`): per current docs, custom commands
  have been merged into skills — files in `.claude/commands/` keep working
  and create the same `/name` invocations; `$ARGUMENTS` and `argument-hint`
  are the documented substitution/hint mechanisms. To adopt the
  forward-looking format, these four files can be moved to
  `.claude/skills/<name>/SKILL.md` unchanged.
- **Hooks** (`.claude/settings.json`): `PreToolUse`/`PostToolUse` entries use
  the documented `matcher` + `hooks[{type: "command", command, timeout}]`
  schema, with `"$CLAUDE_PROJECT_DIR"` quoted per the docs' examples. Scripts
  read the hook JSON on stdin and use exit code 2 as documented: on
  PreToolUse it blocks the tool call; on PostToolUse the tool has already
  run, and exit 2 surfaces the stderr message to Claude as a warning.
