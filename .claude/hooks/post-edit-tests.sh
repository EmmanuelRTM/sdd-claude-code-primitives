#!/usr/bin/env bash
# PostToolUse hook (matcher: Edit|Write) - run the test suite after source edits.
# The tool has already run, so exit 2 here does NOT block; per the hooks reference
# it surfaces stderr to Claude as a warning it must address (constitution P4).
set -uo pipefail
INPUT="$(cat)"
FILE_PATH="$(printf '%s' "$INPUT" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("tool_input",{}).get("file_path",""))' 2>/dev/null || echo "")"
case "$FILE_PATH" in
  ""|*.md|*/specs/*|specs/*|*/.claude/*|.claude/* ) exit 0 ;;
esac
ROOT="${CLAUDE_PROJECT_DIR:-$(pwd)}"
cd "$ROOT" || exit 0
if [ -f package.json ] && grep -q '"test"' package.json && ! grep -q 'no test specified' package.json; then
  npm test --silent 2>&1 | tail -n 20 >&2 || { echo "SDD gate: tests failed after editing $FILE_PATH - fix before the next task." >&2; exit 2; }
elif [ -f pytest.ini ] || [ -d tests ] && ls tests/*.py >/dev/null 2>&1; then
  python3 -m pytest -q 2>&1 | tail -n 20 >&2 || { echo "SDD gate: tests failed after editing $FILE_PATH - fix before the next task." >&2; exit 2; }
fi
exit 0
