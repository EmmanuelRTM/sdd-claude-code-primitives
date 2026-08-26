#!/usr/bin/env bash
# PreToolUse hook (matcher: Edit|Write) - enforce "no feature code without a spec".
# Reads the hook JSON on stdin (docs: code.claude.com/docs/en/hooks#pretooluse-input),
# exits 2 to BLOCK the tool call; the stderr message is fed back to Claude.
set -euo pipefail
INPUT="$(cat)"
FILE_PATH="$(printf '%s' "$INPUT" | python3 -c 'import json,sys; d=json.load(sys.stdin); print(d.get("tool_input",{}).get("file_path",""))' 2>/dev/null || echo "")"
[ -z "$FILE_PATH" ] && exit 0

case "$FILE_PATH" in
  *.md|*/specs/*|specs/*|*/docs/*|docs/*|*/.claude/*|.claude/* ) exit 0 ;;  # specs/docs/config always editable
esac

case "$FILE_PATH" in
  */src/*|src/*|*/lib/*|lib/*|*/app/*|app/*|*/server/*|server/*|*/public/*|public/* )
    ROOT="${CLAUDE_PROJECT_DIR:-$(pwd)}"
    if [ ! -d "$ROOT/specs" ]; then
      echo "SDD gate: no specs/ directory found. Run /specify before writing source code (constitution P1)." >&2
      exit 2   # exit 2 = block this tool call; message above goes to Claude
    fi
    ;;
esac
exit 0
