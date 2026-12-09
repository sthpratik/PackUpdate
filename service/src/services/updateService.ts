/**
 * Update Service - Orchestrates package update operations and persists shareable reports
 */
import { spawn } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../utils/logger';

const getBitbucketToken = (): string | undefined => {
  const secretPath = process.env.BITBUCKET_TOKEN_FILE || '/run/secrets/bitbucket_token';
  if (fs.existsSync(secretPath)) {
    return fs.readFileSync(secretPath, 'utf-8').trim();
  }
  return process.env.BITBUCKET_TOKEN;
};

const getReportsDir = (): string => {
  if (process.env.REPORTS_DIR) return process.env.REPORTS_DIR;
  // Same root as CLI workspaces (PACKUPDATE_WORKSPACE_DIR) so reports survive redeploys on the volume
  const workspace = process.env.PACKUPDATE_WORKSPACE_DIR || '/tmp/packupdate-workspace';
  return path.join(workspace, 'reports');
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
  subprojects?: string[];
}

export interface SanitizedRequestMeta {
  repository: string;
  platform?: string;
  baseBranch?: string;
  featureBranch?: string;
  ticketNo?: string;
  safeMode?: boolean;
  minorOnly?: boolean;
  passes?: number;
  updateVersion?: string;
  subprojects?: string[];
}

export interface PassedPackage {
  name: string;
  from: string;
  to: string;
  risk?: 'safe' | 'risky';
  subproject?: string;
}

export interface FailedPackage {
  name: string;
  current: string;
  wanted?: string;
  latest?: string;
  status: 'failed' | 'reverted';
  risk?: 'safe' | 'risky';
  subproject?: string;
  error?: string;
}

export interface RemainingPackage {
  name: string;
  current: string;
  wanted: string;
  latest: string;
  isMajor: boolean;
  subproject?: string;
}

export interface UpdateStatus {
  jobId: string;
  status: 'pending' | 'running' | 'completed' | 'failed';
  repository: string;
  request?: SanitizedRequestMeta;
  startedAt: string;
  completedAt?: string;
  durationMs?: number;
  output?: string;
  stderr?: string;
  error?: string;
  prUrl?: string;
  updatedPackages?: number;
  failedPackages?: number;
  remainingPackages?: number;
  passed: PassedPackage[];
  failed: FailedPackage[];
  remaining: RemainingPackage[];
  reportUrl: string;
  llmContextUrl: string;
  jsonUrl: string;
}

const sanitizeRequest = (req: UpdateRequest): SanitizedRequestMeta => ({
  repository: req.repository,
  platform: req.platform,
  baseBranch: req.baseBranch,
  featureBranch: req.featureBranch,
  ticketNo: req.ticketNo,
  safeMode: req.safeMode,
  minorOnly: req.minorOnly,
  passes: req.passes,
  updateVersion: req.updateVersion,
  subprojects: req.subprojects
});

const isSafeJobId = (jobId: string): boolean => /^[a-zA-Z0-9_-]{1,128}$/.test(jobId);

export class UpdateService {
  private jobs: Map<string, UpdateStatus> = new Map();
  private maxJobs = 200;
  private reportsDir: string;

  constructor(reportsDir?: string) {
    this.reportsDir = reportsDir || getReportsDir();
    this.loadPersistedJobs();
  }

  /**
   * Start an async update job
   */
  startAsyncUpdate(request: UpdateRequest): string {
    const jobId = uuidv4();
    const status = this.createInitialStatus(jobId, 'pending', request);

    this.jobs.set(jobId, status);
    this.persistJob(status);
    this.cleanupOldJobs();

    this.executeUpdate(jobId, request);

    return jobId;
  }

  /**
   * Run update synchronously
   */
  async runUpdate(request: UpdateRequest): Promise<UpdateStatus> {
    const jobId = uuidv4();
    const status = this.createInitialStatus(jobId, 'running', request);

    this.jobs.set(jobId, status);
    this.persistJob(status);

    return new Promise((resolve) => {
      this.executeUpdateSync(jobId, request, (result) => {
        resolve(result);
      });
    });
  }

  /**
   * Get job status (memory first, then disk fallback for shareable links)
   */
  getJobStatus(jobId: string): UpdateStatus | undefined {
    if (!isSafeJobId(jobId)) return undefined;
    const cached = this.jobs.get(jobId);
    if (cached) return cached;

    const filePath = path.join(this.reportsDir, `${jobId}.json`);
    if (fs.existsSync(filePath)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8')) as UpdateStatus;
        this.jobs.set(jobId, parsed);
        return parsed;
      } catch {
        return undefined;
      }
    }
    return undefined;
  }

  /**
   * List all jobs sorted newest first
   */
  listJobs(): UpdateStatus[] {
    return Array.from(this.jobs.values())
      .sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
  }

  /**
   * Save a job directly (used by tests or external loaders)
   */
  saveJob(status: UpdateStatus): void {
    if (!isSafeJobId(status.jobId)) return;
    this.jobs.set(status.jobId, status);
    this.persistJob(status);
  }

  private createInitialStatus(
    jobId: string,
    initialState: 'pending' | 'running',
    request: UpdateRequest
  ): UpdateStatus {
    return {
      jobId,
      status: initialState,
      repository: request.repository,
      request: sanitizeRequest(request),
      startedAt: new Date().toISOString(),
      passed: [],
      failed: [],
      remaining: [],
      reportUrl: `/reports/${jobId}`,
      llmContextUrl: `/reports/${jobId}.md`,
      jsonUrl: `/reports/${jobId}.json`
    };
  }

  /**
   * Execute update asynchronously
   */
  private async executeUpdate(jobId: string, request: UpdateRequest): Promise<void> {
    const status = this.jobs.get(jobId);
    if (!status) return;

    status.status = 'running';
    this.persistJob(status);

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
    const resultFile = path.join(os.tmpdir(), `packupdate-result-${jobId}.json`);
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
        PACKUPDATE_BITBUCKET_ENDPOINT: request.endpoint || process.env.BITBUCKET_ENDPOINT,
        PACKUPDATE_RESULT_FILE: resultFile
      },
      shell: true
    });

    let output = '';
    let errorOutput = '';

    child.stdout.on('data', (data) => {
      const chunk = data.toString();
      output += chunk;
      status.output = output;
      if (process.env.VERBOSE_LOGS === 'true') {
        logger.info(`[${jobId}] ${chunk.trim()}`);
      }
    });

    child.stderr.on('data', (data) => {
      const chunk = data.toString();
      errorOutput += chunk;
      status.stderr = errorOutput;
      logger.info(`[${jobId}] stderr: ${chunk.trim()}`);
    });

    child.on('close', (code) => {
      const completedAt = new Date().toISOString();
      status.completedAt = completedAt;
      status.durationMs = new Date(completedAt).getTime() - new Date(status.startedAt).getTime();
      status.output = output;
      if (errorOutput) status.stderr = errorOutput;

      this.hydrateStructuredResults(status, resultFile, output);

      if (code === 0) {
        status.status = 'completed';
        logger.info(`Update completed for ${request.repository}`, { jobId, code });
      } else {
        status.status = 'failed';
        status.error = errorOutput || `Process exited with code ${code}`;
        logger.error(`Update failed for ${request.repository}`, { jobId, code, error: status.error });
      }

      this.persistJob(status);
      callback(status);
    });

    child.on('error', (err) => {
      const completedAt = new Date().toISOString();
      status.status = 'failed';
      status.completedAt = completedAt;
      status.durationMs = new Date(completedAt).getTime() - new Date(status.startedAt).getTime();
      status.error = err.message;
      this.persistJob(status);
      logger.error(`Update process error for ${request.repository}`, { jobId, error: err.message });
      callback(status);
    });
  }

  /**
   * Read structured JSON written by updatenpmpackages; fall back to stdout parsing if absent
   */
  private hydrateStructuredResults(status: UpdateStatus, resultFile: string, output: string): void {
    if (fs.existsSync(resultFile)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(resultFile, 'utf-8'));
        status.passed = Array.isArray(parsed.passed) ? parsed.passed : [];
        status.failed = Array.isArray(parsed.failed) ? parsed.failed : [];
        status.remaining = Array.isArray(parsed.remaining) ? parsed.remaining : [];
        if (parsed.prUrl) status.prUrl = parsed.prUrl;
      } catch {
        // Fall through to stdout extraction
      } finally {
        try { fs.unlinkSync(resultFile); } catch { /* ignore */ }
      }
    }

    if (!status.prUrl) {
      status.prUrl = this.extractPrUrl(output);
    }

    status.updatedPackages = status.passed.length > 0
      ? status.passed.length
      : this.extractUpdatedCount(output);
    status.failedPackages = status.failed.length;
    status.remainingPackages = status.remaining.length;
  }

  /**
   * Build CLI arguments for updatenpmpackages
   */
  private buildCliArgs(request: UpdateRequest): string[] {
    const args: string[] = ['--automate'];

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

    if (request.subprojects && request.subprojects.length > 0) {
      args.push(`--subprojects=${request.subprojects.join(',')}`);
    }

    return args;
  }

  private extractUpdatedCount(output: string): number {
    const match = output.match(/Updated Packages:\s*(\d+)/i) ||
                  output.match(/(\d+)\s*packages?\s*updated/i);
    return match ? parseInt(match[1], 10) : 0;
  }

  private extractPrUrl(output: string): string | undefined {
    const match = output.match(/Pull request created:\s*(https?:\/\/[^\s]+)/i) ||
                  output.match(/(https?:\/\/[^\s]*pull-requests?\/\d+)/i);
    return match ? match[1] : undefined;
  }

  private persistJob(status: UpdateStatus): void {
    try {
      fs.mkdirSync(this.reportsDir, { recursive: true });
      const filePath = path.join(this.reportsDir, `${status.jobId}.json`);
      fs.writeFileSync(filePath, JSON.stringify(status, null, 2), 'utf-8');
    } catch (err) {
      logger.warn(`Could not persist report ${status.jobId}: ${err instanceof Error ? err.message : err}`);
    }
  }

  private loadPersistedJobs(): void {
    try {
      if (!fs.existsSync(this.reportsDir)) return;
      const files = fs.readdirSync(this.reportsDir).filter((f) => f.endsWith('.json'));
      for (const file of files) {
        try {
          const parsed = JSON.parse(fs.readFileSync(path.join(this.reportsDir, file), 'utf-8')) as UpdateStatus;
          if (parsed && parsed.jobId && isSafeJobId(parsed.jobId)) {
            this.jobs.set(parsed.jobId, {
              ...parsed,
              passed: parsed.passed || [],
              failed: parsed.failed || [],
              remaining: parsed.remaining || [],
              reportUrl: parsed.reportUrl || `/reports/${parsed.jobId}`,
              llmContextUrl: parsed.llmContextUrl || `/reports/${parsed.jobId}.md`,
              jsonUrl: parsed.jsonUrl || `/reports/${parsed.jobId}.json`
            });
          }
        } catch {
          // Skip corrupt report files
        }
      }
    } catch {
      // Directory unavailable on startup
    }
  }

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

export const updateService = new UpdateService();
