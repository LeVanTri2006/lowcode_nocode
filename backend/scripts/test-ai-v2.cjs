const assert = require('node:assert/strict');
const { prepareLabels, validateLabels, stagePrompt, validateNarrative, taskKey, recoverExpired, claimTask, finishTask } = require('../dist/services/ai-v2');
const { demoSnapshot } = require('../dist/services/insights');

async function main() {
  const input = prepareLabels({ id: 7, platform: 'youtube', title: 'Camera điện thoại', description: 'Đánh giá camera', contentId: 'video-7' }, 'lab-model');
  const valid = { topic: 'Camera điện thoại', category: 'Công nghệ', content_type: 'Đánh giá', sentiment: 'Trung tính', keywords: ['camera'], summary: 'Đánh giá camera điện thoại.', target_audience: 'Người quan tâm camera', key_message: 'Nội dung đánh giá camera' };
  assert.deepEqual(validateLabels(valid), valid);
  for (const bad of [{ ...valid, topic: '' }, { ...valid, keywords: [] }, { ...valid, views: 100 }, { ...valid, sentiment: 'unknown' }, { ...valid, summary: {} }, '```json\n{}\n```']) assert.throws(() => validateLabels(bad));
  assert.throws(() => prepareLabels({ id: 1, title: '', platform: 'youtube' }, 'lab-model'));
  assert(input.prompt.includes('dữ liệu'));
  assert.equal(input.confirmationSource, 'ai');
  assert.equal(prepareLabels({ id: 7, platform: 'youtube', title: 'a'.repeat(1000), description: 'x'.repeat(10000) }, 'lab-model').content.title.length, 500);
  const snapshot = demoSnapshot(7);
  const keys = new Set(), prompts = new Set();
  for (let stage = 6; stage <= 10; stage++) {
    const job = stagePrompt(snapshot, stage, 'lab-model');
    keys.add(taskKey(job)); prompts.add(job.prompt);
    const fact = job.facts[0];
    const response = { schemaVersion: 1, entries: [{ factId: fact.factId, findingId: fact.findingId, text: job.phrases[0] }] };
    assert.deepEqual(validateNarrative(response, job), response);
    for (const bad of [
      { ...response, url: 'https://invented.test' },
      { schemaVersion: 1, entries: [{ ...response.entries[0], factId: 'fake' }] },
      { schemaVersion: 1, entries: [{ ...response.entries[0], findingId: 'fake' }] },
      { schemaVersion: 1, entries: [{ ...response.entries[0], text: 'Tăng 99% https://invented.test' }] },
      { schemaVersion: 1, entries: [{ ...response.entries[0], text: 'Chắc chắn tăng doanh thu' }] },
      { schemaVersion: 1, entries: [response.entries[0], response.entries[0]] },
    ]) assert.throws(() => validateNarrative(bad, job));
    assert.notEqual(taskKey(job), taskKey({ ...job, model: 'other-model' }));
    assert.notEqual(taskKey(job), taskKey({ ...job, promptVersion: 'next' }));
    assert.notEqual(taskKey(job), taskKey({ ...job, evidenceKey: 'next-evidence' }));
    const reordered = value => Array.isArray(value) ? value.map(reordered) : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).reverse().map(([k, v]) => [k, reordered(v)])) : value;
    assert.equal(taskKey(job), taskKey(reordered(job)));
  }
  assert.equal(keys.size, 5); assert.equal(prompts.size, 5);
  assert.throws(() => stagePrompt({ ...snapshot, source: 'youtube' }, 6, 'lab-model'));
  // Atomic store double exercises simultaneous delivery, terminal replay and stale completions.
  const rows = new Map();
  const store = {
    createMany: async ({ data }) => { if (!rows.has(data[0].key)) rows.set(data[0].key, { ...data[0], result: null }); },
    updateMany: async ({ where, data }) => {
      let count = 0;
      for (const row of rows.values()) {
        if (where.key && row.key !== where.key) continue;
        if (where.state && row.state !== where.state) continue;
        if (where.leaseToken && row.leaseToken !== where.leaseToken) continue;
        if (where.leaseUntil?.lt && !(row.leaseUntil < where.leaseUntil.lt)) continue;
        if (where.leaseUntil?.gt && !(row.leaseUntil > where.leaseUntil.gt)) continue;
        Object.assign(row, data); count++;
      }
      return { count };
    },
    findUnique: async ({ where }) => structuredClone(rows.get(where.key) ?? null),
  };
  const job = stagePrompt(snapshot, 6, 'lab-model');
  const concurrent = await Promise.all(Array.from({ length: 10 }, () => claimTask(store, job, 1000, 100)));
  assert.equal(concurrent.filter(r => r.shouldCall).length, 1);
  const owner = concurrent.find(r => r.shouldCall);
  assert.equal((await finishTask(store, owner.taskKey, 'wrong', 'READY', {}, 1001)).count, 0);
  assert.equal((await finishTask(store, owner.taskKey, owner.leaseToken, '429', null, 1001)).count, 1);
  assert.equal((await claimTask(store, job, 1002, 100)).shouldCall, false);
  const next = { ...job, model: 'next-model' };
  const abandoned = await claimTask(store, next, 1000, 100);
  assert.equal((await recoverExpired(store, 1101)).count, 1);
  assert.equal((await finishTask(store, abandoned.taskKey, abandoned.leaseToken, 'READY', {}, 1102)).count, 0);
  assert.equal((await claimTask(store, next, 1102, 100)).state, 'INTERRUPTED');
  console.log('PASS AI V2 labels, five prompts, evidence IDs, fabricated output, concurrency, quota replay and crash recovery');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
