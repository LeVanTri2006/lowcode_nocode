if(process.env.DATABASE_URL!=='postgresql://postgres:wf01-test-only@127.0.0.1:55439/postgres')throw Error('Test database only');
const express=require('express');const app=express();app.use(express.json());
app.use('/api/collection-runs',require('../dist/routes/collection-runs').default);
let injected=false;
app.get('/mock/:resource',(req,res)=>{
 if(req.params.resource==='videos' && !injected){injected=true;return res.status(503).json({error:'mock transient'});}
 const start=Number(req.query.pageToken||0),size=Number(req.query.maxResults||50);
 if(req.params.resource==='channels')return res.json({items:[{id:'UC-test',contentDetails:{relatedPlaylists:{uploads:'uploads-test'}}}]});
 if(req.params.resource==='playlistItems')return res.json({items:Array.from({length:Math.min(size,120-start)},(_,i)=>({contentDetails:{videoId:String(start+i).padStart(11,'0')}})),...(start+size<120?{nextPageToken:String(start+size)}:{})});
 const ids=String(req.query.id).split(',');if(ids.length>50)return res.status(400).json({error:'Too many IDs'});
 res.json({items:ids.map(id=>({id,snippet:{channelId:'UC-test',title:'Runtime mock',publishedAt:'2026-12-01T00:00:00Z'},statistics:{viewCount:'123',likeCount:'0',commentCount:'0'}}))});
});
app.use((err,req,res,next)=>res.status(500).json({success:false,message:err.message}));app.listen(55440,'127.0.0.1',()=>console.log('Mock test server ready on loopback 55440'));
