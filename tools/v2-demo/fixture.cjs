// Synthetic responses only. No external client, API key or URL forwarding.
const http=require('node:http'),{createHash}=require('node:crypto');
const videos=new Map();
function youtube(url){
  const id=url.searchParams.get('id');
  if(url.pathname==='/youtube/channels' && /^UC[\w-]{22}$/.test(id))
    return {items:[{id,contentDetails:{relatedPlaylists:{uploads:'list-'+id}}}]};
  if(url.pathname==='/youtube/playlistItems'){
    const channelId=url.searchParams.get('playlistId').slice(5);
    if(!/^UC[\w-]{22}$/.test(channelId))throw Error();
    return {items:['Camera','Pin','Laptop'].map((topic,i)=>{
      const videoId=createHash('sha256').update(channelId+topic).digest('hex').slice(0,11);
      videos.set(videoId,{id:videoId,snippet:{channelId,title:topic+' · Video mô phỏng '+(i+1),
        description:'Video thử nghiệm thiết bị trong phòng, dữ liệu mô phỏng.',
        publishedAt:'2026-12-01T00:00:00Z'},statistics:{viewCount:String(300+i*200),likeCount:'18',commentCount:'5'},contentDetails:{duration:'PT10M'}});
      return {contentDetails:{videoId}};
    })};
  }
  if(url.pathname==='/youtube/videos')return {items:id.split(',').map(x=>videos.get(x)).filter(Boolean)};
  throw Error();
}
function ai(wf,input){
  const data=JSON.parse(input.body.contents[0].parts[0].text.split('\n').at(-1));
  if(!/^WF(03|0[6-9]|10)$/.test(wf)||wf!==(data.workflow||'WF03'))throw Error();
  const f=data.facts?.[0];
  if(['WF06','WF09','WF10'].includes(wf)&&input.body.generationConfig.responseJsonSchema?.properties.entries.minItems!==1)throw Error();
  const value=wf==='WF03'?{topic:data.title.split(' · ')[0],category:'Công nghệ',content_type:'Đánh giá',sentiment:'Trung tính',keywords:['thiết bị'],summary:'Đánh giá thiết bị mẫu',target_audience:'Người xem',key_message:'Kiểm tra thiết bị'}:
    wf==='WF10'&&!data.phrases?{schemaVersion:1,executiveSummary:{headline:'Báo cáo tổng hợp thử nghiệm',overview:'Tổng quan dữ liệu quan sát từ kênh đối thủ.',highlights:['Ghi nhận bằng chứng đầu tiên từ dữ liệu thật.','Cần tiếp tục theo dõi ở các kỳ đo tiếp theo.'],recommendation:'Ưu tiên thử nghiệm chủ đề có dữ liệu rõ nhất.',dataLimitations:'Dữ liệu thử nghiệm trong phạm vi hiện có.'},entries:[{factId:f.factId,findingId:f.findingId,text:'Nhấn mạnh bằng chứng cốt lõi trong báo cáo.'}]}:
    wf==='WF07'&&!data.phrases?{schemaVersion:1,entries:[{factId:f.factId,findingId:f.findingId,title:'Ý tưởng cạnh tranh',angle:'Góc tiếp cận khác biệt.',format:'Đánh giá thực tế',text:'Tóm tắt cơ hội từ video nguồn.'}]}:
    wf==='WF09'&&!data.phrases?{schemaVersion:1,entries:[{factId:f.factId,findingId:f.findingId,actionTitle:'Hành động ưu tiên',hook:'Câu mở đầu thu hút.',steps:['Bước 1','Bước 2'],kpiCheck:'Kiểm tra lượt xem sau 24h-48h.',text:'Tóm tắt hành động.'}]}:
    {schemaVersion:1,entries:[{factId:f.factId,findingId:f.findingId,text:data.phrases[0]}]};
  return {finishReason:'STOP',content:{role:'model',parts:[{text:JSON.stringify(value)}]}};
}
if(require.main===module)http.createServer(async(req,res)=>{
  res.setHeader('Content-Type','application/json');
  if(req.url==='/health')return res.end('{}');
  if(!process.env.LAB_TOKEN||req.headers['x-workflow-token']!==process.env.LAB_TOKEN){res.writeHead(401);return res.end('{}')}
  try{
    req.setEncoding('utf8');
    let body='';
    for await(const chunk of req){body+=chunk;if(body.length>100000)throw Error()}
    res.end(JSON.stringify(req.method==='GET'?youtube(new URL(req.url,'http://fixture')):ai(req.url.slice(1),JSON.parse(body))));
  }catch{res.writeHead(400);res.end('{}')}
}).listen(8080);
module.exports={youtube,ai};
