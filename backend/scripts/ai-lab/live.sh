#!/usr/bin/env bash
set +x
set -euo pipefail
umask 077
unset secret PILOT_API_KEY GEMINI_API_KEY GOOGLE_API_KEY NODE_DEBUG NODE_OPTIONS NODE_EXTRA_CA_CERTS NODE_TLS_REJECT_UNAUTHORIZED NODE_USE_ENV_PROXY FAULT FAIL_WF
mode=${1:---offline}
case "$mode" in --offline|--dry-run|--live-six|--dry-wf09|--live-wf09) ;; *) exit 2;; esac
cd "$(dirname "$0")/../../.."
[[ $(git branch --show-current) == codex/wf03-gemini-v2 ]]
lab=wf03live$(openssl rand -hex 6)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/import" "$tmp/app" "$tmp/socket"
export LAB_TOKEN=$(openssl rand -hex 24) LAB_HOOK=$(openssl rand -hex 24)
scripts=backend/scripts/ai-lab
npm --prefix backend run build
node "$scripts/fixture.cjs" prepare "$tmp/import"
node "$scripts/live.cjs" prepare "$tmp/import"
[[ $mode != --offline ]] || exit 0
prefix=''
marker=.pilot-n8n-dry
budget=6
confirmation=SIX
if [[ $mode == *-wf09 ]]; then
 node "$scripts/live.cjs" check-wf09
 prefix=wf09-
 marker=.pilot-n8n-dry-wf09
 budget=1
 confirmation=WF09
fi
docker version >/dev/null
fingerprint=$(find backend/src backend/prisma frontend/src workflows "$scripts" backend/package*.json frontend/package*.json -type f -print0 | sort -z | xargs -0 sha256sum | sha256sum | cut -d' ' -f1)
runmode=stub
if [[ $mode == --live-wf09 ]]; then
 [[ ! -e .pilot-live-n8n-wf09.jsonl && -f $marker && $(cat "$marker") == "$fingerprint" ]] || { echo 'Need matching WF09 dry run and unused WF09 ledger'; exit 1; }
 runmode=live
elif [[ $mode == --live-six ]]; then
 [[ ! -e .pilot-live-n8n.jsonl && -f .pilot-n8n-dry && $(cat .pilot-n8n-dry) == "$fingerprint" ]] || { echo 'Need matching successful dry run and unused ledger'; exit 1; }
 runmode=live
fi
out="$PWD/lab-results-$lab"
mkdir "$out"
echo "Evidence: $out"
dbpass=$(openssl rand -hex 24)
pass=$(openssl rand -hex 12)
cp -r backend/{src,prisma,package.json,package-lock.json,tsconfig.json} "$tmp/app/"
mkdir "$tmp/ui"
cp -r frontend/{src,public,index.html,package.json,package-lock.json,tsconfig*.json,vite.config.ts} "$tmp/ui/"
echo 'import/' > "$tmp/.dockerignore"
sed -i '/^const PORT/i app.use(express.static("/ui/dist")); app.get("/{*path}", (_req,res)=>res.sendFile("/ui/dist/index.html"));' "$tmp/app/src/index.ts"
cp backend/scripts/ai-lab/{bridge,browser,canvas}.cjs "$tmp/app/"
cat > "$tmp/Dockerfile" <<'DOCKER'
FROM mcr.microsoft.com/playwright:v1.55.0-noble
WORKDIR /app
COPY app .
RUN npm ci --ignore-scripts && npm install --no-save --ignore-scripts playwright@1.55.0 && npx --no-install prisma generate && npm run build
RUN ln -s /app /backend
WORKDIR /ui
COPY ui .
RUN npm ci --ignore-scripts && npm run build
WORKDIR /app
DOCKER
docker build -t "$lab" -f "$tmp/Dockerfile" "$tmp"
net="$lab-net"
docker network create --internal "$net" >/dev/null
cleanup(){
 chmod 700 "$out"
 if [[ -n ${gateway:-} ]]; then kill "$gateway" 2>/dev/null || true; fi
 for n in engine api fixture pg; do
  if docker inspect "$lab-$n" >/dev/null 2>&1; then
   docker logs "$lab-$n" > "$out/$n.container.log" 2>&1 || true
  fi
 done
 for n in engine api fixture pg; do docker rm -fv "$lab-$n" >/dev/null 2>&1 || true; done
 docker image rm "$lab" >/dev/null || true
 docker network rm "$net" >/dev/null || true
 docker volume rm "$lab-db" "$lab-n8n" >/dev/null || true
 rm -rf "$tmp"
}
trap cleanup EXIT
docker volume create "$lab-db"
docker volume create "$lab-n8n"
docker run -d --name "$lab-pg" --network "$net" --network-alias pg -v "$lab-db:/var/lib/postgresql/data" -e POSTGRES_PASSWORD="$dbpass" -e POSTGRES_DB=fixture postgres:17
sql(){ docker exec -i "$lab-pg" psql -XqAt -v ON_ERROR_STOP=1 -U postgres -d fixture "$@"; }
for i in {1..60}; do docker exec "$lab-pg" pg_isready -h 127.0.0.1 -U postgres && break; sleep 1; done
sql -c 'CREATE DATABASE engine'
for f in backend/prisma/migrations/*/migration.sql; do
 [[ $f == *init_base_tables* ]] && continue
 sql -1 < "$f"
done
sql <<'SQL'
INSERT INTO competitors(name,platform,channel_id,url) VALUES ('Synthetic','youtube','fixture','https://example.invalid');
INSERT INTO social_contents(competitor_id,platform,content_id,title,description,url,published_at)
SELECT 1,'youtube','synthetic','Thử camera điện thoại trong phòng','Ví dụ mô phỏng so sánh độ rõ của ảnh trong cùng ánh sáng.','https://example.invalid',now();
SQL
docker run -d --name "$lab-fixture" --network "$net" --network-alias fixture -v "$tmp/socket:/socket:ro" "$lab" node bridge.cjs
image=docker.n8n.io/n8nio/n8n:2.44.6
chmod 755 "$tmp/import"
chmod 644 "$tmp/import/"*
args=(--network "$net" -v "$lab-n8n:/home/node/.n8n" -e DB_TYPE=postgresdb -e DB_POSTGRESDB_HOST=pg -e DB_POSTGRESDB_DATABASE=engine -e DB_POSTGRESDB_USER=postgres -e DB_POSTGRESDB_PASSWORD="$dbpass" -e N8N_DIAGNOSTICS_ENABLED=false -e N8N_VERSION_NOTIFICATIONS_ENABLED=false)
cli(){ docker run --rm "${args[@]}" -v "$tmp/import:/lab:ro" "$image" "$@"; }
cli import:credentials --input=/lab/creds.json
cli import:workflow --input=/lab/flows.json
docker run -d --name "$lab-engine" "${args[@]}" "$image"
ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$lab-engine")
origin=http://wf01-backend:3000
localurl=http://localhost:3000
hash=$(node -e 'const c=require("crypto"),s=c.randomBytes(16);console.log(["scrypt",16384,8,1,s.toString("base64url"),c.scryptSync(process.argv[1],s,64).toString("base64url")].join("$"))' "$pass")
models=()
for wf in WF03 WF06 WF07 WF08 WF09 WF10; do models+=(-e "${wf}_V2_MODEL=gemini-3.5-flash-lite"); done
docker run -d --name "$lab-api" --network "$net" --network-alias wf01-backend "${models[@]}" -e DATABASE_URL="postgresql://postgres:$dbpass@pg/fixture" -e AUTH_ALLOWED_ORIGINS="$origin" -e AUTH_USERNAME=lab -e AUTH_PASSWORD_HASH="$hash" -e AUTH_ROLE=operator -e SESSION_SECRET="$(openssl rand -hex 32)" -e COLLECTION_SERVICE_TOKEN="$LAB_TOKEN" -e AI_V2_LAB_ENABLED=true -e WF03_V2_ENABLED=true -e ANALYTICS_V2_DEMO=true -e N8N_WF03_V2_WEBHOOK_URL="http://$ip:5678/webhook/wf03-v2-labels" -e N8N_WF03_V2_WEBHOOK_TOKEN="$LAB_HOOK" "$lab" node dist/index.js
# Publish through the running editor. Keep the owner password and cookies in memory.
docker exec -i "$lab-engine" node - <<'EDITOR' 2>&1 | tee "$out/publish.log"
const {randomUUID}=require('node:crypto');
const {setTimeout:delay}=require('node:timers/promises');
const base='http://127.0.0.1:5678';
const headers={'browser-id':randomUUID(),origin:base,'content-type':'application/json'};
async function request(path,body,extra={}){
  return fetch(base+path,{method:body===undefined?'GET':'POST',headers:extra,
    body:body===undefined?undefined:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)});
}
async function editor(path,body){
  const res=await request('/rest/'+path,body,headers);
  console.log(path,res.status);
  const json=await res.json().catch(()=>null);
  if(!res.ok || !json || json.code==='error'){
    const detail=path.startsWith('workflows/')?String(json?.message??'').slice(0,400):'';
    throw Error(path+' HTTP '+res.status+' '+detail);
  }
  const cookies=res.headers.getSetCookie().map(c=>c.split(';')[0]);
  if(cookies.length)headers.cookie=cookies.join('; ');
  return json.data??json;
}
async function main(){
  for(let i=0;i<90;i++){
    const res=await request('/healthz/readiness').catch(()=>null);
    if(res?.ok)break;
    if(i===89)throw Error('n8n readiness timeout');
    await delay(1000);
  }
  const email='owner@example.com',password='Lab9!'+randomUUID();
  const settings=await editor('settings');
  if(settings.userManagement?.showSetupOnFirstLoad!==false){
    await editor('owner/setup',{email,password,firstName:'Fixture',lastName:'Owner'});
  }
  delete headers.cookie;
  await editor('login',{emailOrLdapLoginId:email,password});
  if(!headers.cookie)throw Error('Missing editor session');
  require('fs').writeFileSync('/tmp/lab-session',JSON.stringify({cookie:headers.cookie,id:headers['browser-id']}),{mode:0o600});
  // WF06 is manual only. Publish its dependencies from leaf to root.
  for(const suffix of ['10','09','08','07','03']){
    const path='workflows/LabGeminiWF'+suffix;
    const draft=await editor(path);
    const {versionId}=draft;
    if(!versionId)throw Error('Missing draft version for '+path);
    if(suffix==='03' && !draft.nodes.some(n=>n.type==='n8n-nodes-base.webhook' &&
      !n.disabled && n.parameters.httpMethod==='POST' && n.parameters.path==='wf03-v2-labels' &&
      n.parameters.authentication==='headerAuth' && n.credentials?.httpHeaderAuth?.id==='LabCredhook'))
      throw Error('Unexpected WF03 webhook or credential');
    await editor(path+'/activate',{versionId});
    const saved=await editor(path);
    console.log(path,{versionId,activeVersionId:saved.activeVersionId});
    if(saved.activeVersionId!==versionId || saved.versionId!==versionId)throw Error('Version mismatch '+path);
  }
  // No editor cookie or workflow token. A registered Header Auth webhook rejects this probe.
  for(let i=0;i<30;i++){
    const probe=await request('/webhook/wf03-v2-labels',{},{'content-type':'application/json'});
    console.log('WF03 unauthenticated POST',probe.status);
    if([401,403].includes(probe.status))return;
    if(probe.status!==404)throw Error('Unexpected webhook probe status '+probe.status);
    await delay(1000);
  }
  throw Error('WF03 webhook still unregistered after 30 probes');
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
EDITOR
docker exec "$lab-engine" sh -c 'find /usr/local/lib/node_modules/n8n -ipath "*/Google/Gemini/*.js" -type f -exec grep -l responseJsonSchema {} + 2>/dev/null || true' > "$out/native-schema-hints.txt"
# Chromium shares the isolated engine loopback, matching the REST login origin.
docker exec "$lab-engine" cat /tmp/lab-session | docker run -i --rm --network "container:$lab-engine" --shm-size=1g -v "$out:/results" "$lab" node canvas.cjs 2>&1 | tee "$out/canvas.log"
for wf in WF03 WF06 WF07 WF08 WF09 WF10; do
 [[ -s "$out/$wf-canvas.png" ]] || exit 1
done
if [[ $runmode == live ]]; then
 read -rp "Confirm same project, available RPM/RPD >= $budget, sufficient TPM and spend, and dry canvas/UI reviewed. Type $confirmation: " answer
 [[ $answer == "$confirmation" ]] || exit 1
 read -rsp 'Gemini project key (hidden): ' secret
 echo
 printf '%s' "$secret" | LIVE_QUOTA=confirmed node "$scripts/live.cjs" "${prefix}live" "$tmp/socket/gemini.sock" "$out" &
 gateway=$!
 unset secret
else
 node "$scripts/live.cjs" "${prefix}stub" "$tmp/socket/gemini.sock" "$out" &
 gateway=$!
fi
for i in {1..50}; do [[ -S $tmp/socket/gemini.sock ]] && break; sleep .2; done
[[ -S $tmp/socket/gemini.sock ]]
docker stop "$lab-engine"
docker logs "$lab-engine" > "$out/engine.container.log" 2>&1
docker rm "$lab-engine"
events="$out/dry.jsonl"
if [[ $runmode == live ]]; then events="$out/live.jsonl"; fi
for run in first replay; do
 for wf in WF03 WF06; do
  cli execute --id="LabGemini$wf" > "$out/$run-$wf.log" 2>&1 || {
   node "$scripts/node-errors.cjs" "$out" "$run" "$events"
   exit 1
  }
 done
 docker exec "$lab-pg" psql -XqAt -U postgres -d engine -c 'select id,"workflowId",status from execution_entity order by id' > "$out/$run.ids"
 sql -c 'select json_build_object('\''key'\'',t.key,'\''state'\'',t.state,'\''result'\'',t.result,'\''linked'\'',a.id is not null and a.topic=t.result->> '\''topic'\'') from ai_tasks_v2 t left join ai_analyses a on a.id=t."analysisId" order by t.key' > "$out/$run.tasks"
 node "$scripts/node-errors.cjs" "$out" "$run" "$events"
 [[ $run != first ]] || cp "$events" "$out/first.events"
done
cmp "$out/first.events" "$events"
cmp "$out/first.tasks" "$out/replay.tasks"
verified=yes
node "$scripts/verify-live.cjs" "$out" "${prefix}$runmode" || verified=no
docker run --rm --network "$net" --shm-size=1g -v "$out:/results" -e ORIGIN="$origin" -e PASS="$pass" -e LIVE_UI=yes "$lab" node browser.cjs
[[ $verified == yes ]] || exit 1
if [[ $runmode == stub ]]; then echo "$fingerprint" > "$marker"; fi
echo "Finished $runmode. Inspect $out/summary.json, canvas, screenshots and PDF."
