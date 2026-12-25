// No sockets, production configuration or live providers. PGlite is an optional local lab dependency.
const assert = require('node:assert/strict'), fs = require('node:fs'), path = require('node:path');
const { PGlite } = require(process.env.PGLITE_MODULE || '@electric-sql/pglite');
const { aiV2Routes } = require('../dist/routes/ai-v2');
const { serviceOnly } = require('../dist/routes/insights');
const { build } = require('./build-ai-v2-workflows.cjs');
const { validateNarrative } = require('../dist/services/ai-v2');
let checks = 0;
const eq = (a, b) => { assert.deepEqual(a, b); checks++; };
async function main() {
  const sql = new PGlite();
  try {
    await sql.exec(fs.readFileSync(path.resolve(__dirname, '../prisma/migrations/20261226000000_ai_tasks_v2/migration.sql'), 'utf8'));
    const snapshots = new Map(), analyses = new Map();
    const contents = new Map([[1, { id: 1, platform: 'youtube', title: 'Camera điện thoại', description: 'Đánh giá camera' }], [2, { id: 2, platform: 'youtube', title: 'Pin và sạc', description: 'Thử pin' }]]);
    function filters(where, values) {
      return Object.entries(where).map(([name, value]) => {
        const op = value && typeof value === 'object' && !(value instanceof Date) ? (value.lt ? '<' : '>') : '=';
        values.push(value?.lt ?? value?.gt ?? value);
        return '"' + name + '" ' + op + ' $' + values.length;
      }).join(' AND ');
    }
    const aiTaskV2 = {
      async createMany({ data }) {
        const d = data[0];
        return sql.query('INSERT INTO ai_tasks_v2 (key, workflow, model, "promptVersion", "evidenceKey", input, state, "updatedAt") VALUES ($1,$2,$3,$4,$5,$6,$7,CURRENT_TIMESTAMP) ON CONFLICT DO NOTHING', [d.key, d.workflow, d.model, d.promptVersion, d.evidenceKey, JSON.stringify(d.input), d.state]);
      },
      async updateMany({ where, data }) {
        const values = [], sets = Object.entries(data).map(([k, v]) => { values.push(k === 'result' && v !== null ? JSON.stringify(v) : v); return '"' + k + '"=$' + values.length; });
        const result = await sql.query('UPDATE ai_tasks_v2 SET ' + sets.join(',') + ' WHERE ' + filters(where, values) + ' RETURNING key', values);
        return { count: result.rows.length };
      },
      async findUnique({ where }) { return (await sql.query('SELECT * FROM ai_tasks_v2 WHERE key=$1', [where.key])).rows[0] ?? null; },
      async findMany({ where }) { return (await sql.query('SELECT key FROM ai_tasks_v2 WHERE key=ANY($1::text[])', [where.key.in])).rows; },
      async update({ where, data }) { await this.updateMany({ where, data }); return this.findUnique({ where }); },
    };
    const db = {
      aiTaskV2,
      $queryRaw: async () => [],
      topicReview: {
        rows: [],
        async findFirst({where}) { return this.rows.findLast(r=>r.analysisId===where.analysisId) ?? null; },
        async create({data}) { const row={...data,id:this.rows.length+1}; this.rows.push(row);return row; }
      },
      socialContent: {
        findFirst: async () => [...contents.values()].sort((a, b) => b.id - a.id)[0] ?? null,
        findMany: async ({ where, take }) => [...contents.values()].filter(c => (!where.id || c.id > where.id.gt && c.id <= where.id.lte)).sort((a, b) => a.id - b.id).slice(0, take),
        findUnique: async ({ where }) => contents.has(where.id) ? { ...contents.get(where.id), aiAnalysis: analyses.get(where.id) ?? null } : null,
      },
      aiAnalysis: { upsert: async ({ where, create }) => { if (!analyses.has(where.contentId)) analyses.set(where.contentId, { ...create, id: 100 + where.contentId }); return analyses.get(where.contentId); } },
      insightSnapshot: {
        createMany: async ({ data }) => {
          // PostgreSQL JSONB may reorder keys. Round-trip through PostgreSQL-WASM.
          for (const row of data) if (!snapshots.has(row.key)) {
            const payload = (await sql.query('SELECT $1::jsonb AS payload', [JSON.stringify(row.payload)])).rows[0].payload;
            snapshots.set(row.key, { ...row, payload, stage: 6, state: 'TEMPLATE' });
          }
        },
        findUnique: async ({ where }) => snapshots.get(where.key) ?? null,
        updateMany: async ({ where, data }) => { const row = snapshots.get(where.key); if (row?.stage !== where.stage) return { count: 0 }; Object.assign(row, data); return { count: 1 }; },
      },
    };
    // Route persistence is a double. Transaction rollback and Prisma interoperability still require the n8n/PostgreSQL lab.
    db.$transaction = async fn => fn(db);
    process.env.COLLECTION_SERVICE_TOKEN = require('node:crypto').randomUUID();
    process.env.AI_V2_LAB_ENABLED = 'true'; process.env.ANALYTICS_V2_DEMO = 'true';
    for (const n of [3, 6, 7, 8, 9, 10]) process.env['WF' + String(n).padStart(2, '0') + '_V2_MODEL'] = 'lab-model';
    const router = aiV2Routes(db);
    async function invoke(route, body = {}, params = {}, query = {}) {
      const layer = router.stack.find(l => l.route?.path === route);
      const res = { statusCode: 200, body: null, status(n) { this.statusCode = n; return this; }, json(v) { this.body = v; return this; }, sendStatus(n) { this.statusCode = n; return this; } };
      await layer.route.stack[0].handle({ body, params, query }, res, e => { throw e; });
      return res;
    }
    const unauthorized = { statusCode: 0, status(n) { this.statusCode = n; return this; }, json() {} };
    serviceOnly({ get: () => '' }, unauthorized, () => { throw Error('Unauthenticated'); }); eq(unauthorized.statusCode, 401);
    const gate = router.stack.filter(l => !l.route)[1].handle;
    delete process.env.AI_V2_LAB_ENABLED;
    const locked = { sendStatus(n) { this.statusCode = n; } };
    gate({}, locked, () => { throw Error('Lab lock bypassed'); }); eq(locked.statusCode, 403);
    process.env.AI_V2_LAB_ENABLED = 'true';
    const labels = { topic: 'Camera điện thoại', category: 'Công nghệ', content_type: 'Đánh giá', sentiment: 'Trung tính', keywords: ['camera'], summary: 'Đánh giá camera', target_audience: 'Người quan tâm camera', key_message: 'Đánh giá camera' };
    eq((await invoke('/internal/wf03/contents')).body.data, [{ id: 1 }, { id: 2 }]);
    let prepared = (await invoke('/internal/wf03/prepare', { id: 1 })).body;
    eq(prepared.shouldCall, true);
    eq((await invoke('/internal/wf03/prepare', { id: 1 })).statusCode, 409);
    let done = await invoke('/internal/complete', { ...prepared, response: { content: { parts: [{ text: JSON.stringify(labels) }] } } });
    eq(done.body.state, 'READY'); eq(analyses.size, 1);
    eq((await invoke('/internal/wf03/prepare', { id: 1 })).body.state, 'EXISTING');
    eq(analyses.get(1).topic, labels.topic);
    const original = structuredClone(analyses.get(1));
    eq((await invoke('/internal/complete', { ...prepared, response: { ...labels, topic: 'Changed' } })).statusCode, 409);
    eq(analyses.get(1), original);
    prepared = (await invoke('/internal/wf03/prepare', { id: 2 })).body;
    done = await invoke('/internal/complete', { ...prepared, response: { error: { statusCode: 429 } } });
    eq(done.body.state, '429'); eq(analyses.size, 1);
    eq((await invoke('/internal/wf03/prepare', { id: 2 })).body.shouldCall, false);
    // Every stage independently gets a successful case, invalid schema, upstream error,
    // timeout, connection failure and abandoned lease. Models isolate each revision.
    for (const outcome of ['READY', 'INVALID', '429', '503', 'TIMEOUT', 'FAILED', 'INTERRUPTED']) {
      for (const n of [6, 7, 8, 9, 10]) process.env['WF' + String(n).padStart(2, '0') + '_V2_MODEL'] = 'lab-' + outcome;
      let body = { days: 7 };
      for (let stage = 6; stage <= 10; stage++) {
        const responses = await Promise.all(Array.from({ length: 3 }, () => invoke('/internal/stages/:stage/prepare', body, { stage: String(stage) })));
        const owners = responses.filter(r => r.body?.shouldCall);
        eq(owners.length, 1);
        prepared = owners[0].body;
        eq(responses.filter(r => r.statusCode === 409).length, 2);
        const row = await aiTaskV2.findUnique({ where: { key: prepared.taskKey } });
        let response;
        if (outcome === 'READY') {
          const f = row.input.facts[0];
          response = { schemaVersion: 1, entries: [{ factId: f.factId, findingId: f.findingId, text: row.input.phrases[0] }] };
          validateNarrative(response, row.input);
        } else if (outcome === 'INVALID') response = { schemaVersion: 1, entries: [{ factId: 'fake', findingId: 'fake', text: '99% https://fake.test' }] };
        else if (outcome === '429' || outcome === '503') response = { error: { statusCode: Number(outcome) } };
        else response = { error: { message: outcome === 'TIMEOUT' ? 'request timeout' : 'connection reset' } };
        if (outcome === 'INTERRUPTED') {
          await sql.query('UPDATE ai_tasks_v2 SET "leaseUntil"=$1 WHERE key=$2', [new Date(Date.now() - 1000), prepared.taskKey]);
          await invoke('/internal/recover');
          eq((await invoke('/internal/complete', { ...prepared, response: {} })).statusCode, 409);
        } else {
          done = await invoke('/internal/complete', { ...prepared, response });
          eq(done.body.state, outcome);
        }
        const replay = await invoke('/internal/stages/:stage/prepare', body, { stage: String(stage) });
        eq(replay.body.shouldCall, false); eq(replay.body.state, outcome);
        body = { key: prepared.key, stage };
      }
    }
    eq((await invoke('/internal/stages/:stage/prepare', { key: 'fake', stage: 8 }, { stage: '9' })).statusCode, 409);
    eq((await sql.query('SELECT COUNT(*)::integer AS n FROM ai_tasks_v2')).rows[0].n, 37);
    const beforeRead = (await sql.query('SELECT COUNT(*)::integer AS n FROM ai_tasks_v2')).rows[0].n;
    const read = await invoke('/narratives');
    eq(read.body.data.stages.map(s => s.state), Array(5).fill('INTERRUPTED'));
    eq((await sql.query('SELECT COUNT(*)::integer AS n FROM ai_tasks_v2')).rows[0].n, beforeRead);
    delete process.env.ANALYTICS_V2_DEMO;
    eq((await invoke('/internal/stages/:stage/prepare', {}, { stage: '6' })).statusCode, 403);
    process.env.ANALYTICS_V2_DEMO = 'true';
    for (const [id, response, state] of [
      [3, { ...labels, topic: '' }, 'INVALID'],
      [4, { ...labels, extra: true }, 'INVALID'],
      [5, { error: { statusCode: 503 } }, '503'],
    ]) {
      contents.set(id, { id, platform: 'youtube', title: 'Nội dung ' + id, description: '' });
      prepared = (await invoke('/internal/wf03/prepare', { id })).body;
      done = await invoke('/internal/complete', { ...prepared, response });
      eq(done.body.state, state); eq(analyses.has(id), false);
      eq((await invoke('/internal/wf03/prepare', { id })).body.shouldCall, false);
    }
    // Changing the source after a claim makes its old result ineligible for saving.
    contents.set(6, { id: 6, platform: 'youtube', title: 'Tiêu đề gốc', description: '' });
    prepared = (await invoke('/internal/wf03/prepare', { id: 6 })).body;
    contents.get(6).title = 'Tiêu đề mới';
    done = await invoke('/internal/complete', { ...prepared, response: labels });
    eq(done.body.state, 'SUPERSEDED'); eq(analyses.has(6), false);
    eq((await invoke('/internal/wf03/contents')).body.data, [{ id: 6 }]);
    // No matching evidence skips the model independently at every stage.
    let empty = { days: 14, channel: 9999 };
    for (let stage = 6; stage <= 10; stage++) {
      const result = await invoke('/internal/stages/:stage/prepare', empty, { stage: String(stage) });
      eq(result.body.shouldCall, false); eq(result.body.state, 'READY');
      empty = { key: result.body.key, stage };
    }
    eq([...snapshots.values()].filter(s => s.payload.facts.length).every(s => s.payload.facts[0].growth === 80 && s.payload.facts[1].growth === -40), true);
    process.env.AUTH_ALLOWED_ORIGINS='http://localhost:5173';
    async function approve(id,body) {
      const res={statusCode:200,status(n){this.statusCode=n;return this},json(v){this.body=v},sendStatus(n){this.statusCode=n}};
      await router.stack.find(l=>l.route?.path==='/review/:id' && l.route.methods.post).route.stack[0].handle(
        {params:{id},body,get:()=>process.env.AUTH_ALLOWED_ORIGINS,session:{authUser:{username:'operator'}}},res);
      return res;
    }
    contents.clear(); analyses.clear();
    const run = async id => (await invoke('/internal/wf03/prepare',{id})).body;
    const pending = async () => (await invoke('/internal/wf03/contents')).body.data;
    for(let id=11;id<=15;id++){
      contents.set(id,{id,platform:'youtube',title:'Video '+id,description:''});
      const claim=await run(id);
      eq((await invoke('/internal/complete',{...claim,response:labels})).body.state,'READY');
      if(id===13) eq((await approve(id,{topic:'Nhãn đã sửa',key:claim.taskKey,previousId:null})).statusCode,200);
    }
    const baseline=structuredClone(analyses);
    eq(await pending(),[]);
    contents.get(13).title+=' v2';
    eq(await pending(),[{id:13}]);
    const late=await run(13);
    contents.get(13).description='v3';
    const latest=await run(13);
    eq((await invoke('/internal/complete',{...latest,response:{...labels,topic:'Mới'}})).body.state,'READY');
    eq((await invoke('/internal/complete',{...late,response:labels})).body.state,'SUPERSEDED');
    eq(await pending(),[]);
    eq((await run(13)).shouldCall,false);
    eq(analyses,baseline);
    eq(db.topicReview.rows[0].topic,'Nhãn đã sửa');
    eq((await approve(13,{topic:'Cũ',key:late.taskKey,previousId:1})).statusCode,409);
    eq((await approve(13,{topic:'Đã duyệt lại',key:latest.taskKey,previousId:1})).statusCode,200);
    eq(db.topicReview.rows.length,2);
    const prompts = new Set();
    for (const n of [3, 6, 7, 8, 9, 10]) {
      const wf = build(n);
      eq(wf.active, false);
      const model = wf.nodes.filter(node => node.type.endsWith('.googleGemini'));
      eq(model.length, 1); eq(model[0].retryOnFail, false);
      eq(model[0].onError, 'continueRegularOutput');
      const raw = fs.readFileSync(path.resolve(__dirname, '../../workflows', wf.name + '.json'), 'utf8');
      eq(JSON.parse(raw), wf);
      prompts.add(wf.nodes.find(node => node.id === 'prepare').parameters.url);
      for (const node of wf.nodes.filter(node => node.type.endsWith('.httpRequest'))) {
        eq(node.retryOnFail, false); eq(node.parameters.options.redirect.redirect.followRedirects, false);
      }
      if (n === 3) eq(wf.nodes.some(node => node.type.endsWith('.executeWorkflow')), false);
    }
    eq(prompts.size, 6);
    console.log('PASS', checks, 'checks, disposable PostgreSQL-WASM task table, mocked route handlers, five Gemini stages, replay and fallback');
  } finally { await sql.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
