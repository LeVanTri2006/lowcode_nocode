"""Apply demo wiring only to temporary Docker build copies."""
from pathlib import Path
import shutil

def wire(root):
    def edit(file, old, new):
        path=root/file
        text=path.read_text()
        if text.count(old)!=1:
            raise RuntimeError(f'Unexpected V2 source: {file}')
        path.write_text(text.replace(old,new))
    layout='ui/src/components/layout/AppLayout.tsx'
    shutil.copy(Path(__file__).with_name('DemoRun.tsx'),(root/layout).with_name('DemoRun.tsx'))
    edit(layout,'import React', "import {DemoRun} from './DemoRun';\nimport React")
    edit(layout,'<Outlet />','<DemoRun /><Outlet />')
    page='ui/src/pages/WF01/WF01Page.tsx'
    edit(page,'const handleRequestRun = async ()','const handleRequestRun = async (competitorId?: number)')
    edit(page,'await requestWf01Run();',"""if(!competitorId) throw Error('Hãy chọn Gửi yêu cầu trên đúng dòng đối thủ.');
      await requestWf01Run(competitorId);""")
    edit(page,'run-collect-btn" onClick={handleRequestRun}', 'run-collect-btn" onClick={() => handleRequestRun(filteredCompetitors.length===1 ? filteredCompetitors[0].id : undefined)}')
    edit(page,'btn-collect-now" onClick={handleRequestRun}', 'btn-collect-now" onClick={() => handleRequestRun(competitor.id)}')
    edit(page,'Đã gửi yêu cầu; Webhook đã tiếp nhận. Chưa có dữ liệu xác nhận workflow hoàn tất hoặc thất bại.', 'Đã tiếp nhận. Xem trạng thái batch ở đầu trang rồi tải lại để xem số video.')
    edit('ui/src/services/api/authApi.ts',"requestWf01Run = () => apiRequest<{ status: 'accepted' }>('/api/workflows/wf01/run', { method: 'POST' })",
         "requestWf01Run = (competitorId:number) => apiRequest<{ status: 'accepted' }>('/api/workflows/wf01/run', { method: 'POST', body:{competitorId,mode:'initial',limit:3} })")
    edit('ui/src/types/api.ts','export interface Competitor {','export interface Competitor { lastCollectedAt?: string | null;')
    edit(page,'Máy chủ chưa lưu trạng thái',"{competitor.lastCollectedAt ? 'Lần thu thành công · '+formatDate(competitor.lastCollectedAt) : 'Chưa có lần thu thành công'}")
    router='app/src/routes/workflow-runs.ts'
    edit(router,"  router.post('/wf06/run'", """  router.get('/demo/latest', requireRole('operator'), async (_req,res,next)=>{
    try {res.json({success:true,data:await prisma.collectionRun.findFirst({orderBy:{createdAt:'desc'},select:{status:true,stats:true}})})}
    catch(e){next(e)}
  });
  router.post('/wf05/run', requireRole('operator'), createGenericWfRunHandler('WF05'));
  router.post('/wf06/run'""")
    edit(router,"workflowCode: 'WF06'", "workflowCode: 'WF05' | 'WF06'")
    webhook='app/src/services/n8nWebhook.ts'
    edit(webhook,'const isLocalhost = ', "const isLocalhost = (url.host==='engine:5678' && url.pathname.startsWith('/webhook/')) || ")
    # SPA navigation must not read a Postgres session or fall through to API errors.
    edit('app/src/index.ts',"const PgSession =", r"""app.use(express.static('/ui/dist',{index:false}));
app.get(/^\/(?:login|wf0[1-9]|wf10)?\/?$/, (_req,res)=>{
  res.set('Cache-Control','no-store');
  res.sendFile('/ui/dist/index.html',err=>{
    if(err&&!res.headersSent)res.status(503).type('text').send('Thiếu giao diện V2. Chạy live.py fix.');
  });
});
const PgSession =""")

def wire_live(root):
    src=root/'ui/src'
    def patch(file,old,new):
        path=src/file
        text=path.read_text()
        if old not in text: raise RuntimeError(file+' changed: '+old)
        path.write_text(text.replace(old,new))
    shutil.copy(Path(__file__).with_name('LiveRun.tsx'),src/'components/layout/DemoRun.tsx')
    patch('services/api/authApi.ts',"mode:'initial',limit:3","mode:'refresh',limit:5")
    patch('components/layout/Sidebar.tsx','Chế độ giao diện mô phỏng (v1.0)','LIVE V2 · Xem lịch tại WF01')
    route=src/'routes/AppRoutes.tsx'
    route.write_text('\n'.join(l for l in route.read_text().splitlines() if 'LegacyWF' not in l and 'import { DashboardPage' not in l).replace('<DashboardPage />','<Navigate to="/wf01" replace />'))
    shutil.copy(Path(__file__).with_name("LiveReview.tsx"),src/"pages/WF03/TopicReview.tsx")
    shutil.copy(Path(__file__).with_name("Live.css"),src/"components/layout/Live.css")
    insights='components/analytics/Insights.tsx'
    patch(insights,"d.source!=='synthetic'","d.source!=='youtube'")
    patch(insights,'Dữ liệu mô phỏng','YouTube · Chỉ số do ứng dụng tính')
    patch(insights,' mô phỏng','')
    patch(insights,'Báo cáo theo mẫu','Tổng hợp theo quy tắc · Kết quả Gemini hiển thị riêng')
    narrative='components/analytics/AiNarrativeV2.tsx'
    patch(narrative,'state: string;', 'state: string; reason?:string;taskKey?:string;')
    patch(narrative,'import { apiRequest', '''import {useContext,useEffect} from 'react';
import {LiveData} from '../layout/DemoRun';
import { apiRequest''')
    patch(narrative,'const { data } = useApiResource','const live=useContext(LiveData);const { data,refresh } = useApiResource')
    patch(narrative,'  const result =', '''  useEffect(()=>{const timer=setInterval(refresh,5000);return ()=>clearInterval(timer)},[refresh]);
  const result =''')
    patch(narrative,"if (!result || result.state === 'TEMPLATE') return null;",'''if(!result)return null;
  const names:Record<string,string>={TEMPLATE:'Chờ chạy',PROCESSING:'Đang chạy',READY:'Đã lưu',NO_ELIGIBLE_FACTS:'Thiếu dữ liệu',INVALID:'Sai định dạng',FAILED:'Lỗi'};
  return <><div className="studio-summary" aria-label="Tiến trình Gemini">{data?.stages.map(s=>{
    const wf='WF'+String(s.stage).padStart(2,'0');
    const call=s.taskKey?live?.usage?.rows.filter(r=>r.workflow===wf&&r.key===s.taskKey).at(-1):undefined;
    return <span key={wf}><b>{wf}</b>{call?' #'+call.executionId:''} · {names[s.state]??s.state}</span>
  })}</div>{result.state!=='TEMPLATE'&&<>''')
    patch(narrative,'</section>;', '</section></>}</>;')
    patch(narrative,'if(!result)return null;',"""if(result?.reason==='NO_ELIGIBLE_FACTS')return <p>Chưa đủ bằng chứng cho bước này. Không gọi Gemini.</p>;
  if(!result)return null;""")
    patch('types/api.ts','export interface SocialMetric {','export interface SocialMetric { viewsMissing?:boolean; likesMissing?:boolean; commentsMissing?:boolean;')
    for field in ['views','likes','comments']:
        page='pages/WF02/WF02Page.tsx'
        patch(page,'formatMetric(metric.'+field+')','formatMetric(metric.'+field+'Missing?null:metric.'+field+')')
        patch(page,'metric?.'+field+',','metric?.'+field+'Missing?null:metric?.'+field+',')
    wf06='pages/WF06/WF06Page.tsx'
    patch(wf06,'const [params]=useSearchParams();','const [params,setParams]=useSearchParams();')
    patch(wf06,'onChange={e=>setChannel(e.target.value)}',"""onChange={e=>{setChannel(e.target.value);setParams(e.target.value?{days,mode:'history',channel:e.target.value}:{days,mode:'history'})}}""")
    patch(wf06,"setDays(e.target.value);setChannel('')","setDays(e.target.value);setChannel('');setParams({days:e.target.value,mode:'history'})")

    patch('components/layout/AppLayout.tsx','<DemoRun /><Outlet />','<DemoRun><Outlet /></DemoRun>')
    wf03='pages/WF03/WF03Page.tsx'
    patch(wf03,'import React,',"""import {Access} from '../../components/layout/DemoRun';
import React,""")
    patch(wf03,'  const [runRequestState,',"""  const blocked=React.useContext(Access);
  const [failure,setFailure]=useState('');
  const [runRequestState,""")
    patch(wf03,"setRunRequestState('error');","setFailure(error instanceof Error?error.message:'Không gửi được yêu cầu.'); setRunRequestState('error');")
    patch(wf03,": 'Không gửi được yêu cầu.'}",": failure}")
    patch(wf03,'disabled={authLoading || runRequestState', 'title={blocked} disabled={!!blocked || authLoading || runRequestState')

    patch('components/analytics/Insights.tsx',"'Nổi bật · thiếu lịch sử'","d.period.mode==='quick'?'Gợi ý từ số đo mới nhất':'Chưa đủ lịch sử'")
    patch('components/analytics/Insights.tsx','<h2>Cơ hội thử nghiệm</h2>','<h2>Cơ hội thử nghiệm</h2><p>Đề xuất dựa trên chủ đề đã phân loại. Xem so sánh theo kỳ tại WF06 để kiểm tra tăng trưởng.</p>')
    patch(wf03,'import {Access}', 'import {Access,LiveData}')
    patch(wf03,'  const blocked=', '  const live=React.useContext(LiveData);\n  const blocked=')
    patch(wf03,'selectedContent && selectedAnalysis && user?.role', "selectedContent && (selectedAnalysis||live?.manual.some(v=>v.id===selectedContent.id)) && user?.role")
    patch(wf03,'selectedContent && <div className="detail-tabs-nav"', 'selectedContent && selectedAnalysis && <div className="detail-tabs-nav"')
    patch(wf03,'selectedContent && !selectedAnalysis && <div', 'selectedContent && !selectedAnalysis && !live?.manual.some(v=>v.id===selectedContent.id) && <div')
    patch(wf03,'Phân tích nội dung mới hoặc đã thay đổi','Phân tích video mới')
    page=src/wf03
    text=page.read_text()
    start=text.index('<div className="table-responsive-wrap"><table className="ai-video-table">')
    end=text.index('<div className="table-pagination-footer">',start)
    text=text[:start]+"""<div className="studio-videos">{pageContents.map(content=>{
              const state=live?.manual.find(v=>v.id===content.id)?.state;
              const ready=analysesByContentId.has(content.id);
              return <button type="button" key={content.id} aria-pressed={selectedContent?.id===content.id} onClick={()=>setSelectedContentId(content.id)}>
                <b>{displayValue(content.title)}</b>
                <span>{getCompetitorName(content)} · {formatDate(content.publishedAt)}</span>
                <small data-ready={ready||state==='MANUAL_REVIEWED'} data-warn={!!state&&state!=='MANUAL_REVIEWED'}>{state==='MANUAL_REVIEWED'?'Đã nhập thủ công':state?'Cần nhập nhãn':ready?'Có kết quả AI':'Chưa có kết quả AI'}</small>
              </button>
            })}</div>
            """+text[end:]
    start=text.index('WF03 V2 bỏ qua')
    end=text.index('</p>',start)
    page.write_text(text[:start]+'Chỉ gửi tiêu đề và mô tả mới hoặc đã thay đổi đến Gemini. Hãy dùng dữ liệu bạn có quyền chia sẻ.'+text[end:])
    wf01='pages/WF01/WF01Page.tsx'
    patch(wf01,'import React,',"""import {LiveData} from '../../components/layout/DemoRun';
import React,""")
    patch(wf01,'  const [nameInput',"""  const live=React.useContext(LiveData);
  const [nameInput""")
    patch(wf01,'<p className="guideline-header">Các định dạng đường dẫn YouTube thường dùng:</p><ul className="guideline-list"><li>https://www.youtube.com/@username</li><li>https://www.youtube.com/channel/UC...</li><li>https://www.youtube.com/c/ChannelName</li></ul>',"""<p className="guideline-header">Dùng kênh đã chọn khi khởi động</p>
      <button className="studio-log" type="button" disabled={!live?.channel||isSubmitting} onClick={()=>{if(live){setUrlInput('https://www.youtube.com/channel/'+live.channel);setChannelIdInput(live.channel)}}}>Điền đường dẫn và mã kênh</button>""")
    patch('components/layout/Sidebar.tsx','  Home,','')
    sidebar=src/'components/layout/Sidebar.tsx'
    text=sidebar.read_text()
    sidebar.write_text(text[:text.index("      id: 'dashboard'")]+text[text.index("      id: 'wf01'"):])
    patch(wf03,"(analysisFilter === 'analyzed' ?", """(analysisFilter==='manual' ? live?.manual.some(v=>v.id===content.id&&v.state!=='MANUAL_REVIEWED') : analysisFilter === 'analyzed' ?""")
    patch(wf03,'analysisFilter, analysesByContentId,','analysisFilter, live?.manual, analysesByContentId,')
    patch(wf03,'<option value="missing">Chưa có kết quả</option>', '<option value="missing">Chưa có kết quả AI</option><option value="manual">Cần nhập nhãn</option>')
    patch(wf03,'onClick={()=>setSelectedContentId(content.id)}',"""onClick={()=>{
                  setSelectedContentId(content.id);
                  setActiveTab('result');
                  if(window.matchMedia('(max-width:1180px)').matches)
                    requestAnimationFrame(()=>document.querySelector('.wf03-detail-card')?.scrollIntoView({block:'start'}));
                }}""")
    patch(wf03,'selectedContentId, setSelectedContentId] = useState<number | null>(null)',"selectedContentId, setSelectedContentId] = useState<number | null>(Number(new URLSearchParams(window.location.search).get('video'))||null)")
    patch(wf03,'  const selectedAnalysis =',"""  const readyCount=live?.jobs.filter(j=>j.workflow==='WF03'&&j.state==='READY').length;
  const previousReady=useRef<number|undefined>(undefined);
  React.useEffect(()=>{
    if(previousReady.current!==undefined&&readyCount!==undefined&&previousReady.current!==readyCount){
      analysesResource.refresh();
      setAnalysisFilter('all');
      setRunRequestState('idle');
    }
    previousReady.current=readyCount;
  },[readyCount,analysesResource.refresh]);
  const selectedAnalysis =""")
    patch(wf03,'Nội dung và trạng thái Phân tích AI','Danh sách video')

    patch(wf03,"setRunRequestState('no_work');","""if(live?.manual.some(v=>v.state!=='MANUAL_REVIEWED')){
          const target=live.manual.find(v=>v.state!=='MANUAL_REVIEWED')!;
          setSearchQuery('');setCompetitorFilter('all');setPlatformFilter('all');setAnalysisFilter('manual');
          setSelectedContentId(target.id);setCurrentPage(1);
          setRunRequestState('no_work');
          showToast('Chọn Phân tích lại video này hoặc nhập nhãn thủ công.','info');
          requestAnimationFrame(()=>document.querySelector('.wf03-detail-card')?.scrollIntoView({block:'start'}));
          return;
        }
        setRunRequestState('no_work');""")
    patch(wf03,"runRequestState === 'no_work' ? 'Không có nội dung mới cần phân tích AI.'","runRequestState === 'no_work' ? (live?.manual.some(v=>v.state!=='MANUAL_REVIEWED')?'Chọn video cần nhập nhãn để thử lại riêng.':'Không có nội dung mới cần phân tích AI.')")
    patch(wf01,'<div className="url-guideline-box">','{!pilot&&<div className="url-guideline-box">')
    patch(wf01,'<div className="form-actions-right">','}<div className="form-actions-right">')
    patch(wf01,'Đã thêm đối thủ “${created.name}”.','Đã lưu “${created.name}”.${created.channelId===live?.channel?"":" Kênh này chưa được thu thập."}')
    patch(wf01,'      competitors.refresh();\n      showToast(`Đã lưu','      setSearchTerm(""); setPlatformFilter("all");\n      competitors.refresh();\n      showToast(`Đã lưu')
    patch(wf01,'  const [nameInput',"""  const selected=Number(new URLSearchParams(location.search).get('channel'))||0;
  const pilot=competitors.data?.find(c=>c.channelId===live?.channel);
  const target=live?.localWeb?selected:pilot?.id;
  const [nameInput""")
    patch(wf01,'if(!competitorId) throw','if(competitorId===undefined) throw')
    patch(wf01,'filteredCompetitors.length===1 ? filteredCompetitors[0].id : undefined)} disabled={isRequestingRun}', 'target)} disabled={isRequestingRun||target===undefined||!competitors.data?.length}')
    patch(wf01,'Chỉ tài khoản người vận hành mới được gửi yêu cầu. Phản hồi xác nhận tiếp nhận không cho biết WF01 đã hoàn tất hay thất bại.',"""Thu thập tối đa 5 video mỗi kênh. Kênh đã thu thập chỉ đo lại khi đến hạn.""")
    patch(wf01,'Bắt đầu thu thập dữ liệu',"""Thu thập · {target===0?'Tất cả kênh':competitors.data?.find(c=>c.id===target)?.name}""")
    patch(wf01,'handleRequestRun(competitor.id)} disabled={isRequestingRun}',"handleRequestRun(competitor.id)} disabled={isRequestingRun||(!live?.localWeb&&competitor.id!==pilot?.id)}")
    patch('components/layout/Sidebar.tsx',"import { NavLink }","import { NavLink,useLocation }")
    patch('components/layout/Sidebar.tsx','  const navItems =',"""  const scope=new URLSearchParams(useLocation().search).get('channel');
  const navItems =""")
    patch('components/layout/Sidebar.tsx','to={item.path}',"to={item.path+(scope?'?channel='+encodeURIComponent(scope):'')}")
    for n in [2,3,4,5]:
        file=f'pages/WF0{n}/WF0{n}Page.tsx'
        prop='competitorFilter' if n<4 else 'competitor'
        setter='set'+prop[0].upper()+prop[1:]
        page=src/file
        page.write_text("import {useSearchParams as useScopeParams} from 'react-router-dom';\n"+page.read_text())
        patch(file,f"const [{prop}, {setter}] = useState('all');",f"""const [scopeParams,setScopeParams]=useScopeParams();
  const {prop}=scopeParams.get('channel')||'all';
  const {setter}=(value:string)=>setScopeParams(value==='all'?{{}}:{{channel:value}});""")
    patch('services/api/workflowRunsApi.ts',"requestWf03Run = () =>","requestWf03Run = (channel?:number) =>")
    patch('services/api/workflowRunsApi.ts',"'/api/workflows/wf03/run', { method: 'POST' }","'/api/workflows/wf03/run', { method: 'POST',body:{channel} }")
    patch(wf03,'await requestWf03Run();',"await requestWf03Run(competitorFilter==='all'?undefined:Number(competitorFilter));")
    patch(wf03,"v=>v.state!=='MANUAL_REVIEWED'","v=>(competitorFilter==='all'||v.competitorId===Number(competitorFilter))&&v.state!=='MANUAL_REVIEWED'")
    patch(wf03,"setSearchQuery('');setCompetitorFilter('all');","setSearchQuery('');")
    patch(insights,'<h3>{g?.title??o.title}', '<h3>{f.scope.channelName} · {g?.title??o.title}')
    patch(insights,'<h3>{f.topic}', '<h3>{f.scope.channelName} · {f.topic}')
    patch(insights,'<h3>{g?.actionTitle??t.action}', '<h3>{f.scope.channelName} · {g?.actionTitle??t.action}')
    patch(insights,'<b>{f.topic}</b>', '<b>{f.scope.channelName} · {f.topic}</b>')
    patch(insights,"{r.topic||'Chưa phân loại'}","{r.scope.channelName} · {r.topic||'Chưa phân loại'}")
    shutil.copy(Path(__file__).with_name('ChannelComparison.tsx'),src/'components/analytics/ChannelComparison.tsx')
    perf='pages/WF04/WF04Page.tsx'
    patch(perf,'import { PageHeader }',"""import {ChannelComparison} from '../../components/analytics/ChannelComparison';
import { PageHeader }""")
    patch(perf,'<DataSource data={resource.data} />',"""<DataSource data={resource.data} />
    {resource.data?.derivedMetricsAllowed&&<ChannelComparison videos={displayed}/>}""")
    patch(insights,"import { AiNarrativeV2 }", """import {ChannelComparison} from './ChannelComparison';
import { AiNarrativeV2 }""")
    patch(insights,'<AiNarrativeV2 stage={step}',"""{report&&<ChannelComparison groups={d.rows}/>}
    <AiNarrativeV2 stage={step}""")
