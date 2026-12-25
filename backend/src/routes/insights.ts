import {live,permits} from '../services/live-v2';
import {Router,type RequestHandler} from 'express';
import {timingSafeEqual} from 'node:crypto';
import type {PrismaClient} from '@prisma/client';
import {advance,liveSnapshot,demoSnapshot,type Stub} from '../services/insights';

export const serviceOnly:RequestHandler=(req,res,next)=>{
  const expected=Buffer.from(process.env.COLLECTION_SERVICE_TOKEN??'');
  const supplied=Buffer.from(req.get('x-workflow-token')??'');
  if(!expected.length||expected.length!==supplied.length||!timingSafeEqual(expected,supplied)){
    res.status(401).json({success:false});return;
  }
  next();
};
export function insightRoutes(db:PrismaClient,stub?:Stub){
  const router=Router();
  router.use('/internal',serviceOnly);
  router.get('/insights',async(req,res)=>{
    if(live()?!permits('derived'):process.env.ANALYTICS_V2_DEMO!=='true')return res.status(403).json({message:'Chưa mở phân tích trên dữ liệu thật.'});
    const {days='7',channel}=req.query;
    if(!['7','14'].includes(String(days))||typeof days!=='string'||(channel!==undefined&&(typeof channel!=='string'||!/^\d+$/.test(channel)||!Number.isSafeInteger(+channel)||+channel<1)))return res.sendStatus(400);
    if(live()){
      const data=await liveSnapshot(db,days==='7'?7:14,channel?Number(channel):undefined);
      return res.json({success:true,data:{...data,state:'TEMPLATE'}});
    }
    const data=demoSnapshot(days==='7'?7:14,channel?Number(channel):undefined,!!stub);
    const saved=stub?await db.insightSnapshot.findUnique({where:{key:data.key}}):null;
    const content=saved?.payload as typeof data | undefined;
    if(content && (content.source!=='synthetic'||!content.derivedMetricsAllowed||content.key!==data.key))return res.sendStatus(403);
    res.json({success:true,data:{...(content??data),state:saved?.state??'TEMPLATE',narrative:saved?.narrative??null}});
  });
  router.post('/internal/steps/:stage',async(req,res)=>{
    if(live()?!permits('derived'):process.env.ANALYTICS_V2_DEMO!=='true')return res.sendStatus(403);
    if(live())return res.sendStatus(403);
    const stage=Number(req.params.stage);
    if(![6,7,8,9,10].includes(stage))return res.sendStatus(400);
    let data:ReturnType<typeof demoSnapshot>;
    if(stage===6) data=demoSnapshot(7,undefined,!!stub);
    else {
      if(typeof req.body?.key!=='string'||req.body.stage!==stage-1)return res.sendStatus(409);
      const record=await db.insightSnapshot.findUnique({where:{key:req.body.key}});
      if(!record)return res.sendStatus(409);
      data=record.payload as unknown as typeof data;
      if(data.key!==record.key||data.source!=='synthetic'||!data.derivedMetricsAllowed||data.config.schema!==1)return res.sendStatus(403);
    }
    const saved=await advance(db,data,stage,stub);
    if(!saved)return res.sendStatus(409);
    res.json({key:data.key,stage,state:saved.state,source:data.source,derivedMetricsAllowed:true,
      result:[data.rows,data.opportunities,data.risks,data.tasks,saved.payload][stage-6]});
  });
  return router;
}
