// Additive exports for the isolated Gemini lab. Never imports or activates workflows.
const fs = require('node:fs');
const path = require('node:path');
const dir = path.resolve(__dirname, '../../workflows');
const credential = { httpHeaderAuth: { id: 'REMAP_AI_V2_BACKEND', name: 'AI V2 Backend Service' } };
function http(id, name, route, jsonBody, position, method = 'POST') {
  return { id, name, type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position, retryOnFail: false, credentials: credential,
    parameters: { method, url: 'http://wf01-backend:3000/api/ai-v2/internal/' + route, authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
      ...(method === 'POST' ? { sendBody: true, specifyBody: 'json', jsonBody } : {}), options: { timeout: 30000, redirect: { redirect: { followRedirects: false } } } } };
}
function build(stage) {
  const code = 'WF' + String(stage).padStart(2, '0');
  const wf = { name: code + ' V2 - Gemini ' + (stage === 3 ? 'Labels' : ['Trends', 'Opportunities', 'Risks', 'Plan', 'Report'][stage - 6]), active: false, nodes: [], connections: {}, settings: { executionOrder: 'v1' } };
  const add = node => (wf.nodes.push(node), node);
  const link = (a, b, branch = 0) => {
    const main = (wf.connections[a.name] ??= { main: [] }).main;
    while (main.length <= branch) main.push([]);
    main[branch].push({ node: b.name, type: 'main', index: 0 });
  };
  const trigger = add({ id: 'trigger', name: stage <= 6 ? 'Manual' : 'From Previous Workflow', type: stage <= 6 ? 'n8n-nodes-base.manualTrigger' : 'n8n-nodes-base.executeWorkflowTrigger', typeVersion: 1, position: [0, 0], parameters: stage <= 6 ? {} : { inputSource: 'passthrough' } });
  let previous = trigger;
  if (stage === 3) {
    const webhook = add({ id: 'webhook', webhookId: '065302a0-dc81-5a33-943d-e146a55c6c3a', name: 'Authenticated WF03 V2 Webhook', type: 'n8n-nodes-base.webhook', typeVersion: 2, position: [0, 200], parameters: { httpMethod: 'POST', path: 'wf03-v2-labels', authentication: 'headerAuth', responseMode: 'onReceived', options: {} }, credentials: { httpHeaderAuth: { id: 'REMAP_WF03_V2_WEBHOOK', name: 'WF03 V2 Webhook' } } });
    const list = add(http('list', 'Read Pending Content IDs', 'wf03/contents', undefined, [220, 0], 'GET'));
    link(trigger, list); link(webhook, list);
    const split = add({ id: 'split', name: 'Split Content IDs', type: 'n8n-nodes-base.splitOut', typeVersion: 1, position: [420, 0], parameters: { fieldToSplitOut: 'data', options: {} } });
    link(list, split); previous = split;
  }
  const prepare = add(http('prepare', 'Prepare ' + code + ' Gemini', stage === 3 ? 'wf03/prepare' : 'stages/' + stage + '/prepare', stage === 3 ? '={{ {id:$json.id} }}' : stage === 6 ? '{"days":7}' : '={{ {key:$json.key,stage:$json.stage} }}', [650, 0]));
  link(previous, prepare);
  const gate = add({ id: 'claim-gate', name: 'Owns Gemini Claim', type: 'n8n-nodes-base.if', typeVersion: 2.2, position: [870, 0], parameters: { conditions: { options: { caseSensitive: true, typeValidation: 'strict', version: 2 }, conditions: [{ id: 'claim', leftValue: '={{$json.shouldCall}}', rightValue: true, operator: { type: 'boolean', operation: 'true', singleValue: true } }], combinator: 'and' }, options: {} } });
  link(prepare, gate);
  const gemini = add({ id: 'gemini-' + code.toLowerCase(), name: code + ' Gemini', type: '@n8n/n8n-nodes-langchain.googleGemini', typeVersion: 1.2, position: [1090, -120], retryOnFail: false, onError: 'continueRegularOutput',
    credentials: { googlePalmApi: { id: 'REMAP_' + code + '_V2_GEMINI', name: code + ' V2 Gemini' } }, parameters: { modelId: { __rl: true, value: '={{$json.model}}', mode: 'id' }, messages: { values: [{ content: '={{$json.prompt}}' }] }, jsonOutput: true, builtInTools: {}, options: {} } });
  link(gate, gemini);
  const complete = add(http('complete', 'Validate and Save ' + code, 'complete', '={{ {taskKey:$("Prepare ' + code + ' Gemini").item.json.taskKey,leaseToken:$("Prepare ' + code + ' Gemini").item.json.leaseToken,response:$json} }}', [1310, -120]));
  link(gemini, complete);
  if (stage >= 6 && stage < 10) {
    const child = add({ id: 'child', name: 'Run WF' + String(stage + 1).padStart(2, '0') + ' Gemini', type: 'n8n-nodes-base.executeWorkflow', typeVersion: 1.2, position: [1550, 0], parameters: { workflowId: { __rl: true, mode: 'id', value: 'REMAP_WF' + String(stage + 1).padStart(2, '0') + '_V2_GEMINI' }, options: { waitForSubWorkflow: true } } });
    link(complete, child); link(gate, child, 1);
  }
  return wf;
}
if (require.main === module) for (const stage of [3, 6, 7, 8, 9, 10]) {
  const wf = build(stage); fs.writeFileSync(path.join(dir, wf.name + '.json'), JSON.stringify(wf, null, 2) + '\n');
}
module.exports = { build };
