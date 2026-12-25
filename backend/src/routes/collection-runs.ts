import { Router } from 'express';
import { timingSafeEqual } from 'node:crypto';
import { prisma } from '../prisma/client';
import { collectionService, CollectionError } from '../services/collection';

const router = Router();
const service = collectionService(prisma);
router.use((req, res, next) => {
  const expected = process.env.COLLECTION_SERVICE_TOKEN;
  const received = req.get('x-workflow-token');
  if (!expected || !received || Buffer.byteLength(expected) !== Buffer.byteLength(received) || !timingSafeEqual(Buffer.from(expected), Buffer.from(received))) {
    res.status(401).json({ success: false, message: 'Collection service authentication required' });
    return;
  }
  next();
});
router.post('/', async (req, res, next) => {
  try { res.json({ success: true, data: await service.begin(req.body) }); } catch (error) { next(error); }
});
router.get('/:id/next', async (req, res, next) => {
  try { res.json({ success: true, data: await service.next(String(req.params.id)) }); } catch (error) { next(error); }
});
router.post('/:id/wf02', async (req, res, next) => {
  try { res.json({ success: true, data: await service.consume(String(req.params.id), req.body) }); } catch (error) { next(error); }
});
router.post('/:id/pause', async (req, res, next) => {
  try {
    const status = req.body.reason === 'quota' ? 'PAUSED_QUOTA' : 'PAUSED_ERROR';
    // Checkpoint data contains no error body or credential material.
    const updated = await prisma.collectionRun.updateMany({ where: { id: String(req.params.id), status: 'RUNNING' }, data: { status } });
    res.json({ success: true, data: { paused: updated.count === 1 } });
  } catch (error) { next(error); }
});
router.use((error: any, _req: any, res: any, next: any) => {
  if (error instanceof CollectionError) return res.status(error.status).json({ success: false, message: error.message });
  next(error);
});
export default router;
