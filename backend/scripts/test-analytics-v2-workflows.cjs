const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
for(const code of ['WF04','WF05']){
 const name=`${code} V2 - Observed ${code==='WF04'?'Performance':'Monitoring'}`;
 const wf=JSON.parse(fs.readFileSync(path.resolve(__dirname,`../../workflows/${name}.json`)));
 assert.equal(wf.active,false);
 assert(!/WF06|Gemini|ollama|googleapis|youtube\.com\//i.test(JSON.stringify(wf)));
 assert(wf.nodes.filter(n=>n.type.endsWith('scheduleTrigger')).every(n=>n.disabled===true));
 const config=wf.nodes.find(n=>n.name==='Configuration');
 const output=vm.runInNewContext('(function(){'+config.parameters.jsCode+'})()')[0].json;
 const request=wf.nodes.find(n=>n.type.endsWith('httpRequest'));
 const evaluate=expression=>vm.runInNewContext('('+expression.slice(3,-2)+')',{$json:output});
 const url=evaluate(request.parameters.url);assert(url.startsWith('http://wf01-backend:3000/api/analytics-v2/'));
 if(code==='WF05'){assert.equal(request.parameters.method,'POST');const body=evaluate(request.parameters.jsonBody);assert.equal(body.thresholds.minAbsolute,50);assert.equal(body.thresholds.minPercent,10)}else assert.equal(request.parameters.method,'GET');
 console.log('PASS',code,'inactive mock configuration, endpoint/body contract, no AI or downstream chain');
}
