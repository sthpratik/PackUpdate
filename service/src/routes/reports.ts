/**
 * Shareable Report & LLM Handoff Routes
 */
import { Router, Request, Response } from 'express';
import { updateService } from '../services/updateService';
import { buildLlmPromptMarkdown, buildLlmJson } from '../services/llmHandoff';
import { renderReportsIndex, renderReportDetail, renderNotFoundView } from '../views/reportViews';

export const reportsRouter = Router();

const getBaseUrl = (req: Request): string => {
  if (process.env.PUBLIC_BASE_URL) {
    return process.env.PUBLIC_BASE_URL.replace(/\/+$/, '');
  }
  const proto = (req.headers['x-forwarded-proto'] as string)?.split(',')[0]?.trim() || req.protocol;
  const host = req.get('host') || `localhost:${process.env.PORT || 3000}`;
  return `${proto}://${host}`;
};

/**
 * GET /reports
 * HTML ledger of all package update requests
 */
reportsRouter.get('/', (req: Request, res: Response) => {
  const status = typeof req.query.status === 'string' ? req.query.status : 'all';
  const q = typeof req.query.q === 'string' ? req.query.q : '';
  const jobs = updateService.listJobs();
  res.type('html').send(renderReportsIndex(jobs, { status, q }, getBaseUrl(req)));
});

/**
 * GET /reports/:jobId.md
 * Shareable Markdown prompt for direct LLM agent consumption
 */
reportsRouter.get('/:jobId.md', (req: Request, res: Response) => {
  const jobId = String(req.params.jobId);
  const job = updateService.getJobStatus(jobId);
  if (!job) {
    res.status(404).type('text/plain').send(`Report not found for job ${jobId}\n`);
    return;
  }
  res.type('text/markdown; charset=utf-8').send(buildLlmPromptMarkdown(job, getBaseUrl(req)));
});

/**
 * GET /reports/:jobId.json
 * Structured JSON payload with passed/failed/remaining packages, logs, and LLM prompt
 */
reportsRouter.get('/:jobId.json', (req: Request, res: Response) => {
  const jobId = String(req.params.jobId);
  const job = updateService.getJobStatus(jobId);
  if (!job) {
    res.status(404).json({ error: 'NOT_FOUND', message: `Report not found for job ${jobId}` });
    return;
  }
  res.json(buildLlmJson(job, getBaseUrl(req)));
});

/**
 * GET /reports/:jobId
 * Shareable HTML report for a single update request
 */
reportsRouter.get('/:jobId', (req: Request, res: Response) => {
  const jobId = String(req.params.jobId);
  const job = updateService.getJobStatus(jobId);
  if (!job) {
    res.status(404).type('html').send(renderNotFoundView(jobId));
    return;
  }
  const tab = typeof req.query.tab === 'string' ? req.query.tab : 'packages';
  res.type('html').send(renderReportDetail(job, tab, getBaseUrl(req)));
});
