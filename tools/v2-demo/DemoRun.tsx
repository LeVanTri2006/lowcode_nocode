import {useEffect, useState} from 'react';
import {useLocation} from 'react-router-dom';
import {apiRequest} from '../../services/api/client';
import {useAuth} from '../../hooks/useAuth';

export function DemoRun() {
  const {pathname,search}=useLocation();
  const {user}=useAuth();
  const code=pathname.slice(1);
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const stage=Number(code.slice(2));
  const params=new URLSearchParams(search);
  const defaultScope=!params.has('channel') && (params.get('days')??'7')==='7';
  useEffect(()=>{
    setMessage('');
    if(!user || !['wf01','wf02'].includes(code))return;
    let active=true;
    const read=()=>apiRequest<{status:string;stats:{metrics:number}}|null>('/api/workflows/demo/latest')
      .then(row=>{if(active&&row)setMessage('Batch gần nhất · '+row.status+' · '+row.stats.metrics+' mẫu chỉ số')})
      .catch(()=>{if(active)setMessage('Không đọc được trạng thái batch')});
    void read();
    const timer=setInterval(read,3000);
    return ()=>{active=false;clearInterval(timer)};
  },[code,user]);
  const run=async()=>{
    setBusy(true);
    try{
      await apiRequest('/api/workflows/'+code+'/run',{method:'POST'});
      setMessage(stage>=6?'Đã tiếp nhận. Đợi chuỗi hoàn tất rồi tải lại trang để xem kết quả.':'Đã nhận phản hồi từ n8n. Xem chi tiết trong Executions.');
    }catch(e){setMessage(e instanceof Error?e.message:'Gửi thất bại')}
    finally{setBusy(false)}
  };
  return <aside className="demo-controls" style={{background:'#e0f2fe',color:'#12456d',padding:12,borderRadius:10,marginBottom:12}}>
    <style>{'@media print {.demo-controls{display:none}}'}</style>
    <strong>DEMO V2 · Dữ liệu mô phỏng</strong> · {stage>=4?'Bộ phân tích mẫu riêng, AI giả lập.':'Chỉ dùng kênh mẫu. Không gọi YouTube hoặc Gemini thật.'}
    {user?.role==='operator' && /^wf(0[4-9]|10)$/.test(code) &&
      (stage<6||defaultScope ? <button type="button" data-demo-run={code} className="btn btn-primary" disabled={busy} onClick={run}>
        Chạy {code.toUpperCase()}{stage>=6&&stage<10?' → WF10':''}
      </button> : <span>Chọn tất cả kênh và kỳ 7 ngày để chạy AI mẫu.</span>)}
    <div role="status">{message}</div>
  </aside>;
}
