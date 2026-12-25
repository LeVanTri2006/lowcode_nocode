const assert=require('node:assert/strict');
const {chromium}=require('playwright');
(async()=>{
 const browser=await chromium.launch();
 try{
  const baseURL=process.env.ORIGIN;
  const results=process.env.LIVE_UI==='yes'
    ? JSON.parse(require('node:fs').readFileSync('/results/summary.json','utf8')).results : null;
  for(const width of [1440,390]){
   const ctx=await browser.newContext({baseURL,viewport:{width,height:900}});
   const login=await ctx.request.post('/api/auth/login',{headers:{origin:baseURL},data:{username:'lab',password:process.env.PASS}});
   assert(login.ok());
   const page=await ctx.newPage();
   for(const stage of ['03','06','07','08','09','10']){
    await page.goto('/wf'+stage);
    await page.waitForLoadState('networkidle');
    const expected=results?.find(r=>r.workflow==='WF'+stage);
    if(results)assert(expected);
    if(stage==='03' && expected && !expected.valid){
      assert.equal(await page.getByText(/AI đề xuất/).count(),0);
    }else if(stage==='03'){
      await page.getByText(/AI đề xuất/).first().waitFor();
      if(expected){
        const proposal=(await (await ctx.request.get('/api/ai-v2/review/1')).json()).data;
        assert(proposal.proposal && proposal.model===expected.model && proposal.promptVersion===expected.promptVersion);
        await page.getByText(`AI đề xuất · ${proposal.proposal} · ${proposal.model} · ${proposal.promptVersion} · ${proposal.key.slice(0, 10)}`, { exact: true }).waitFor();
      }else if(width===1440){
       await page.getByLabel('Chủ đề xác nhận').fill('Camera đã duyệt');
       await page.getByText('Duyệt và lưu').click();
       await page.getByText(/Đã duyệt ·/).waitFor();
       const response=page.waitForResponse(r=>r.url().endsWith('/api/workflows/wf03/run'));
       await page.getByRole('button',{name:/Phân tích nội dung mới/}).click();
       assert.equal((await (await response).json()).data.status,'no_work');
      }
    }else{
      await page.getByText(/mô phỏng/i).first().waitFor();
      const ai=page.locator('[aria-label="Gợi ý AI"]');
      await ai.waitFor();
      if((expected&&!expected.valid)||process.env.FAIL_WF==='WF'+stage)await ai.getByText(/theo mẫu/).waitFor();
      else{
        if(expected){
          const stages=(await (await ctx.request.get('/api/ai-v2/narratives?days=7')).json()).data.stages;
          const entries=stages.find(s=>s.stage===Number(stage)).result.entries;
          assert.deepEqual(entries.map(({factId,findingId})=>({factId,findingId})),expected.references);
          assert.equal(await ai.locator('a').count(),entries.length);
          for(const [i,e] of entries.entries()){
            assert((await ai.locator('p').nth(i).innerText()).includes(e.text));
            assert((await ai.locator('a').nth(i).getAttribute('href')).endsWith('#'+e.findingId));
          }
        }
        const link=await ai.locator('a').first().getAttribute('href');
        const proof=await ctx.newPage();
        await proof.goto(link);
        await proof.locator('[id="'+link.split('#')[1]+'"] details').first().waitFor({state:'attached'});
        await proof.close();
      }
    }
    assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await page.screenshot({path:'/results/WF'+stage+'-'+width+'.png',fullPage:true});
    if(stage==='10' && width===1440){
      await page.evaluate(()=>{window.print=()=>{window.requestedPrint=true}});
      await page.getByText(/In \/ Lưu PDF/).click();
      assert(await page.evaluate(()=>window.requestedPrint&&document.querySelectorAll('.proof10[open]').length>0));
      const pdf=await page.pdf({format:'A4',path:'/results/report.pdf',printBackground:true});
      assert(pdf.length>10000);
    }
   }
   await ctx.close();
  }
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
