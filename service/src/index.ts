/**
 * PackUpdate Service - Express.js Webhook Server
 * Provides endpoints for triggering package updates from CI/CD pipelines
 */
import express, { Request, Response, NextFunction } from 'express';
import * as path from 'path';
import { webhookRouter } from './routes/webhook';
import { healthRouter } from './routes/health';
import { reportsRouter } from './routes/reports';
import { apiKeyAuth } from './middleware/auth';
import { errorHandler } from './middleware/errorHandler';
import { logger } from './utils/logger';

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json());

app.use((req: Request, _res: Response, next: NextFunction) => {
  logger.info(`${req.method} ${req.path}`);
  next();
});

app.use('/assets', express.static(path.resolve(__dirname, '../public')));
app.get('/', (_req: Request, res: Response) => {
  res.redirect('/reports');
});

app.use('/health', healthRouter);
app.use('/reports', reportsRouter);

app.use('/api/v1', apiKeyAuth, webhookRouter);

app.use(errorHandler);

app.use((_req: Request, res: Response) => {
  res.status(404).json({ error: 'Not found' });
});

if (require.main === module) {
  app.listen(PORT, () => {
    logger.info(`PackUpdate Service started on port ${PORT}`);
    logger.info(`Health check: http://localhost:${PORT}/health`);
    logger.info(`Reports UI: http://localhost:${PORT}/reports`);
    logger.info(`Webhook endpoint: POST http://localhost:${PORT}/api/v1/update`);
  });
}

export default app;
