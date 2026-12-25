const {chromium}=require('playwright'),assert=require('node:assert/strict');
const password=require('node:fs').readFileSync(0,'utf8').trim();
async function readiness(page,live){
  const read=async path=>{
    const res=await page.request.get('/api/'+path,{maxRedirects:0});
    assert(res.ok(),path+' HTTP '+res.status());
    const body=await res.json();
    assert(body.success&&body.data,path+' missing data');
    return body.data;
  };
  const perf=await read('analytics-v2/performance');
  const monitor=await read('analytics-v2/monitoring');
  assert(perf.source==='youtube'&&monitor.source==='youtube','Unexpected data source');
  for(const c of live.channels){
    const videos=perf.rows.filter(v=>v.competitorId===c.id);
    const measured=monitor.rows.filter(v=>v.competitorId===c.id&&v.signals.views.delta!==null);
    const times=live.metrics.filter(v=>v.competitorId===c.id&&v.nextMetricAt).map(v=>v.nextMetricAt).sort();
    console.log('Kênh #'+c.id,'· video',videos.length,'· có lượt xem',videos.filter(v=>v.youtube.views!==null).length,
      '· so sánh được hai lần đo',measured.length,'· lần đo sớm nhất',times.length?new Date(times[0]).toLocaleString('vi-VN',{timeZone:'Asia/Ho_Chi_Minh'}):'—');
  }
  if(!live.derived)return console.log('Chưa mở phân tích.');
  const trends=await read('analytics-v2/trends?days=7');
  const report=await read('analytics-v2/insights?days=7');
  assert(trends.source==='youtube'&&report.source==='youtube','Unexpected report source');
  if(live.localWeb){
    assert.equal(report.period.mode,'quick');
    assert.equal(trends.period.mode,'quick');
    assert(trends.rows.every(r=>r.growth===null&&r.videos.every(v=>v.latest?.capturedAt)));
    const history=await read('analytics-v2/trends?days=7&mode=history');
    assert(history.period.days===7&&!history.period.mode);
  }
  for(const c of live.channels){
    const groups=trends.rows.filter(r=>r.scope.channel===c.id);
    console.log('Kênh #'+c.id,'· trong phạm vi',groups.flatMap(r=>r.videos).length,
      '· có nhãn và nhóm',groups.filter(r=>r.topic&&r.scope.group).flatMap(r=>r.videos).length,
      '· đủ cặp 24/48h',groups.reduce((sum,r)=>sum+r.sampleSize,0),
      '· bằng chứng WF06',report.facts.filter(f=>f.scope.channel===c.id).length);
  }
  if(live.ai){
    const narrative=await read('ai-v2/narratives?days=7');
    assert.equal(narrative.key,report.key,'Scope changed during audit');
    for(const s of narrative.stages)console.log('WF'+String(s.stage).padStart(2,'0'),report.period.mode==='quick'?'· phân tích nhanh ·':'· tất cả kênh, 7 ngày ·',s.reason||s.state,'· số gợi ý',s.result?.entries?.length??0);
  }
}
async function main(){
  const browser=await chromium.launch();
  try{
    const baseURL='http://edge:8080',page=await browser.newPage({baseURL});
    await page.route('**/*',r=>{
      const req=r.request(),url=new URL(req.url());
      if(url.origin!==baseURL||!(req.method()==='GET'||url.pathname==='/api/auth/login'))return r.abort();
      return r.continue();
    });
    await page.context().addCookies([{name:'aca.sid',value:'stale',url:baseURL}]);
    const direct=await page.goto('/wf07');
    assert(direct.ok()&&direct.headers()['content-type'].includes('text/html'),'WF07 must return HTML');
    await page.goto('/login');
    await page.fill('#login-username',process.env.AUTH_USERNAME||'demo');
    await page.fill('#login-password',password);
    await page.click('button[type=submit]');
    await page.waitForURL('**/wf01');
    for(let i=1;i<=10;i++){
      const code='wf'+String(i).padStart(2,'0');
      const [r,doc]=await Promise.all([page.waitForResponse(r=>r.url()===baseURL+'/api/live/status'),page.goto('/'+code)]);
      assert(doc.ok()&&doc.headers()['content-type'].includes('text/html'),code+' page HTTP '+doc.status());
      assert(r.ok(),code+' status HTTP '+r.status());
      const {data}=await r.json();
      assert(data.usage&&data.channel===process.env.LIVE_CHANNEL);
      await page.locator('[data-live] h1').waitFor();
      await page.getByRole('button',{name:'Nhật ký chạy'}).click();
      await page.locator('.studio-dialog').getByText('Kênh đã thêm',{exact:false}).waitFor();
      await page.getByRole('button',{name:'Đóng nhật ký'}).click();
      await page.locator('.studio-dialog').waitFor({state:'hidden'});
      if(i===3&&data.manual?.some(v=>v.state!=='MANUAL_REVIEWED')){
        await page.getByLabel('Lọc trạng thái phân tích').selectOption('manual');
        await page.locator('.studio-videos button').first().click();
        await page.locator('.studio-review input[name=group]').waitFor();
      }
      if(data.localWeb){
        const scope=page.locator('.scope-picker select');
        await scope.waitFor();
        assert.equal(await scope.locator('option').count(),data.channels.length+1);
        if(i===1&&data.channels.length){
          const selected=String(data.channels[0].id);
          await scope.selectOption(selected);
          await page.waitForURL(u=>u.searchParams.get('channel')===selected);
          await page.waitForFunction(v=>document.querySelector('.scope-picker select')?.value===v,selected,{timeout:5000});
          assert.equal(await scope.inputValue(),selected);
          await scope.selectOption('');
          await page.waitForURL(u=>!u.searchParams.has('channel'));
        }
      }
      if(process.env.V2_AUDIT==='1'){
        if(i===1)await readiness(page,data);
        if(i>=4&&data.derived){
          await page.locator(i>=7?'.studio .ins10':'.studio .av2-page').waitFor({timeout:12000});
          if(i>=7)await page.locator('.ins10 header').waitFor();
          const body=await page.locator('.studio').innerText();
          assert(!/dữ liệu mô phỏng/i.test(body),code+' simulation label');
          if(await page.locator('.main-content').evaluate(e=>e.scrollWidth>e.clientWidth+2))console.warn(code,'kiểm tra tràn ngang');
        }
      }
      if(i===1)await page.locator('#wf01-channel-id').waitFor();
      if(i===3)await page.locator('.wf03-run-button').waitFor();
      if(i>=4&&i<=6)await page.locator('[data-live-run='+code+']').waitFor();
      if(i===7&&data.derived){
        for(const path of ['/api/analytics-v2/insights?days=7','/api/analytics-v2/trends?days=7',...(data.ai?['/api/ai-v2/narratives?days=7']:[])]){
          const result=await page.request.get(baseURL+path);
          const json=await result.json();
          assert(result.ok()&&json.success,path+' HTTP '+result.status()+' '+(json.code??''));
          if(path.includes('/insights'))console.log('WF06–10 evidence:',json.data.facts.length,'findings');
        }
      }
      if(i===10&&data.derived)await page.getByText(/In . Lưu PDF/).waitFor();
      if(i===10&&data.server){
        const bytes=await page.pdf({format:'A4'});
        assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
        if(data.server.reports.length){
          const response=await page.request.get('/api/live/pdf/'+data.server.reports[0].id);
          assert(response.ok());
          assert.equal((await response.body()).subarray(0,5).toString(),'%PDF-');
          console.log('Stored WF10 PDF download OK');
        }
      }
      console.log(code,'read-only UI OK');
    }
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e.name,'LIVE read-only UI check failed',e.name==='AssertionError'?e.message.slice(0,140):'');process.exitCode=1});
