// Standalone preview: synthetic analytics, no DB, no production proxy or workflow calls.
const express = require('express');
const path = require('node:path');
process.env.ANALYTICS_V2_DEMO = 'true';
const {createAnalyticsV2Router} = require('../dist/routes/analytics-v2');
const app = express();app.use(express.json());
const forbiddenDatabase = new Proxy({}, {get(){throw Error('Preview cannot access database');}});
app.use('/api/analytics-v2/internal',(_req,res)=>res.sendStatus(403));
app.use('/api/analytics-v2',createAnalyticsV2Router(forbiddenDatabase));
app.get('/api/auth/session',(req,res)=>res.json({success:true,data:{username:'Demo',role:'viewer'}}));
app.get('/health',(req,res)=>res.json({success:true,service:'synthetic-preview'}));
app.use('/api',(req,res)=>res.json({success:true,data:[]}));
app.use(express.static(path.resolve(__dirname,'../../frontend/dist')));
app.get('/{*path}',(req,res)=>res.sendFile(path.resolve(__dirname,'../../frontend/dist/index.html')));
app.listen(5185,'127.0.0.1',()=>console.log('Synthetic preview ready at localhost:5185. Production access disabled.'));
