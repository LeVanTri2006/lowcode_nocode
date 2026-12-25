#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
[[ $(git branch --show-current) == codex/wf03-gemini-v2 ]]
git diff --cached --quiet || { echo 'Index already contains changes. Stop.'; exit 1; }
git add -- .gitignore backend/ai-v2.lab.env.example backend/prisma/schema.prisma \
  backend/prisma/migrations/20261226{000000_ai_tasks_v2,010000_topic_reviews}/migration.sql \
  backend/scripts/ai-lab/{browser,check,deadline,fixture,pilot}.cjs backend/scripts/ai-lab/{commit,run}.sh \
  backend/scripts/{build-ai-v2-workflows,test-ai-v2,test-ai-v2-routes,test-wf03}.cjs \
  backend/src/{index,routes/ai-v2,routes/analytics-v2,routes/workflow-runs,services/ai-v2}.ts \
  frontend/src/components/analytics/{AiNarrativeV2,Insights}.tsx \
  frontend/src/pages/{WF03/TopicReview,WF03/WF03Page,WF06/WF06Page}.tsx \
  docs/{PROJECT_HANDOFF,wf03-gemini-v2-acceptance,wf03-gemini-v2-implementation}.md \
  docs/ai-v2-graphs/WF{03,06,07,08,09,10}.svg \
  workflows/{'WF03 V2 - Gemini Labels','WF06 V2 - Gemini Trends','WF07 V2 - Gemini Opportunities','WF08 V2 - Gemini Risks','WF09 V2 - Gemini Plan','WF10 V2 - Gemini Report'}.json
git diff --cached --check
git diff --cached --stat
mapfile -d "" staged < <(git diff --cached --name-only -z)
if git grep --cached -IlE 'AIza[[:alnum:]_-]{30,}|BEGIN [A-Z ]*PRIVATE KE[Y]' -- "${staged[@]}"; then
  echo 'Review potential secret before committing'; exit 1
fi
git commit -m "Track WF03 review revisions, isolate Gemini stages and record host acceptance"
git log -1 --oneline
