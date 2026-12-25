import { Link, useSearchParams } from 'react-router-dom';
import { useState, useEffect } from 'react';
import type { TrendReport } from '../../services/api/trendsV2';
import { apiRequest } from '../../services/api/client';
import { useApiResource } from '../../hooks/api/useApiResource';
import { PageHeader } from '../../components/layout/PageHeader';
import { DataSource, VideoLink } from '../../components/analytics/AnalyticsCommon';
import { fmt } from '../../components/analytics/format';
import './TrendsV2.css';
import { AiNarrativeV2 } from '../../components/analytics/AiNarrativeV2';

const reasons: Record<string,string> = {
  ZERO_BASELINE:'Trung vị kỳ trước bằng 0',
  UNCLASSIFIED:'Chưa có nhãn được xác nhận',
  UNCONFIRMED_GROUP:'Chưa xác nhận nhóm video',
  INSUFFICIENT_SAMPLE:'Cần 3 video hợp lệ và độ phủ 80% mỗi kỳ',
};
const states:Record<string,string> = {
  rising:'Đang tăng', falling:'Đang giảm', insufficient:'Chưa đủ dữ liệu', below_threshold:'Chưa đạt ngưỡng'
};
const utc=(s:string)=>new Date(s).toLocaleDateString('vi-VN',{timeZone:'UTC'});
export function WF06Page(){
  const [params]=useSearchParams();
  const [days,setDays]=useState(params.get('days')==='14'?'14':'7');
  const [channel,setChannel]=useState(params.get('channel')||'');
  const history=params.get("mode")==="history";
  const {data,loading,error,refresh}=useApiResource(signal=>apiRequest<TrendReport>(
    '/api/analytics-v2/trends?days='+days+(history?'&mode=history':'')+(channel?'&channel='+channel:''),{signal}),[days,channel,history]);
  useEffect(()=>{
    if(data && !loading && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView({block:'center'});
  },[data,loading]);
  const rows=data?.rows??[];
  const lead=rows.find(r=>r.status==='rising')??rows.find(r=>r.highlighted);
  const count=(status:string)=>rows.filter(r=>r.status===status).length;
  const period=data?.period;
  if(period?.mode==='quick'){
    const videos=rows.flatMap(row=>row.videos.map(video=>({row,video})));
    const query=channel?'?channel='+channel:'';
    return <div className="av2-page trends6">
      <section className="av2-panel">
        <h2>Phân tích nhanh · {videos.length} video</h2>
        <p>{rows.filter(r=>r.findingId).length} nhóm đủ điều kiện cho Gemini. Lượt xem là tổng tích lũy của từng video, có thể khác tuổi và thời điểm đo.</p>
        {loading?<p>Đang cập nhật…</p>:error?<p role="alert">{error}</p>:!videos.length?<Link to={'/wf01'+query}>Thu thập số đo đầu tiên tại WF01</Link>:
        <div style={{overflowX:'auto'}}><table style={{width:'100%',textAlign:'left'}}>
          <thead><tr>{['Kênh và video','Chủ đề và nhóm','Lần đo gần nhất','Lượt xem','Thích','Bình luận','Thay đổi lượt xem'].map(h=><th key={h}>{h}</th>)}</tr></thead>
          <tbody>{videos.map(({row,video:v})=>{
            const m=v.latest;
            return <tr key={v.id} id={row.videos[0].id===v.id?row.findingId??undefined:undefined}>
              <td style={{maxWidth:320,padding:'16px 8px'}}><b>{row.scope.channelName}</b><br/><VideoLink title={v.title} url={v.url}/></td>
              <td>{row.topic&&row.scope.group?<>{row.topic}<br/>{row.scope.group}<br/><small>{v.topicSource==='gemini'?'Gemini · Tự động':'Đã xác nhận'}</small>{m?.views==null&&<p>Thiếu lượt xem · Đo lại tại WF01</p>}</>:<Link to={'/wf03?channel='+row.scope.channel+'&video='+v.id}>{row.topic?'Thiếu nhóm':'Thiếu nhãn'} · Mở video tại WF03</Link>}</td>
              <td>{m?.capturedAt?new Date(m.capturedAt).toLocaleString('vi-VN'):'—'}</td>
              {[m?.views,m?.likes,m?.comments].map((n,i)=><td key={i}>{n==null?'—':fmt(n)}</td>)}
              <td>{m?.delta!=null&&m.hours!=null?(m.delta>0?'+':'')+fmt(m.delta)+' trong '+fmt(m.hours,2)+' giờ':'Chưa đủ số đo'}</td>
            </tr>
          })}</tbody>
        </table></div>}
      </section>
      <AiNarrativeV2 stage={6} query={query||'?days=7'}/>
      <Link to={'/wf07'+query}>Xem cơ hội nội dung →</Link>
    </div>
  }
  return <div className="av2-page trends6">
    <PageHeader title="Xu hướng nội dung" subtitle="So sánh lượt xem công khai tăng thêm từ giờ 24 đến giờ 48 sau khi đăng." stepNumber={6}/>
    <DataSource data={data}/>
    {!history&&<AiNarrativeV2 stage={6} query={'?days='+days+(channel?'&channel='+channel:'')}/>}
    <section className="av2-panel">
      <div className="av2-filters">
        <label>Kênh<select value={channel} onChange={e=>setChannel(e.target.value)}>
          <option value="">Tất cả kênh</option>{data?.channels.map(([id,name])=><option key={id} value={id}>{name}</option>)}
        </select></label>
        <label>Độ dài mỗi kỳ<select value={days} onChange={e=>{setDays(e.target.value);setChannel('')}}>
          <option value="7">7 ngày</option><option value="14">14 ngày</option>
        </select></label>
        <button className="av2-refresh" onClick={refresh}>Làm mới</button>
        <Link className="av2-refresh" to={'/wf07?days='+days+(channel?'&channel='+channel:'')}>Xem cơ hội →</Link>
      </div>
      {period&&<p className="av2-explainer">Ngày đăng theo UTC · Kỳ trước từ {utc(period.previousStart)} · Kỳ này từ {utc(period.start)} đến trước {utc(period.endExclusive)}</p>}
    </section>
    {loading?<p>Đang đối chiếu…</p>:error?<p role="alert">{error}</p>:!rows.length?
      <p className="av2-empty">{data?.derivedMetricsAllowed?'Không có video trong kỳ đã chọn.':'Chưa mở phân tích trên dữ liệu thật.'}</p>:
      <>
        <section className="av2-summary">
          <article><span>Nhóm chủ đề nổi bật</span><strong>{rows.filter(r=>r.highlighted).length||'—'}</strong></article>
          <article><span>Đang tăng / giảm</span><strong>{rows.some(r=>r.growth!==null)?count('rising')+' / '+count('falling'):'—'}</strong></article>
          <article><span>Chưa đủ dữ liệu</span><strong>{count('insufficient')}</strong></article>
        </section>
        <section className="av2-panel">
          <div className="av2-toolbar"><h2>{lead ? lead.topic+' · '+(lead.status==='rising'?'Trung vị tăng '+fmt(lead.growth,1)+'%':'Có video vượt chuẩn hoặc đạt ngưỡng tăng lượt xem'):'Chưa có chủ đề nổi bật hoặc đang tăng'}</h2></div>
          <p className="av2-explainer rules6">So trung vị lượt xem tăng thêm của hai kỳ cùng kênh và nhóm. Thay đổi từ ±20% mới kết luận tăng hoặc giảm. Mỗi kỳ cần ít nhất 3 video đủ hai mốc và độ phủ 80%. Nổi bật khi có video kỳ này đạt 2× trung vị WF04 hoặc tăng ít nhất 50 lượt và 10% theo WF05. Lượt xem có thể gồm nhiều lần xem của cùng một người.</p>
          <div className="av2-scroll"><table><thead><tr><th>Chủ đề / kênh</th><th>Kỳ trước</th><th>Kỳ này</th><th>Xu hướng</th><th>Bằng chứng</th></tr></thead>
            <tbody>{rows.map(r=><tr id={r.findingId??undefined} key={JSON.stringify([r.topic,r.scope])}>
              <td><b>{r.topic??'Chưa phân loại'}</b>{r.highlighted&&<em>Nổi bật</em>}<small>{r.scope.channelName} · {r.scope.group??'Chưa có nhóm'} · 1 kênh</small></td>
              {[r.previous,r.current].map((c,i)=><td key={i}><b>{i?'Kỳ này':'Kỳ trước'} · {fmt(c.median)}</b><small>{c.count}/{c.total} video · {c.coverage===null?'Kỳ trống':fmt(c.coverage*100,1)+'%'}</small></td>)}
              <td><b className={r.status}>{states[r.status]}</b><small>{r.reason?reasons[r.reason]:fmt(r.growth,1)+'%'}</small></td>
              <td><details><summary>{r.videos.length} video</summary>
                {r.videos.map(v=><div key={v.id} className="proof6">
                  <VideoLink title={v.title} url={v.url}/><small>{v.current?'Kỳ này':'Kỳ trước'} · {utc(v.publishedAt)}</small>
                  {v.observations.map(m=><small key={m.metricId}>#{m.metricId} · {fmt(m.views)} lượt · {m.capturedAt}</small>)} {!v.pair&&'Thiếu cặp số đo hợp lệ'}
                  {v.outlier&&<small>{fmt(v.outlier.multiplier,2)}× · #{v.outlier.metricId} · trung vị {fmt(v.outlier.median)} · {v.outlier.samples.length} video</small>}
                  {v.signal&&<small>Tăng lượt xem đạt ngưỡng WF05</small>}
                </div>)}
              </details></td>
            </tr>)}</tbody></table></div>
        </section>
      </>}
  </div>;
}
