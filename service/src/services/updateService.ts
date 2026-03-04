/**
 * Update Service - Orchestrates package update operations
 */
import { spawn } from 'child_process';
import * as fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger';

const getBitbucketToken = (): string | undefined => {
  const secretPath = process.env.BITBUCKET_TOKEN_FILE || '/run/secrets/bitbucket_token';
  if (fs.existsSync(secretPath)) {
    return fs.readFileSync(secretPath, 'utf-8').trim();
  }
  return process.env.BITBUCKET_TOKEN;
};

export interface UpdateRequest {
  repository: string;
  platform?: 'bitbucket-server' | 'github' | 'gitlab';
  endpoint?: string;
  token?: string;
  baseBranch?: string;
  featureBranch?: string;
  ticketNo?: string;
  reviewers?: string[];
  safeMode?: boolean;
  minorOnly?: boolean;
  passes?: number;
  updateVersion?: 'major' | 'minor' | 'patch';
}

export interface UpdateStatus {
  jobId: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  repository: string;
  startedAt: string;
  completedAt?: string;
  output?: string;
  error?: string;
  prUrl?: string;
  updatedPackages?: number;
  failedPackages?: number;
}

export class UpdateService {
  private jobs: Map<string, UpdateStatus> = new Map();
  private maxJobs = 100;
  
  /**
   * Start an async update job
   */
  startAsyncUpdate(request: UpdateRequest): string {
    const jobId = uuidv4();
    
    const status: UpdateStatus = {
      jobId,
      status: 'pending',
      repository: request.repository,
      startedAt: new Date().toISOString()
    };
    
    this.jobs.set(jobId, status);
    this.cleanupOldJobs();
    
    this.executeUpdate(jobId, request);
    
    return jobId;
  }
  
  /**
   * Run update synchronously
   */
  async runUpdate(request: UpdateRequest): Promise<UpdateStatus> {
    const jobId = uuidv4();
    
    const status: UpdateStatus = {
      jobId,
      status: 'running',
      repository: request.repository,
      startedAt: new Date().toISOString()
    };
    
    this.jobs.set(jobId, status);
    
    return new Promise((resolve) => {
      this.executeUpdateSync(jobId, request, (result) => {
        resolve(result);
      });
    });
  }
  
  /**
   * Get job status
   */
  getJobStatus(jobId: string): UpdateStatus | undefined {
    return this.jobs.get(jobId);
  }
  
  /**
   * List all jobs
   */
  listJobs(): UpdateStatus[] {
    return Array.from(this.jobs.values())
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
  }
  
  /**
   * Execute update asynchronously
   */
  private async executeUpdate(jobId: string, request: UpdateRequest): Promise<void> {
    const status = this.jobs.get(jobId);
    if (!status) return;
    
    status.status = 'running';
    
    this.executeUpdateSync(jobId, request, () => {});
  }
  
  /**
   * Execute update and call callback when done
   */
  private executeUpdateSync(
    jobId: string, 
    request: UpdateRequest, 
    callback: (status: UpdateStatus) => void
  ): void {
    const status = this.jobs.get(jobId);
    if (!status) return;
    
    const args = this.buildCliArgs(request);
    logger.info(`Executing update for ${request.repository}`, { jobId, args });
    
    const npmBin = process.env.NODE_ENV === 'production' 
      ? 'node'
      : 'npx';
    
    const spawnArgs = process.env.NODE_ENV === 'production' 
      ? ['/app/node/dist/updatePackages.js', ...args]
      : ['updatenpmpackages', ...args];
    
    const child = spawn(npmBin, spawnArgs, {
      env: {
        ...process.env,
        PACKUPDATE_BITBUCKET_TOKEN: request.token || getBitbucketToken(),
        PACKUPDATE_BITBUCKET_ENDPOINT: request.endpoint || process.env.BITBUCKET_ENDPOINT
      },
      shell: true
    });
    
    let output = '';
    let errorOutput = '';
    
    child.stdout.on('data', (data) => {
      const chunk = data.toString();
      output += chunk;
      if (process.env.VERBOSE_LOGS === 'true') {
        logger.info(`[${jobId}] ${chunk.trim()}`);
      }
    });
    
    child.stderr.on('data', (data) => {
      const chunk = data.toString();
      errorOutput += chunk;
      logger.info(`[${jobId}] stderr: ${chunk.trim()}`);
    });
    
    child.on('close', (code) => {
      status.completedAt = new Date().toISOString();
      status.output = output;
      
      if (code === 0) {
        status.status = 'completed';
        status.updatedPackages = this.extractUpdatedCount(output);
        status.prUrl = this.extractPrUrl(output);
        logger.info(`Update completed for ${request.repository}`, { jobId, code });
      } else {
        status.status = 'failed';
        status.error = errorOutput || `Process exited with code ${code}`;
        logger.error(`Update failed for ${request.repository}`, { jobId, code, error: status.error });
      }
      
      callback(status);
    });
    
    child.on('error', (err) => {
      status.status = 'failed';
      status.completedAt = new Date().toISOString();
      status.error = err.message;
      logger.error(`Update process error for ${request.repository}`, { jobId, error: err.message });
      callback(status);
    });
  }
  
  /**
   * Build CLI arguments for updatenpmpackages
   */
  private buildCliArgs(request: UpdateRequest): string[] {
    const args: string[] = ['--automate'];
    
    // Only add --quiet if VERBOSE_LOGS is not enabled
    if (process.env.VERBOSE_LOGS !== 'true') {
      args.push('--quiet');
    }
    
    if (request.platform) {
      args.push(`--platform=${request.platform}`);
    }
    
    if (request.endpoint) {
      args.push(`--endpoint=${request.endpoint}`);
    }
    
    if (request.token) {
      args.push(`--token=${request.token}`);
    }
    
    if (request.repository) {
      args.push(`--repository=${request.repository}`);
    }
    
    if (request.baseBranch) {
      args.push(`--base-branch=${request.baseBranch}`);
    }
    
    if (request.featureBranch) {
      args.push(`--feature-branch=${request.featureBranch}`);
    }
    
    if (request.ticketNo) {
      args.push(`--ticket-no=${request.ticketNo}`);
    }
    
    if (request.reviewers && request.reviewers.length > 0) {
      args.push(`--reviewers=${request.reviewers.join(',')}`);
    }
    
    if (request.safeMode) {
      args.push('--safe');
    }
    
    if (request.minorOnly) {
      args.push('--minor-only');
    }
    
    if (request.passes && request.passes > 1) {
      args.push(`--pass=${request.passes}`);
    }
    
    if (request.updateVersion) {
      args.push(`--update-version=${request.updateVersion}`);
    }
    
    return args;
  }
  
  /**
   * Extract updated package count from output
   */
  private extractUpdatedCount(output: string): number {
    const match = output.match(/Updated Packages:\s*(\d+)/i) || 
                  output.match(/(\d+)\s*packages?\s*updated/i);
    return match ? parseInt(match[1], 10) : 0;
  }
  
  /**
   * Extract PR URL from output
   */
  private extractPrUrl(output: string): string | undefined {
    const match = output.match(/Pull request created:\s*(https?:\/\/[^\s]+)/i) ||
                  output.match(/(https?:\/\/[^\s]*pull-requests?\/\d+)/i);
    return match ? match[1] : undefined;
  }
  
  /**
   * Cleanup old jobs to prevent memory bloat
   */
  private cleanupOldJobs(): void {
    if (this.jobs.size <= this.maxJobs) return;
    
    const sortedJobs = Array.from(this.jobs.entries())
      .sort((a, b) => new Date(a[1].startedAt).getTime() - new Date(b[1].startedAt).getTime());
    
    const toRemove = sortedJobs.slice(0, this.jobs.size - this.maxJobs);
    toRemove.forEach(([id]) => {
      const job = this.jobs.get(id);
      if (job && ['completed', 'failed'].includes(job.status)) {
        this.jobs.delete(id);
      }
    });
  }
}
