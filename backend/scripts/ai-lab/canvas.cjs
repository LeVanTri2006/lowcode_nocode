const {chromium}=require('playwright');
const fs=require('node:fs');
const assert=require('node:assert/strict');
const origin='http://127.0.0.1:5678';
const nodes='.vue-flow__node, [data-test-id="canvas-node"]';
const diagnostic={step:'launch',workflow:'WF03',http:[],errors:[]};
const step=name=>{diagnostic.step=name;console.log(diagnostic.workflow,name)};

async function capture(){
  let browser,page;
  try{
    browser=await chromium.launch();
    const ctx=await browser.newContext({viewport:{width:1920,height:1000}});
    step('session');
    const auth=JSON.parse(fs.readFileSync(0,'utf8'));
    await ctx.addCookies(auth.cookie.split('; ').map(c=>{
      const i=c.indexOf('=');
      return {name:c.slice(0,i),value:c.slice(i+1),url:origin};
    }));
    await ctx.addInitScript(id=>localStorage.setItem('n8n-browserId',id),auth.id);
    // Keep the editor's browser binding on same-origin REST calls only.
    await ctx.route(origin+'/rest/**',route=>route.continue({
      headers:{...route.request().headers(),'browser-id':auth.id}
    }));
    page=await ctx.newPage();
    page.on('response',r=>{
      const u=new URL(r.url());
      if(u.origin===origin && (r.status()>=400 || /^\/rest\/(login|workflows\/LabGeminiWF\d+)$/.test(u.pathname))){
        diagnostic.http.push([u.pathname,r.status()]);
        if(diagnostic.http.length>25)diagnostic.http.shift();
      }
    });
    page.on('pageerror',e=>{if(diagnostic.errors.length<8)diagnostic.errors.push(e.name)});
    for(const wf of ['WF03','WF06','WF07','WF08','WF09','WF10']){
      diagnostic.workflow=wf;
      const id='LabGemini'+wf;
      const label=wf+' Gemini';
      step('authenticated workflow GET');
      const res=await ctx.request.get(origin+'/rest/workflows/'+id,{
        headers:{'browser-id':auth.id},maxRedirects:0,timeout:15000
      });
      diagnostic.workflowStatus=res.status();
      assert.equal(res.status(),200);
      const {data}=await res.json();
      assert.equal(data.id,id);
      const ai=data.nodes.filter(n=>n.name===label && n.type==='n8n-nodes-base.httpRequest' && !n.disabled);
      assert.equal(ai.length,1);
      const nodeId=ai[0].id;
      assert.match(nodeId,/^[\w-]+$/);
      step('editor navigation');
      const doc=await page.goto(origin+'/workflow/'+id,{waitUntil:'domcontentloaded',timeout:45000});
      diagnostic.documentStatus=doc?.status();
      assert(doc?.ok());
      step('canvas mount');
      await page.locator(nodes).first().waitFor({state:'attached',timeout:60000});
      await page.keyboard.press('Escape');
      step('visible AI node '+nodeId);
      const selector=`.vue-flow__node[data-id="${nodeId}"], [data-test-id="canvas-node"][data-node-name="${label}"]`;
      diagnostic.selector=selector;
      const node=page.locator(selector).filter({hasText:label}).first();
      await node.waitFor({state:'visible',timeout:30000});
      assert(new URL(page.url()).pathname.includes('/workflow/'+id));
      await page.evaluate(()=>document.fonts.ready);
      // Check actual canvas geometry after Vue Flow finishes fitting the workflow.
      step('unobstructed AI node');
      await node.click({trial:true,timeout:15000});
      await page.waitForTimeout(500);
      const box=await node.boundingBox();
      assert(box && box.width>0 && box.height>0 && box.x>=0 && box.y>=0 &&
        box.x+box.width<=1920 && box.y+box.height<=1000);
      step('screenshot');
      await page.screenshot({path:'/results/'+wf+'-canvas.png',animations:'disabled',timeout:15000});
      console.log(wf,'captured');
    }
  }catch(e){
    diagnostic.error=e.name;
    if(page && !page.isClosed()){
      diagnostic.path=new URL(page.url()).pathname;
      diagnostic.nodes=await page.locator(nodes).count().catch(()=>-1);
      diagnostic.login=await page.locator('input[type=password]').count().catch(()=>-1);
      diagnostic.dialogs=await page.locator('[role=dialog]:visible').count().catch(()=>-1);
      await page.screenshot({path:'/results/'+diagnostic.workflow+'-failure.png',timeout:5000,
        mask:[page.locator('input,textarea,[contenteditable=true]')]}).catch(()=>{diagnostic.noScreenshot=true});
    }
    fs.writeFileSync('/results/canvas-error.json',JSON.stringify(diagnostic,null,2));
    console.error('Canvas capture incomplete',JSON.stringify(diagnostic));
    process.exitCode=1;
  }finally{if(browser)await browser.close()}
}
capture().catch(()=>{console.error('Canvas harness failed');process.exitCode=1});
