/**
 * Webhook Routes for Package Update Triggers
 */
import { Router, Request, Response, NextFunction } from 'express';
import { updateService, UpdateRequest } from '../services/updateService';
import { logger } from '../utils/logger';

export const webhookRouter = Router();

interface UpdateRequestBody {
  repository: string;
  platform?: 'bitbucket-server' | 'github' | 'gitlab';
  baseBranch?: string;
  featureBranch?: string;
  ticketNo?: string;
  reviewers?: string[];
  safeMode?: boolean;
  minorOnly?: boolean;
  passes?: number;
  updateVersion?: 'major' | 'minor' | 'patch';
  subprojects?: string[];
  async?: boolean;
}

/**
 * POST /api/v1/update
 * Trigger package update for a repository
 */
webhookRouter.post('/update', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const body: UpdateRequestBody = req.body;
    
    if (!body.repository) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Repository is required (format: workspace/repo or org/repo)'
      });
      return;
    }
    
    const updateRequest: UpdateRequest = {
      repository: body.repository,
      platform: body.platform || (process.env.DEFAULT_PLATFORM as any) || 'bitbucket-server',
      endpoint: process.env.BITBUCKET_ENDPOINT,
      token: process.env.BITBUCKET_TOKEN,
      baseBranch: body.baseBranch || process.env.DEFAULT_BASE_BRANCH || 'develop',
      featureBranch: body.featureBranch,
      ticketNo: body.ticketNo,
      reviewers: body.reviewers || (process.env.DEFAULT_REVIEWERS?.split(',') || []),
      safeMode: body.safeMode ?? true,
      minorOnly: body.minorOnly ?? false,
      passes: body.passes || 1,
      updateVersion: body.updateVersion,
      subprojects: body.subprojects
    };
    
    logger.info(`Update request received for ${updateRequest.repository}`);
    
    if (body.async) {
      const jobId = updateService.startAsyncUpdate(updateRequest);
      res.status(202).json({
        status: 'accepted',
        message: 'Update job queued',
        jobId,
        checkStatusUrl: `/api/v1/status/${jobId}`,
        reportUrl: `/reports/${jobId}`,
        llmContextUrl: `/reports/${jobId}.md`
      });
      return;
    }
    
    const result = await updateService.runUpdate(updateRequest);
    
    const statusCode = result.status === 'completed' ? 200 : 
                       result.status === 'failed' ? 500 : 200;
    
    res.status(statusCode).json(result);
    
  } catch (error) {
    next(error);
  }
});

/**
 * GET /api/v1/status/:jobId
 * Check status of an async update job
 */
webhookRouter.get('/status/:jobId', (req: Request, res: Response) => {
  const jobId = req.params.jobId as string;
  const status = updateService.getJobStatus(jobId);
  
  if (!status) {
    res.status(404).json({
      error: 'NOT_FOUND',
      message: `Job ${jobId} not found`
    });
    return;
  }
  
  res.json(status);
});

/**
 * GET /api/v1/jobs
 * List all update jobs
 */
webhookRouter.get('/jobs', (_req: Request, res: Response) => {
  const jobs = updateService.listJobs();
  res.json({ jobs });
});

/**
 * POST /api/v1/webhook/bitbucket
 * Bitbucket webhook endpoint for automated triggers
 */
webhookRouter.post('/webhook/bitbucket', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const payload = req.body;
    
    const eventKey = req.headers['x-event-key'] as string;
    logger.info(`Bitbucket webhook received: ${eventKey}`);
    
    if (!['repo:refs_changed', 'pr:merged'].includes(eventKey)) {
      res.json({
        status: 'ignored',
        message: `Event ${eventKey} does not trigger updates`
      });
      return;
    }
    
    const repository = payload.repository?.project?.key && payload.repository?.slug
      ? `${payload.repository.project.key}/${payload.repository.slug}`
      : null;
    
    if (!repository) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Could not extract repository from payload'
      });
      return;
    }
    
    const updateRequest: UpdateRequest = {
      repository,
      platform: 'bitbucket-server',
      endpoint: process.env.BITBUCKET_ENDPOINT,
      token: process.env.BITBUCKET_TOKEN,
      baseBranch: process.env.DEFAULT_BASE_BRANCH || 'develop',
      reviewers: process.env.DEFAULT_REVIEWERS?.split(',') || [],
      safeMode: true,
      minorOnly: false,
      passes: 1
    };
    
    const jobId = updateService.startAsyncUpdate(updateRequest);
    
    res.status(202).json({
      status: 'accepted',
      message: 'Update job queued from Bitbucket webhook',
      jobId,
      repository,
      reportUrl: `/reports/${jobId}`,
      llmContextUrl: `/reports/${jobId}.md`
    });
    
  } catch (error) {
    next(error);
  }
});

/**
 * POST /api/v1/webhook/github
 * GitHub webhook endpoint for automated triggers
 */
webhookRouter.post('/webhook/github', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const payload = req.body;
    const event = req.headers['x-github-event'] as string;
    
    logger.info(`GitHub webhook received: ${event}`);
    
    if (!['push', 'pull_request'].includes(event)) {
      res.json({
        status: 'ignored',
        message: `Event ${event} does not trigger updates`
      });
      return;
    }
    
    if (event === 'pull_request' && payload.action !== 'closed') {
      res.json({
        status: 'ignored',
        message: 'Only merged PRs trigger updates'
      });
      return;
    }
    
    const repository = payload.repository?.full_name;
    
    if (!repository) {
      res.status(400).json({
        error: 'VALIDATION_ERROR',
        message: 'Could not extract repository from payload'
      });
      return;
    }
    
    const updateRequest: UpdateRequest = {
      repository,
      platform: 'github',
      baseBranch: process.env.DEFAULT_BASE_BRANCH || 'main',
      reviewers: process.env.DEFAULT_REVIEWERS?.split(',') || [],
      safeMode: true,
      minorOnly: false,
      passes: 1
    };
    
    const jobId = updateService.startAsyncUpdate(updateRequest);
    
    res.status(202).json({
      status: 'accepted',
      message: 'Update job queued from GitHub webhook',
      jobId,
      repository,
      reportUrl: `/reports/${jobId}`,
      llmContextUrl: `/reports/${jobId}.md`
    });
    
  } catch (error) {
    next(error);
  }
});
