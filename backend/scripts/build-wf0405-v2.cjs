// Local export builder. No n8n connection and no embedded credential values.
const fs = require('node:fs');
const path = require('node:path');
const directory = path.resolve(__dirname, '../../workflows');
for (const code of ['WF04', 'WF05']) {
  const monitoring = code === 'WF05';
  const request = {
    id: 'backend-analysis', name: monitoring ? 'Evaluate and Save Alerts' : 'Read Observed Performance',
    type: 'n8n-nodes-base.httpRequest', typeVersion: 4.2, position: [500, 0],
    credentials: { httpHeaderAuth: { id: 'wf01-v2-backend-internal', name: 'WF01 V2 Backend Internal' } },
    retryOnFail: false,
    parameters: {
      method: monitoring ? 'POST' : 'GET',
      url: `={{$json.backendBase + '/api/analytics-v2/${monitoring ? 'monitoring/run' : 'internal/performance'}'}}`,
      authentication: 'genericCredentialType', genericAuthType: 'httpHeaderAuth',
      ...(monitoring ? { sendBody: true, specifyBody: 'json', jsonBody: '={{ {thresholds:$json.thresholds} }}' } : {}),
      options: { timeout: 30000, redirect: { redirect: { followRedirects: false } } },
    },
  };
  const nodes = [
    { id: 'manual', name: 'Manual', type: 'n8n-nodes-base.manualTrigger', typeVersion: 1, position: [0, 0], parameters: {} },
    { id: 'input', name: 'From Another Workflow', type: 'n8n-nodes-base.executeWorkflowTrigger', typeVersion: 1, position: [0, 200], parameters: { inputSource: 'passthrough' } },
    { id: 'config', name: 'Configuration', type: 'n8n-nodes-base.code', typeVersion: 2, position: [250, 0], parameters: { jsCode: "return [{json:{backendBase:'http://wf01-backend:3000',thresholds:{minAbsolute:50,minPercent:10,accelerationRatio:1.5,highPercent:100}}}];" } },
    request,
  ];
  const connections = {};
  const link = (from, to) => { connections[from] = { main: [[{ node: to, type: 'main', index: 0 }]] }; };
  link('Manual', 'Configuration'); link('From Another Workflow', 'Configuration'); link('Configuration', request.name);
  if (monitoring) {
    nodes.push({ id: 'schedule', name: 'Schedule Disabled', type: 'n8n-nodes-base.scheduleTrigger', typeVersion: 1.2, position: [0, 400], disabled: true, parameters: { rule: { interval: [{ field: 'hours', hoursInterval: 3 }] } } });
    link('Schedule Disabled', 'Configuration');
  }
  const workflow = { name: `${code} V2 - ${monitoring ? 'Observed Monitoring' : 'Observed Performance'}`, active: false, nodes, connections, settings: { executionOrder: 'v1' } };
  fs.writeFileSync(path.join(directory, `${workflow.name}.json`), JSON.stringify(workflow, null, 2) + '\n');
}
console.log('Generated inactive WF04/WF05 V2 exports; WF05 schedule disabled; no AI/downstream calls');
