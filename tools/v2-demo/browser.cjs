// Explicit check command only. All clicks go through the DEMO frontend.
const fs=require('node:fs'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const out='/tmp/evidence';
const name='DEMO UI '+require('node:crypto').randomBytes(4).toString('hex');
const channel='UC'+require('node:crypto').randomBytes(11).toString('hex');
const password=fs.readFileSync(0,'utf8').trim();
const baseURL='http://edge:8080';
async function main(){
  fs.rmSync(out,{force:true,recursive:true});
  fs.mkdirSync(out,{recursive:true});
  const browser=await chromium.launch();
  const page=await browser.newPage({baseURL,viewport:{width:1440,height:950}});
  await page.route('**/*',r=>new URL(r.request().url()).origin===baseURL?r.continue():r.abort());
  const go=async path=>{console.log('UI',path);await page.goto(path,{waitUntil:'networkidle'})};
  const shot=async code=>page.screenshot({path:out+'/'+code+'.png',fullPage:true});
  async function click(node,url){
    const [r]=await Promise.all([page.waitForResponse(r=>r.url()===baseURL+url && r.request().method()==='POST'),node.click()]);
    assert(r.ok(),url+' HTTP '+r.status());
    return (await r.json()).data;
  }
  async function until(selector){
    for(let i=0;i<40;i++){
      if(await selector.first().isVisible())return;
      await page.waitForTimeout(1000);
      await page.reload({waitUntil:'networkidle'});
    }
    throw Error('UI result timeout');
  }
  try{
    await go('/login');
    await page.fill('#login-username','demo');
    await page.fill('#login-password',password);
    await click(page.locator('button[type=submit]'),'/api/auth/login');
    await page.waitForURL('**/wf01');
    await go('/');
    await page.locator('.main-content').waitFor();
    await shot('home');
    await go('/wf01');
    await page.fill('#wf01-name',name);
    await page.fill('#wf01-url','https://www.youtube.com/channel/'+channel);
    await page.fill('#wf01-channel-id',channel);
    await click(page.getByRole('button',{name:/Thêm đối thủ/}),'/api/competitors');
    const row=page.locator('tbody tr').filter({hasText:name});
    const run=await click(row.locator('.btn-collect-now'),'/api/workflows/wf01/run');
    assert(run.batchId);
    await until(row.locator('td').nth(4).filter({hasText:/^3$/}));
    await page.locator('.demo-controls').getByText(/COMPLETED.*3 mẫu/).waitFor();
    await shot('WF01');
    await go('/wf02');
    await page.locator('.wf02-content-title').filter({hasText:'Video mô phỏng'}).first().waitFor();
    await shot('WF02');
    await go('/wf03');
    await click(page.locator('.wf03-run-button'),'/api/workflows/wf03/run');
    for(let n=0;n<40;n++){
      await page.locator('.list-controls-bar input[type=search]').fill(name);
      await page.locator('tr.video-row').filter({hasText:name}).first().click();
      if(await page.getByText(/AI đề xuất/).first().waitFor({timeout:1200}).then(()=>true,()=>false))break;
      if(n===39)throw Error('WF03 proposal not available');
      await page.waitForTimeout(1000);
      await page.reload({waitUntil:'networkidle'});
    }
    await page.getByLabel('Chủ đề xác nhận').fill('Thiết bị mẫu');
    await page.getByText('Duyệt và lưu').click();
    await page.getByText(/Đã duyệt ·/).waitFor();
    await shot('WF03');
    for(let i=4;i<=10;i++){
      const wf='wf'+String(i).padStart(2,'0');
      await go('/'+wf);
      if(i<6)await page.locator('.av2-page tbody tr').first().waitFor();
      if(i<=6)await click(page.locator('[data-demo-run="'+wf+'"]'),'/api/workflows/'+wf+'/run');
      if(i>=6){
        const link=page.locator('[aria-label="Gợi ý AI"] a').first();
        await until(link);
        const href=await link.getAttribute('href');
        assert(href.includes('#'));
        const proof=await page.context().newPage();
        await proof.goto(href);
        await proof.locator('[id="'+href.split('#')[1]+'"] details').first().waitFor({state:'attached'});
        await proof.close();
      }
      await shot(wf.toUpperCase());
    }
    // Recheck direct entry points only after the initial chain has completed.
    for(const wf of ['wf07','wf08','wf09','wf10']){
      await go('/'+wf);
      await click(page.locator('[data-demo-run="'+wf+'"]'),'/api/workflows/'+wf+'/run');
    }
    await page.locator('[aria-label="Gợi ý AI"] a').first().waitFor();
    await page.evaluate(()=>{window.print=()=>{window.printRequested=true}});
    await page.getByText(/In \/ Lưu PDF/).click();
    assert(await page.evaluate(()=>window.printRequested&&document.querySelectorAll('.proof10[open]').length>0));
    assert((await page.pdf({path:out+'/report.pdf',format:'A4',printBackground:true})).length>10000);
  }catch(e){
    if(!page.url().endsWith('/login'))await shot('failure').catch(()=>{});
    throw e;
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e.name,e.message.split('\n')[0].replaceAll(password,'[hidden]'));process.exitCode=1});
