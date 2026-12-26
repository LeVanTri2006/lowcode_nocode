import {useState,useEffect} from 'react';
import {Link,useSearchParams} from 'react-router-dom';
import {ArrowRight,Printer} from 'lucide-react';
import {apiRequest,ApiError} from '../../services/api/client';
import type {TrendReport} from '../../services/api/trendsV2';
import {useApiResource} from '../../hooks/api/useApiResource';
import {VideoLink} from './AnalyticsCommon';
import {fmt} from './format';
import './Insights.css';
import { AiNarrativeV2 } from './AiNarrativeV2';

type Fact=TrendReport['rows'][number] & {factId:string; observation:string};
type Report={
  key:string;period:TrendReport['period'];state:string;source:string;derivedMetricsAllowed:boolean;
  facts:Fact[];rows:TrendReport['rows'];narrative?:{factId:string};
  opportunities:{factId:string;title:string;why:string}[];
  risks:{factId:string;priority:string;impact:string;watch:string}[];
  tasks:{factId:string;priority:number;action:string;due:string;check:string}[];
};
type AiEntry={factId:string;findingId:string;text:string;title?:string;angle?:string;format?:string;actionTitle?:string;hook?:string;steps?:string[];kpiCheck?:string};
type AiNarratives={stages:{stage:number;state:string;result:{entries:AiEntry[]}|null}[]};
const labels=['Xu hướng','Cơ hội','Rủi ro','Kế hoạch','Báo cáo'];
const titles=['Nên thử nội dung gì?','Tín hiệu nào cần theo dõi?','Tuần này làm gì trước?','Báo cáo nội dung'];
const path=(n:number)=>'/wf'+String(n).padStart(2,'0');
const states:Record<string,string>={READY:'Đã thêm gợi ý mô phỏng',TEMPLATE:'Báo cáo theo mẫu',PROCESSING:'Đang chờ diễn giải',INVALID:'Đã bỏ diễn giải không hợp lệ',TIMEOUT:'Hết thời gian chờ',FAILED:'Không có diễn giải'};
function Proof({f,query}:{f:Fact;query:string}){
  return <details className="proof10"><summary>Xem bằng chứng · {f.videos.length} video</summary>
    <p>{f.scope.channelName} · {f.scope.group} · {f.scope.channelCount} kênh</p>
    <code>findingId {f.findingId}</code>
    {f.videos.some(v=>v.latest)?<p>Số đo mới nhất theo video</p>:<p>{f.sampleSize} video đủ hai mốc · Kỳ trước {f.previous.count}/{f.previous.total} · Kỳ này {f.current.count}/{f.current.total}</p>}
    {f.videos.map(v=><div className="source10" key={v.id}>
      <VideoLink title={v.title} url={v.url}/><small>{v.latest?(v.latest.views==null?'Thiếu lượt xem':fmt(v.latest.views)+' lượt xem')+' · '+new Date(v.latest.capturedAt).toLocaleString('vi-VN'):v.current?'Kỳ này':'Kỳ trước'} · Video #{v.id}</small>
      {v.observations.map(m=><small key={m.metricId}>#{m.metricId} · {fmt(m.views)} lượt xem · {m.capturedAt}</small>)}
      {v.outlier&&<small>{fmt(v.outlier.multiplier,2)}× trung vị {fmt(v.outlier.median)} · #{v.outlier.metricId}</small>}
    </div>)}
    <Link to={'/wf06'+query+'#'+f.findingId}>Về xu hướng</Link>
  </details>
}
export function Insights({step}:{step:number}){
  const [params]=useSearchParams();
  const [filter,setFilter]=useState('');
  const [status,setStatus]=useState('all');
  const query='?'+params.toString();
  const {data:d,error,loading}=useApiResource(signal=>apiRequest<Report>('/api/analytics-v2/insights'+query,{signal}),[query]);
  const {data:ai,refresh:refreshAi}=useApiResource(async signal=>{
    try{return await apiRequest<AiNarratives>('/api/ai-v2/narratives'+query,{signal})}
    catch(e){if(e instanceof ApiError&&e.status===403)return null;throw e}
  },[query]);
  useEffect(()=>{
    if(!ai?.stages.some(s=>s.state==='PROCESSING'||s.state==='TEMPLATE'))return;
    const timer=setInterval(refreshAi,5000);
    return ()=>clearInterval(timer);
  },[ai,refreshAi]);
  useEffect(()=>{
    if(d && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView({block:'center'});
  },[d]);
  if(error||loading||!d)return <p role="status">{error||'Đang tải bằng chứng…'}</p>;
  if(!d.derivedMetricsAllowed||d.source!=='synthetic')return <p>Chưa mở phân tích dữ liệu thật.</p>;
  const report=step===10;
  const fact=(id:string)=>d.facts.find(f=>f.factId===id)!;
  const aiEntry=(stage:number,id:string)=>ai?.stages.find(s=>s.stage===stage&&s.state==='READY')?.result?.entries.find(e=>e.factId===id);
  const visible=(id:string)=>report||((fact(id).topic??'').toLocaleLowerCase('vi').includes(filter.toLocaleLowerCase('vi'))&&(status==='all'||fact(id).status===status));
  const opportunities=d.opportunities.filter(o=>visible(o.factId));
  const risks=d.risks.filter(o=>visible(o.factId));
  const tasks=d.tasks.filter(o=>visible(o.factId));
  const date=(iso:string)=>new Date(iso).toLocaleDateString('vi-VN',{timeZone:'UTC'});
  const link=(n:number,f:Fact)=>path(n)+query+'#'+f.findingId;
  const focus=d.facts.find(f=>f.factId===d.narrative?.factId);
  function printReport(){
    const closed=document.querySelectorAll<HTMLDetailsElement>('.proof10:not([open])');
    closed.forEach(el=>el.open=true);
    window.addEventListener('afterprint',()=>closed.forEach(el=>el.open=false),{once:true});
    window.print();
  }
  return <div className="ins10">
    <nav>{labels.map((label,i)=><Link key={label} aria-current={i+6===step?'page':undefined} to={path(i+6)+query}>{label}</Link>)}</nav>
    <header><div><span className="tag10">Dữ liệu mô phỏng</span><h1>{titles[step-7]}</h1>
      {d.period.mode==='quick'?<p>Phân tích nhanh · {d.period.asOf?'Đo gần nhất '+new Date(d.period.asOf).toLocaleString('vi-VN'):'Chưa có số đo'}</p>:<p>{date(d.period.start)} đến trước {date(d.period.endExclusive)} UTC · {new Set(d.rows.map(r=>r.scope.channel)).size} kênh · {d.period.days} ngày</p>}
    </div>{report?<button onClick={printReport}><Printer size={16}/> In / Lưu PDF</button>:<Link className="next10" to={path(step+1)+query}>{labels[step-5]} <ArrowRight size={17}/></Link>}</header>
    <AiNarrativeV2 stage={step} query={query}/>
    {report?<section className="lead10"><small>TỔNG HỢP SỐ LIỆU BÁO CÁO · {states[d.state]??'Lỗi mô phỏng '+d.state}</small>
      <div className="kpi10">
        <div><b>{new Set(d.rows.map(r=>r.scope.channel)).size}</b><span>Kênh đối thủ</span></div>
        <div><b>{d.facts.length}</b><span>Chủ đề có bằng chứng</span></div>
        <div><b>{d.opportunities.length}</b><span>Cơ hội cạnh tranh</span></div>
        <div><b>{d.tasks.length}</b><span>Hành động ưu tiên</span></div>
      </div>
      {d.facts.map(f=><p key={f.factId}><b>{f.topic}</b> · {f.observation}</p>)}
      {focus&&<p>Gợi ý mô phỏng · Xem lại bằng chứng về {focus.topic} trước khi quyết định.</p>}
      <small>Phiên bản {d.key.slice(0,12)} · Chỉ số do ứng dụng tính</small>
    </section>:<div className="filters10">
      <input type="search" aria-label="Tìm chủ đề" placeholder="Tìm chủ đề" value={filter} onChange={e=>setFilter(e.target.value)}/>
      <select aria-label="Trạng thái" value={status} onChange={e=>setStatus(e.target.value)}>
        <option value="all">Mọi trạng thái</option><option value="rising">Đang tăng</option><option value="falling">Đang giảm</option><option value="insufficient">{d.period.mode==='quick'?'Phân tích nhanh':'Chưa đủ lịch sử'}</option>
      </select>
    </div>}
    {(report||step===7)&&<section><h2>Cơ hội thử nghiệm</h2><div className="cards10">
      {opportunities.map(o=>{const f=fact(o.factId),g=aiEntry(7,o.factId);return <article key={o.factId} id={f.findingId!}>
        <div className="tags10"><span className="tag10">{g?'Đề xuất AI cạnh tranh':f.status==='rising'?'Đang tăng':f.status==='falling'?'Nổi bật · đang giảm':'Nổi bật · thiếu lịch sử'}</span>{g?.format&&<span className="tag10 format10">{g.format}</span>}</div>
        <h3>{g?.title??o.title}</h3>
        {g?.angle&&<p className="ai-angle10"><b>Góc cạnh tranh</b> · {g.angle}</p>}
        <p>{g?.text??o.why}</p>
        <p className="obs10">{f.observation}</p><Proof f={f} query={query}/>
      </article>})}</div>{!opportunities.length&&<p>Chưa có cơ hội đủ bằng chứng.</p>}</section>}
    {(report||step===8)&&<section><h2>Rủi ro cần theo dõi</h2>
      <p>{d.period.mode==='quick'?'Phân tích nhanh chỉ nêu rủi ro cần theo dõi. Mức ưu tiên cần số liệu tăng trưởng của hai kỳ.':'Ưu tiên cao khi mức thay đổi tuyệt đối từ 50%, vừa từ 20% đến dưới 50%.'}</p>
      <div className="cards10">{risks.map(r=>{const f=fact(r.factId);return <article key={r.factId} id={report?undefined:f.findingId!}>
        <span className="tag10 warn10">{d.period.mode==='quick'?'Theo dõi · Phân tích nhanh':'Cảnh báo · '+r.priority}</span><h3>{f.topic}</h3>
        <p><b>Quan sát</b> · {f.observation}</p><p><b>Giả thuyết</b> · {r.impact}</p><p><b>Theo dõi</b> · {r.watch}</p>
        <Proof f={f} query={query}/></article>})}</div>{!risks.length&&<p>Chưa có tín hiệu đủ hai kỳ.</p>}</section>}
    {(report||step===9)&&<section><h2>Kế hoạch tuần này</h2>
      {tasks.map(t=>{const f=fact(t.factId),g=aiEntry(9,t.factId);return <article className="task10" key={t.factId} id={report?undefined:f.findingId!}>
        <span className="tag10">Ưu tiên {t.priority} · {g?'Kế hoạch AI':'Đề xuất'} · {t.due}</span>
        <h3>{g?.actionTitle??t.action}</h3>
        {g?.hook&&<p className="ai-hook10"><b>Hook / Tiêu đề gợi ý</b> · {g.hook}</p>}
        {g?.steps?.length?<ol className="ai-steps10">{g.steps.map((s,idx)=><li key={idx}>{s}</li>)}</ol>:null}
        <p>{g?.text??f.observation}</p>
        {g&&<p className="obs10">{f.observation}</p>}
        <p><b>Kiểm tra</b> · {g?.kpiCheck??t.check}</p>
        <div className="links10"><Link to={link(6,f)}>Xu hướng</Link>{d.opportunities.some(o=>o.factId===t.factId)&&<Link to={link(7,f)}>Cơ hội</Link>}{d.risks.some(r=>r.factId===t.factId)&&<Link to={link(8,f)}>Rủi ro</Link>}</div>
        <Proof f={f} query={query}/></article>})}{!tasks.length&&<p>Chưa có việc đủ căn cứ.</p>}</section>}
    <footer>Chỉ số do ứng dụng tính từ lượt xem công khai mô phỏng. {d.period.mode==='quick'?'Số đo tích lũy chưa chứng minh xu hướng theo tuần.':'So sánh trung vị phần tăng từ giờ 24 đến 48 giữa hai kỳ.'} Lượt xem có thể lặp lại. Đề xuất cần thử nghiệm.
      {report&&d.rows.filter(r=>r.reason).map(r=><p key={JSON.stringify([r.scope,r.topic])}>{r.topic||'Chưa phân loại'} · {r.reason==='ZERO_BASELINE'?'Trung vị kỳ trước bằng 0':!r.topic?'Chưa xác nhận nhãn':'Chưa đủ mẫu so sánh'}</p>)}</footer>
  </div>
}
