import {liveAccess} from './routes/live-access';
import {live} from './services/live-v2';
import express from 'express';
import collectionRoutes from './routes/collection-runs';
import analyticsV2Routes from './routes/analytics-v2';
import cors from 'cors';
import dotenv from 'dotenv';
import healthRoutes from './routes/health';
import competitorRoutes from './routes/competitors';
import socialContentRoutes from './routes/social-contents';
import socialMetricRoutes from './routes/social-metrics';
import aiAnalysisRoutes from './routes/ai-analyses';
import performanceDataRoutes from './routes/performance-data';
import performanceAnalysesRoutes from './routes/performance-analyses';
import monitoringDataRoutes from './routes/monitoring-data';
import monitoringAlertsRoutes from './routes/monitoring-alerts';
import workflowRunRoutes from './routes/workflow-runs';
import authRoutes from './routes/auth';
import session from 'express-session';
import connectPgSimple from 'connect-pg-simple';
import { Pool } from 'pg';
import trendRoutes from './routes/trends';
import opportunityRoutes from './routes/opportunities';
import riskRoutes from './routes/risks';
import strategyRoutes from './routes/strategies';
import reportRoutes from './routes/reports';
import notificationRoutes from './routes/notifications';
import { aiV2Routes } from './routes/ai-v2';
import { prisma } from './prisma/client';

dotenv.config();

const app = express();
app.set('trust proxy', 1);
app.use(cors());
app.use(express.json());
const PgSession = connectPgSimple(session);
const sessionPool = new Pool({ connectionString: process.env.DATABASE_URL, ...(live()?{connectionTimeoutMillis:5000}:{}) });
if(live())sessionPool.on('error',error=>console.error('V2 session pool',error.name));
app.use(session({
  name: live()?'aca.v2.sid':'aca.sid',
  secret: process.env.SESSION_SECRET || 'missing-session-secret-that-will-not-authenticate',
  resave: false,
  saveUninitialized: false,
  rolling: true,
  store: new PgSession({ pool: sessionPool, tableName: 'auth_sessions', createTableIfMissing: true }),
  cookie: {
    httpOnly: true,
    sameSite: 'lax',
    secure: 'auto',
    maxAge: 8 * 60 * 60 * 1000,
    path: '/',
  },
}));

app.get('/', (_req, res) => {
  res.json({
    service: 'Lowcode Nocode Backend API',
    status: 'running',
    endpoints: [
      { path: '/health', description: 'Kiểm tra trạng thái backend' },
      { path: '/api/competitors', description: 'Quản lý đối thủ cạnh tranh' },
      { path: '/api/social-contents', description: 'Quản lý nội dung mạng xã hội' },
      { path: '/api/social-metrics', description: 'Thống kê mạng xã hội' },
      { path: '/api/ai-analyses', description: 'Phân tích AI' },
      { path: '/api/performance-data', description: 'Dữ liệu hiệu suất' },
      { path: '/api/performance-analyses', description: 'Phân tích hiệu suất' },
      { path: '/api/monitoring-data', description: 'Dữ liệu giám sát' },
      { path: '/api/monitoring-alerts', description: 'Cảnh báo giám sát' },
      { path: '/api/auth', description: 'Xác thực người dùng' },
      { path: '/api/workflows', description: 'Chạy workflow' },
      { path: '/api/trends', description: 'Xu hướng' },
      { path: '/api/opportunities', description: 'Cơ hội' },
      { path: '/api/risks', description: 'Rủi ro' },
      { path: '/api/strategies', description: 'Chiến lược' },
      { path: '/api/reports', description: 'Báo cáo' },
      { path: '/api/notifications', description: 'Thông báo hệ thống' }
    ]
  });
});

if(live())app.use('/api',liveAccess());
app.use('/api/collection-runs', collectionRoutes);
app.use('/api/analytics-v2', analyticsV2Routes);
app.use('/api/ai-v2', aiV2Routes(prisma));
app.use('/health', healthRoutes);
app.use('/api/competitors', competitorRoutes);
app.use('/api/social-contents', socialContentRoutes);
app.use('/api/social-metrics', socialMetricRoutes);
app.use('/api/ai-analyses', aiAnalysisRoutes);
app.use('/api/performance-data', performanceDataRoutes);
app.use('/api/performance-analyses', performanceAnalysesRoutes);
app.use('/api/monitoring-data', monitoringDataRoutes);
app.use('/api/monitoring-alerts', monitoringAlertsRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/workflows', workflowRunRoutes);
app.use('/api/trends', trendRoutes);
app.use('/api/opportunities', opportunityRoutes);
app.use('/api/risks', riskRoutes);
app.use('/api/strategies', strategyRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/notifications', notificationRoutes);

// Error handler
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  if(live()){
    const code=/^[A-Z0-9_]{3,32}$/.test(String(err?.code))?String(err.code):'SERVER_ERROR';
    console.error('V2',req.method,req.path,code);
    const db=/^(P10|08|53|57P|ECONN|ENOTFOUND)/.test(code);
    return res.status(db?503:500).json({success:false,code,message:db?'Không kết nối được PostgreSQL V2 ('+code+').':'Lỗi xử lý '+req.path+' ('+code+').'});
  }
  console.error(err);
  res.status(500).json({ success: false, message: 'Unexpected server error', error: err.message });
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`Server is running on port ${PORT}`);
});
