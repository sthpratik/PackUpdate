/**
 * Type definitions for PackUpdate
 */

export interface OutdatedPackage {
  current: string;
  wanted: string;
  latest: string;
}

export interface ProjectTarget {
  label: string;
  path: string;
  cwd: string;
  workspace?: string;
}

export interface PackageAttempt {
  name: string;
  current: string;
  wanted: string;
  latest: string;
  finalVersion: string;
  status: 'updated' | 'reverted' | 'failed';
  risk: 'safe' | 'risky';
  subproject?: string;
  error?: string;
}

export interface UpdateResult {
  updated: [string, string, string][]; // [packageName, oldVersion, newVersion]
  failed: string[];
  details?: PackageAttempt[];
}

export interface SecurityReport {
  vulnerabilities?: Record<string, any>;
  metadata?: any;
}

export interface DependencyReport {
  dependencies?: Record<string, any>;
}

export interface BreakingChangeAnalysis {
  safeUpdates: string[];
  riskyUpdates: string[];
  analysis: Record<string, any>;
  peerDependencyIssues: Record<string, any>;
}

export interface ComprehensiveReport {
  timestamp: string;
  project: string;
  security: {
    vulnerabilities: Record<string, any>;
    summary: any;
    vulnerable_packages: string[];
  };
  dependencies: {
    total: number;
    circular: string[];
    outdated: number;
    outdated_list: Record<string, OutdatedPackage>;
  };
  breakingChanges: BreakingChangeAnalysis;
  recommendations: string[];
}

export interface CliArgs {
  projectPath: string;
  safeMode: boolean;
  interactive: boolean;
  minorOnly: boolean;
  generateReport: boolean;
  removeUnused: boolean;
  dedupePackages: boolean;
  quietMode: boolean;
  passes: number;
  extraTestScripts?: string;
  subprojects?: string[];
  updateVersion?: string;
  // Automation flags
  automate?: boolean;
  platform?: 'bitbucket-server' | 'github' | 'gitlab';
  endpoint?: string;
  token?: string;
  repository?: string;
  baseBranch?: string;
  featureBranch?: string;
  ticketNo?: string;
  workspaceDir?: string;
  reviewers?: string;
}

export interface AutomationConfig {
  platform: 'bitbucket-server' | 'github' | 'gitlab';
  endpoint?: string;
  token?: string;
  repository: string;
  baseBranch: string;
  featureBranch: string;
  ticketNo?: string;
  workspaceDir: string;
  projectPath: string;
  reviewers: string[];
  subprojects?: string[];
}

export interface GitOperationResult {
  success: boolean;
  message: string;
  branchCreated?: boolean;
  commitHash?: string;
  prUrl?: string;
}

export interface PullRequestData {
  title: string;
  description: string;
  sourceBranch: string;
  targetBranch: string;
  reviewers: string[];
}
