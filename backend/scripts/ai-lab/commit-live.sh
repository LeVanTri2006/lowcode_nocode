#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
[[ $(git branch --show-current) == codex/wf03-gemini-v2 ]]
git diff --cached --quiet || { echo 'Index is not empty'; exit 1; }
commit_scope(){
  local message=$1
  shift
  git add -- "$@"
  if git diff --cached --quiet; then return; fi
  git diff --cached --check
  git diff --cached --stat
  if git grep --cached -IlE 'AIza[[:alnum:]_-]{30,}|BEGIN [A-Z ]*PRIVATE KE[Y]' -- "$@"; then
    echo 'Review possible secret'; exit 1
  fi
  git commit -m "$message" -- "$@"
}
commit_scope "Checkpoint ten synthetic Gemini REST requests and validated WF10" \
  backend/scripts/ai-lab/{pilot,targeted,test-pilot,test-targeted}.cjs \
  backend/src/{routes,services}/ai-v2.ts docs/wf03-gemini-v2-acceptance.md
commit_scope "Prepare bounded n8n Gemini lab with six isolated requests and evidence checks" \
  backend/scripts/ai-lab/{browser,bridge,canvas,live,verify-live}.cjs \
  backend/scripts/ai-lab/{live,commit-live}.sh docs/wf03-gemini-v2-live-n8n-results.md
git log -2 --oneline
