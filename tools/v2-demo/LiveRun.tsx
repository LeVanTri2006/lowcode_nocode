import {Activity,ChevronRight,Play,X,History,CheckCircle2,AlertCircle} from "lucide-react";
import {Link,useSearchParams} from "react-router-dom";
import {useRef} from "react";
import "./Live.css";
import {useEffect,useState} from 'react';
import {useLocation} from 'react-router-dom';
import {apiRequest} from '../../services/api/client';
import {useAuth} from '../../hooks/useAuth';

type Schedule={enabled:boolean;status:string;next:string|null};
const scheduleLabels:Record<string,string>={NOT_DUE:'Chưa có video đến hạn',BUSY:'Đang có đợt thu thập khác',PARTIAL:'Một số kênh đã hết lượt',ON:'Chờ kiểm tra',OFF:'Đã tắt',CHECKING:'Đang kiểm tra',IDLE:'Không có video mới',SENT:'Đã gửi n8n',ERROR:'Không gửi được, kiểm tra kết nối',QUOTA:'Không đủ lượt cho cả nhóm'};
type Status={
  server?:{reports:{id:number;title:string}[];alerts:number;dispatches:{workflowName:string;status:string;startedAt:string}[]};
  schedule?:Schedule;measurementSchedule?:Schedule;strategySchedule?:Schedule;
  channel:string;localWeb:boolean;derived:boolean;ai:boolean;
  runs:{status:string;stats:{metrics:number}}|null;
  channels:{id:number;name:string;channelId:string}[];
  metrics:{competitorId:number;nextMetricAt:string|null;_count:{socialMetrics:number}}[];
  manual:{competitorId:number;key:string;id:number;title:string;topic?:string;group?:string;state:string}[];
  jobs:{workflow:string;state:string;promptVersion:string;key:string}[];
  usage:{configured:{youtube:boolean;gemini:boolean};caps:Record<string,number>;rows:{workflow:string;executionId:string;scope?:string;reason?:string;state:string;http?:number;retry?:boolean;key?:string}[]}|null;
};
import {createContext} from 'react';
export const LiveData=createContext<Status|undefined>(undefined);
export const Access=createContext<string>('Đang kiểm tra quyền LIVE…');
export function DemoRun({children}:{children:React.ReactNode}){
  const {pathname,search}=useLocation(),{user}=useAuth();
  const [data,setData]=useState<Status>(),[message,setMessage]=useState(''),[busy,setBusy]=useState(false);
  const [,setParams]=useSearchParams();
  const channel=Number(new URLSearchParams(search).get('channel'))||undefined;
  const metrics=data?.metrics.filter(v=>!channel||v.competitorId===channel)??[];
  const code=pathname.slice(1),params=new URLSearchParams(search);
  useEffect(()=>{
    setMessage('');
    if(!user)return;
    let active=true;
    const read=()=>apiRequest<Status>('/api/live/status').then(x=>{if(active)setData(x)})
      .catch(e=>{if(active){setData(undefined);setMessage(e.message)}});
    void read();
    const timer=setInterval(read,5000);
    return ()=>{active=false;clearInterval(timer)};
  },[user,code]);
  useEffect(()=>{setMessage('')},[channel]);
  async function toggleSchedule(){
    const isStrategy=step===6;
    const measure=!isStrategy&&step!==3;
    const field=isStrategy?'strategySchedule':measure?'measurementSchedule':'schedule';
    const endpoint=isStrategy?'/api/live/strategy-schedule':measure?'/api/live/measurements':'/api/live/schedule';
    setBusy(true);
    try{
      const schedule=await apiRequest<Schedule>(endpoint,{method:'POST',body:{enabled:!data?.[field]?.enabled}});
      setData(old=>old?{...old,[field]:schedule}:old);
      setMessage(schedule.enabled?(isStrategy?'Đã bật lịch 6 giờ cho chuỗi WF06 → WF10.':'Đã bật lịch 3 giờ cho tất cả kênh.'):'Đã tắt lịch. Lượt đang chạy vẫn tiếp tục.');
    }catch(e){setMessage(e instanceof Error?e.message:'Không lưu được lịch')}
    finally{setBusy(false)}
  }
  async function run(){
    setBusy(true);
    try{
      const result=await apiRequest<{status:string;summary?:string}>('/api/workflows/'+code+'/run',{method:'POST',body:{channel}});
      setMessage(result.summary??(result.status==='no_work'?'Chưa có số liệu để chạy.':'n8n đã tiếp nhận yêu cầu. Theo dõi nhật ký chạy.'));
    }catch(e){setMessage(e instanceof Error?e.message:'Gửi thất bại')}
    finally{setBusy(false)}
  }
  const rows=data?.usage?.rows??[];
  const scopeLabel=(row:typeof rows[number])=>{
    const scope=row.scope??(['WF01','WF03'].includes(row.workflow)?data?.channel:'all');
    if(scope?.startsWith('all-'))return scope.slice(4).split('-').map(id=>data?.channels.find(c=>String(c.id)===id)?.name??'Kênh #'+id).join(' + ');
    return data?.channels.find(c=>c.channelId===scope||'channel-'+c.id===scope)?.name??(scope==='all'?'Tất cả kênh':scope);
  };
  const dialog=useRef<HTMLDialogElement>(null);
  const step=Number(code.slice(2));
  const titles=['','Thu thập video','Kiểm tra dữ liệu','Phân loại nội dung','Hiệu suất video','Giám sát tăng trưởng','Xu hướng nội dung','Cơ hội nội dung','Rủi ro cạnh tranh','Kế hoạch hành động','Báo cáo tổng hợp'];
  const hints=['','Thêm kênh YouTube và chọn thời điểm thu thập tối đa 5 video mỗi kênh.','Đối chiếu thông tin video và số liệu thu được sau mỗi lần chạy WF01.','Phân tích nhanh tự dùng nhãn Gemini hợp lệ. Bạn có thể sửa từng nhãn.','So sánh từng video với các video cùng nhóm và cùng mốc tuổi.','Theo dõi thay đổi giữa các lần đo và kiểm tra cảnh báo.','Phân tích số đo mới nhất hoặc xem lịch sử theo kỳ.','Chọn chủ đề để thử nghiệm dựa trên bằng chứng từ WF06.','Xác định tín hiệu cần theo dõi và mức độ ưu tiên.','Sắp xếp việc cần làm theo mức ưu tiên và thời hạn.','Kiểm tra kết luận và bằng chứng trước khi xuất PDF.'];
  const next=metrics.map(v=>v.nextMetricAt).filter(Boolean).sort()[0];
  const blocked=!data?'Đang kiểm tra kết nối…':!data.derived?'Chưa xác nhận quyền phân tích dữ liệu YouTube.':!data.ai?'Chưa xác nhận quyền gửi dữ liệu sang Gemini.':!data.usage?'Gateway chưa phản hồi.':!metrics.length?'Cần thu thập video ở WF01 trước.':'';
  const action=['','','','','Tính hiệu suất','Kiểm tra biến động',data?.server?'Chạy WF06 → WF09':'Chạy WF06 → WF10'][step];
  const history=step===6&&params.get('mode')==='history';
  const wrongPeriod=step===6&&!history&&((params.get('days')??'7')!=='7');
  const reason=history?'':wrongPeriod?'Chọn Phân tích nhanh để chạy chuỗi.':step===3||step>=6?blocked:action&&!data?.derived?'Chưa mở phân tích dữ liệu.':'';
  const waiting=data?.manual?.filter(v=>(!channel||v.competitorId===channel)&&v.state!=='MANUAL_REVIEWED').length??0;
  const providers=step===3||step>=6?[['youtube','YouTube'],['gemini','Gemini']] as const:[['youtube','YouTube']] as const;
  const selected=data?.channels.find(c=>c.id===channel);
  const ids=[...new Set(metrics.map(v=>v.competitorId))].sort((a,b)=>a-b);
  const scope=channel?'channel-'+channel:ids.length>1?'all-'+ids.join('-'):'all';
  const currentCall=rows.filter(r=>r.workflow===code.toUpperCase()&&(step===3?
    (!channel||(r.scope??data?.channel)===selected?.channelId):(r.scope??'all')===scope)).at(-1);
  function connection(key:'youtube'|'gemini'){
    if(!data?.usage)return 'Đang kiểm tra';
    if(key==='gemini'&&!data.ai)return 'Chưa mở';
    if(!data.usage.configured[key])return 'Thiếu khóa';
    const call=key==='gemini'?currentCall:rows.filter(r=>r.workflow==='WF01'&&(!channel||(r.scope??data.channel)===selected?.channelId)).at(-1);
    if(!call&&key==='gemini')return 'Chưa gọi';
    if(call?.http&&call.http>=400)return call.workflow+' · HTTP '+call.http;
    if(call?.http===200&&call.state!=='RECEIVED')return 'Có lỗi';
    return !call?'Đã cấu hình':call.state==='RESERVED'?'Đang chờ':call.http===200?'Đã phản hồi':'Có lỗi';
  }
  return <LiveData.Provider value={data}><Access.Provider value={blocked}>
    <div className="studio">
      <section data-live className="studio-head">
        <div className="studio-row">
          <div className="studio-meta"><b>{code.toUpperCase()}</b><span>Bước {step} / 10</span><span>{data?.server?'VPS · Lịch tự động':'Chạy thủ công'}</span></div>
          <button className="studio-log" onClick={()=>dialog.current?.showModal()}><Activity size={16}/>Nhật ký chạy<ChevronRight size={15}/></button>
        </div>
        <div className="studio-row">
          <div><h1>{titles[step]}</h1><p>{hints[step]}</p></div>
          {action&&!history&&<button className="btn btn-primary" data-live-run={code} disabled={busy||!!reason} onClick={run}><Play size={15}/>{busy?'Đang gửi…':action}</button>}
        </div>
        <div className="studio-summary">
          {providers.map(([key,name])=><span key={key} title={connection(key)}><i data-state={connection(key)}/>{name} · {connection(key)}</span>)}
          {data&&<span>{metrics.length} video</span>}
          {data?.localWeb&&<label className="scope-picker">Phạm vi
            <select value={channel??''} disabled={busy} onChange={e=>{
              const q=new URLSearchParams(params);
              if(e.target.value)q.set('channel',e.target.value);else q.delete('channel');
              setParams(q);setMessage('');
            }}>
              <option value="">Tất cả kênh ({data.channels.length})</option>
              {data.channels.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>}
          {step===3&&waiting>0&&<strong>{waiting} cần nhập nhãn</strong>}
          {step===1&&data?.runs&&<span>Đợt gần nhất · {data.runs.status==='COMPLETED'?'Đã thu thập':data.runs.status} · {data.runs.stats?.metrics??0} mẫu mới</span>}
          {step>=7&&<Link to={"/wf06"+search}>Xem xu hướng ở WF06</Link>}
        </div>
        {[1,4,5].includes(step)&&data?.measurementSchedule&&<section className="studio-row studio-notice">
          <div><b>Đánh giá ngắn hạn · Mỗi 3 giờ · Tất cả kênh</b>
          <p>{scheduleLabels[data.measurementSchedule.status]}{data.measurementSchedule.next?' · Kiểm tra tiếp '+new Date(data.measurementSchedule.next).toLocaleString('vi-VN'):''}</p>
          <p>WF01 đo lại video đến hạn, WF02 lưu, sau đó chạy WF04 và WF05. Dùng quota YouTube. {data.server?'Kênh mới được thu thập trong đợt kế tiếp.':'Hãy thu thập lần đầu thủ công.'}</p></div>
          <button className="studio-log" disabled={busy||(!data.measurementSchedule.enabled&&!data.derived)} onClick={toggleSchedule}>{data.measurementSchedule.enabled?'Tắt lịch đo':'Bật đo mỗi 3 giờ'}</button>
        </section>}
        {data?.server&&<>
          <p>WF06–09 mỗi 6 giờ từ 00:30 · Báo cáo PDF lúc 07:00 · Giờ Việt Nam</p>
          {data.server.alerts>0&&<p role="alert" className="studio-warning"><Link to="/wf05">{data.server.alerts} cảnh báo mức cao trong 24 giờ qua · Xem WF05</Link></p>}
          {step===10&&<section className="studio-notice"><b>Báo cáo PDF đã lưu</b>
            {data.server.reports.length?data.server.reports.map(r=><p key={r.id}><a href={'/api/live/pdf/'+r.id}>Tải {r.title} ↓</a></p>):<p>Chờ WF09 và WF10 hoàn thành để tạo báo cáo.</p>}
          </section>}
        </>}
        {step===3&&data?.schedule&&<section className="studio-row studio-notice">
          <div><b>WF03 tự động · Mỗi 3 giờ · Tất cả kênh</b>
          <p>{scheduleLabels[data.schedule.status]}{data.schedule.next?' · Lần kiểm tra tiếp theo '+new Date(data.schedule.next).toLocaleString('vi-VN'):''}</p>
          <p>Chỉ gửi tiêu đề và mô tả mới hoặc thay đổi đến Gemini. Có tính quota. Lịch vẫn chạy khi đóng web.</p></div>
          <button className="studio-log" disabled={busy||(!data.schedule.enabled&&!data.ai)} onClick={toggleSchedule}>{data.schedule.enabled?'Tắt lịch':'Bật lịch mỗi 3 giờ'}</button>
        </section>}
        {step===6&&data?.strategySchedule&&!data?.server&&<section className="studio-row studio-notice">
          <div><b>WF06 → WF10 tự động · Mỗi 6 giờ · Tất cả kênh</b>
          <p>{scheduleLabels[data.strategySchedule.status]}{data.strategySchedule.next?' · Lần kiểm tra tiếp theo '+new Date(data.strategySchedule.next).toLocaleString('vi-VN'):''}</p>
          <p>Tự động chạy chuỗi phân tích chiến lược Gemini WF06 → WF10 mỗi 6 giờ khi có dữ liệu mới (bỏ qua nếu kết quả đã mới nhất). Lịch vẫn chạy khi đóng web.</p></div>
          <button className="studio-log" disabled={busy||(!data.strategySchedule.enabled&&!data.ai)} onClick={toggleSchedule}>{data.strategySchedule.enabled?'Tắt lịch 6 giờ':'Bật lịch mỗi 6 giờ'}</button>
        </section>}
        {step===3&&data?.jobs.some(j=>j.workflow==='WF03'&&j.state==='PROCESSING')&&<p role="status" className="studio-notice">Gemini đang phân tích. Kết quả sẽ tự cập nhật.</p>}
        {next&&[1,4,5,6].includes(step)&&<p>Lần đo tiếp theo từ {new Date(next).toLocaleString('vi-VN')} tại <Link to={"/wf01"+search}>WF01</Link>.</p>}
        {metrics.length>0&&[1,4,5,6].includes(step)&&<p>Lịch sử · {metrics.filter(v=>v._count.socialMetrics>=2).length}/{metrics.length} video đã đo ít nhất hai lần. Mỗi lần thu thập tại WF01 sẽ lưu thêm số đo hợp lệ.</p>}
        {step===6&&data?.localWeb&&<div className="studio-summary">
          <Link className="studio-log" to={'/wf06'+(channel?'?channel='+channel:'')}>Phân tích nhanh</Link>
          <Link className="studio-log" to={'/wf06?mode=history'+(channel?'&channel='+channel:'')}>So sánh theo kỳ</Link>
        </div>}
        {step===6&&(history||!data?.localWeb)&&<p>Để so sánh tăng trưởng cần ít nhất 3 video mỗi kỳ có số đo lúc 24 và 48 giờ. Mỗi kỳ cần độ phủ ít nhất 80%.</p>}
        {step>=6&&currentCall?.state==='HTTP_400'&&<p className="studio-warning" role="alert">
          Google từ chối yêu cầu {currentCall.workflow} #{currentCall.executionId} (HTTP 400{currentCall.reason?' · '+currentCall.reason:''}).
          {currentCall.retry?' Đã dùng lượt thử lại.':' Giữ nguyên dữ liệu và phạm vi, bấm nút chạy tại WF06 để thử lại một lần.'}
        </p>}
        {reason&&<p className="studio-warning" role="alert">{reason}</p>}
        {message&&<p className="studio-notice" role="status">{message}</p>}
        <dialog ref={dialog} aria-labelledby="log-title" className="studio-dialog">
          <div className="studio-row"><h2 id="log-title"><History size={19}/> Nhật ký chạy</h2><button className="studio-log" aria-label="Đóng nhật ký" onClick={()=>dialog.current?.close()}><X size={18}/></button></div>
          {data&&<>
            <h3>Kênh đã thêm ({data.channels.length})</h3>
            {data.channels.map(c=><p key={c.id}><a href={'https://www.youtube.com/channel/'+c.channelId} target="_blank" rel="noreferrer">{c.name}</a> · {data.metrics.filter(m=>m.competitorId===c.id).length} video</p>)}
            <p>Mỗi dòng bên dưới ghi phạm vi của lần gọi. Một lần gọi có thể gồm nhiều kênh.</p>
            {data.server&&<><p>Hạn mức nội bộ theo ngày · Đặt lại 00:00 giờ Việt Nam</p>
            {data.server.dispatches.map(d=><p key={d.startedAt+d.workflowName}>{d.workflowName} · {d.status} · {new Date(d.startedAt).toLocaleString('vi-VN')}</p>)}</>}
            {!data.server&&data.localWeb&&<p>Chế độ cục bộ · Chưa xác minh quyền Google.</p>}
            <h3>Lượt gọi API</h3>
            {data.usage?Object.entries(data.usage.caps).map(([wf,cap])=>{
              const used=rows.filter(r=>r.workflow===wf&&!r.retry&&r.state==='RESERVED').length;
              const total=cap*(wf==='WF01'||wf==='WF03'?Math.max(data.channels.length,1):Math.max(1,new Set(rows.filter(r=>r.workflow===wf).map(r=>r.scope??'all')).size));
              return <div className="studio-meter" key={wf}>{wf}<progress max={total} value={used}/>{used}/{total}</div>
            }):<p>Không đọc được hạn mức.</p>}
            <p>{data.server?'Mỗi ngày mỗi kênh có 12 yêu cầu YouTube và 10 lượt WF03. Mỗi phạm vi có 4 lượt mỗi bước WF06–09 và 1 lượt WF10.':'WF03 · Mỗi kênh có 1 lượt thử lại. WF06–WF10 có 1 lượt mỗi bước cho từng phạm vi.'}</p>
            <h3>Phản hồi gần nhất</h3>
            {!rows.length&&<p>Chưa có yêu cầu.</p>}
            {rows.slice().reverse().map((r,i)=><div key={i} className="studio-event"><b>{r.workflow}{r.retry?' · Thử lại':''} · #{r.executionId}</b><span>{scopeLabel(r)}</span><span>{r.http?'HTTP '+r.http+(r.reason?' · '+r.reason:''):r.state}</span><span>{data.jobs.find(j=>j.key===r.key)?.state}</span></div>)}
            <h3>Kết quả kiểm tra AI</h3>
            {data.jobs.map(j=><div className="studio-event" key={j.key}>{j.state==='READY'?<CheckCircle2 size={16}/>:<AlertCircle size={16}/>}<span>{j.workflow} · {j.promptVersion} · {j.key.slice(0,10)}</span><b>{j.state}</b></div>)}
          </>}
        </dialog>
      </section>
      <div key={step===6?search:channel??"all"}>{children}</div>
    </div>
  </Access.Provider></LiveData.Provider>;
}
