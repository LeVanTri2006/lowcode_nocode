const assert=require('node:assert/strict');
const {ai,youtube}=require('./fixture.cjs');
const {validateWf02}=require('./dist/services/collection');
const {validateLabels,validateNarrative,prepareLabels}=require('./dist/services/ai-v2');
const {jobs}=require('./scripts/ai-lab/pilot.cjs');
const flows=require('./import/flows.json');
const channel='UC'+'0'.repeat(22);
const get=path=>youtube(new URL('http://fixture/youtube/'+path)).items;
const list=get('channels?id='+channel)[0].contentDetails.relatedPlaylists.uploads;
const ids=get('playlistItems?playlistId='+list).map(i=>i.contentDetails.videoId);
assert.equal(new Set(ids).size,3);
const labels=get('videos?id='+ids.join(',')).map(({id,snippet},i)=>{
  assert.equal(validateWf02({id,snippet},channel).processing_status,'valid');
  return prepareLabels({id:i+1,platform:'youtube',...snippet},'gemini-3.5-flash-lite');
});
for(const j of [...labels,...jobs.slice(1)]){
  const node=flows.find(w=>w.id.endsWith(j.workflow)).nodes.find(n=>n.name===j.workflow+' Gemini');
  const input=Function('$json','$execution','return ('+node.parameters.jsonBody.slice(3,-2)+')')(j,{id:1});
  const candidate=ai(j.workflow,input);
  if(j.workflow==='WF03')assert(validateLabels(candidate).topic);
  else assert.equal(validateNarrative(candidate,j).entries.length,1);
}
assert.equal(flows.flatMap(w=>w.nodes.filter(n=>n.type.endsWith('.webhook'))).length,9);
console.log('PASS DEMO: channel → 3 videos, WF02, labels and five validated narratives');
