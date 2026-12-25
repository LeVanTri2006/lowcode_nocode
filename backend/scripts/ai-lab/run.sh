#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../../.."
[[ $(git branch --show-current) == codex/wf03-gemini-v2 ]]
docker version >/dev/null
lab=wf03lab$(openssl rand -hex 6)
tmp=$(mktemp -d)
out="$PWD/lab-results-$lab"
mkdir -m 700 "$out" "$tmp/import" "$tmp/app"
echo "Lab logs: $out"
exec > >(tee -a "$out/run.log") 2>&1
export LAB_TOKEN=$(openssl rand -hex 24) LAB_HOOK=$(openssl rand -hex 24)
dbpass=$(openssl rand -hex 24)
pass=$(openssl rand -hex 12)
node backend/scripts/ai-lab/fixture.cjs prepare "$tmp/import"
cp -r backend/{src,prisma,package.json,package-lock.json,tsconfig.json} "$tmp/app/"
mkdir "$tmp/ui"
cp -r frontend/{src,public,index.html,package.json,package-lock.json,tsconfig*.json,vite.config.ts} "$tmp/ui/"
echo 'import/' > "$tmp/.dockerignore"
sed -i '/^const PORT/i app.use(express.static("/ui/dist")); app.get("/{*path}", (_req,res)=>res.sendFile("/ui/dist/index.html"));' "$tmp/app/src/index.ts"
cp backend/scripts/ai-lab/{check,fixture,browser,deadline}.cjs "$tmp/app/"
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
 for n in engine api fixture deadline pg; do
  if docker inspect "$lab-$n" >/dev/null 2>&1; then
   docker logs "$lab-$n" > "$out/$n.container.log" 2>&1 || true
  fi
 done
 for n in engine api fixture deadline pg; do docker rm -fv "$lab-$n" >/dev/null 2>&1 || true; done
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
SELECT 1,'youtube','fixture'||i,'Camera '||i,'Synthetic','https://example.invalid',now() FROM generate_series(1,5) i;
SQL
docker run -d --name "$lab-fixture" --network "$net" --network-alias fixture -e FAIL_WF -e FAULT "$lab" node fixture.cjs
if [[ ${FAULT:-} == timeout ]]; then
 [[ ${FAIL_WF:-} =~ ^WF(0[6-9]|10)$ ]] || exit 2
 docker run -d --name "$lab-deadline" --network "$net" --network-alias deadline "$lab" node deadline.cjs
fi
image=docker.n8n.io/n8nio/n8n:2.44.6
chmod 755 "$tmp/import"
chmod 644 "$tmp/import/"*
args=(--network "$net" -v "$lab-n8n:/home/node/.n8n" -e DB_TYPE=postgresdb -e DB_POSTGRESDB_HOST=pg -e DB_POSTGRESDB_DATABASE=engine -e DB_POSTGRESDB_USER=postgres -e DB_POSTGRESDB_PASSWORD="$dbpass" -e N8N_DIAGNOSTICS_ENABLED=false -e N8N_VERSION_NOTIFICATIONS_ENABLED=false)
cli(){ docker run --rm "${args[@]}" -v "$tmp/import:/lab:ro" "$image" "$@"; }
cli import:credentials --input=/lab/creds.json
cli import:workflow --input=/lab/flows.json
docker run -d --name "$lab-engine" "${args[@]}" "$image"
ip=$(docker inspect -f '{{range .NetworkSettings.Networks}}{{.IPAddress}}{{end}}' "$lab-engine")
port=${LAB_PORT:-18503}
origin=http://wf01-backend:3000
localurl=http://localhost:3000
hash=$(node -e 'const c=require("crypto"),s=c.randomBytes(16);console.log(["scrypt",16384,8,1,s.toString("base64url"),c.scryptSync(process.argv[1],s,64).toString("base64url")].join("$"))' "$pass")
models=()
for wf in WF03 WF06 WF07 WF08 WF09 WF10; do models+=(-e "${wf}_V2_MODEL=models/gemini-$wf"); done
docker run -d --name "$lab-api" --network "$net" --network-alias wf01-backend -p "127.0.0.1:$port:3000" "${models[@]}" -e DATABASE_URL="postgresql://postgres:$dbpass@pg/fixture" -e AUTH_ALLOWED_ORIGINS="$origin" -e AUTH_USERNAME=lab -e AUTH_PASSWORD_HASH="$hash" -e AUTH_ROLE=operator -e SESSION_SECRET="$(openssl rand -hex 32)" -e COLLECTION_SERVICE_TOKEN="$LAB_TOKEN" -e AI_V2_LAB_ENABLED=true -e WF03_V2_ENABLED=true -e ANALYTICS_V2_DEMO=true -e N8N_WF03_V2_WEBHOOK_URL="http://$ip:5678/webhook/wf03-v2-labels" -e N8N_WF03_V2_WEBHOOK_TOKEN="$LAB_HOOK" "$lab" node dist/index.js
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
docker exec "$lab-api" curl -fsS -c /tmp/cookie -H "Origin: $origin" -H 'Content-Type: application/json' -d "{\"username\":\"lab\",\"password\":\"$pass\"}" "$localurl/api/auth/login"
dispatch(){ docker exec "$lab-api" curl --fail-with-body -sS -b /tmp/cookie -H "Origin: $origin" -X POST "$localurl/api/workflows/wf03/run"; }
wait_ready(){ for i in {1..90}; do [[ $(sql -c "select count(*) from ai_tasks_v2 where workflow='WF03' and state='READY'") == "$1" ]] && return; sleep 1; done; return 1; }
if [[ ${FAULT:-} != timeout ]]; then
dispatch
wait_ready 5
sql -c "update social_contents set title='Camera mới' where id=3"
sleep 31
dispatch
wait_ready 6
sleep 31
dispatch | grep no_work
sleep 2
fi
docker stop "$lab-engine"
docker logs "$lab-engine" > "$out/engine.container.log" 2>&1
docker rm "$lab-engine"
for run in first replay; do
 cli execute --id=LabGeminiWF06 > "$out/$run.log" 2>&1
 docker logs "$lab-fixture" > "$out/$run.jsonl"
 sql -c "select workflow,state,\"promptVersion\",result from ai_tasks_v2 order by workflow" > "$out/$run.tasks"
 docker exec "$lab-pg" psql -U postgres -d engine -c 'select id,"workflowId",status from execution_entity order by id' > "$out/$run.ids"
done
if [[ ${FAULT:-} == timeout ]]; then
 docker logs "$lab-deadline" > "$out/deadline.log"
 [[ $(grep -c LAB_DEADLINE "$out/deadline.log") == 1 ]]
 grep -Eq "^${FAIL_WF}\|(FAILED|TIMEOUT)\|" "$out/first.tasks"
 [[ $(grep -c '|READY|' "$out/first.tasks") == 4 ]]
 [[ $(grep -c success "$out/replay.ids") == 10 ]]
 cmp "$out/first.tasks" "$out/replay.tasks"
 cmp "$out/first.jsonl" "$out/replay.jsonl"
 node -e 'require("assert/strict").deepEqual(require("fs").readFileSync(process.argv[1],"utf8").trim().split("\n").map(l=>JSON.parse(l).wf),["WF06","WF07","WF08","WF09","WF10"])' "$out/first.jsonl"
 echo "Timeout proxy fallback and replay verified"
 exit 0
fi
cmp "$out/first.jsonl" "$out/replay.jsonl"
node - "$out/first.jsonl" <<'NODE'
const calls=require('fs').readFileSync(process.argv[2],'utf8').trim().split('\n').map(x=>JSON.parse(x).wf);
require('assert/strict').deepEqual(calls,['WF03','WF03','WF03','WF03','WF03','WF03','WF06','WF07','WF08','WF09','WF10']);
NODE
cat "$out/first.ids" "$out/first.tasks"

docker exec "$lab-api" node check.cjs
docker run --rm --network "$net" --shm-size=1g -v "$out:/results" -e ORIGIN="$origin" -e PASS="$pass" -e FAIL_WF "$lab" node browser.cjs
