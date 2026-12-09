/**
 * LLM Handoff formatter - builds shareable Markdown & JSON context for coding agents
 */
import { UpdateStatus } from './updateService';

const tailLines = (text: string | undefined, maxLines: number): string => {
  if (!text || !text.trim()) return '';
  const lines = text.trim().split(/\r?\n/);
  if (lines.length <= maxLines) return lines.join('\n');
  return [`... (${lines.length - maxLines} earlier lines omitted)`, ...lines.slice(-maxLines)].join('\n');
};

export const buildLlmPromptMarkdown = (job: UpdateStatus, baseUrl: string): string => {
  const reportUrl = `${baseUrl}${job.reportUrl}`;
  const jsonUrl = `${baseUrl}${job.jsonUrl}`;
  const branch = job.request?.featureBranch || job.request?.baseBranch || 'default';

  const lines: string[] = [
    `# PackUpdate Fix Request: ${job.repository}`,
    '',
    'Automated package updates were executed by PackUpdate. Please inspect and resolve the packages that failed automated updating or remain outdated.',
    '',
    '## Request context',
    `- **Job ID**: \`${job.jobId}\``,
    `- **Repository**: \`${job.repository}\``,
    `- **Platform**: \`${job.request?.platform || 'unknown'}\``,
    `- **Base branch**: \`${job.request?.baseBranch || 'unknown'}\``,
    ...(job.request?.featureBranch ? [`- **Feature branch**: \`${job.request.featureBranch}\``] : []),
    ...(job.request?.ticketNo ? [`- **Ticket**: \`${job.request.ticketNo}\``] : []),
    `- **Run status**: \`${job.status}\``,
    `- **Started**: ${job.startedAt}`,
    ...(job.completedAt ? [`- **Completed**: ${job.completedAt}`] : []),
    ...(job.prUrl ? [`- **Pull request**: ${job.prUrl}`] : []),
    `- **Shareable report**: ${reportUrl}`,
    `- **Structured JSON**: ${jsonUrl}`,
    ''
  ];

  if (job.error) {
    lines.push('## Process error', '```', job.error.trim(), '```', '');
  }

  lines.push(`## Failed or reverted packages (${job.failed.length})`);
  if (job.failed.length === 0) {
    lines.push('None recorded.', '');
  } else {
    lines.push('| Subproject | Package | Current | Wanted | Latest | Outcome | Risk | Error |');
    lines.push('| --- | --- | --- | --- | --- | --- | --- | --- |');
    for (const pkg of job.failed) {
      const err = (pkg.error || 'Tests or install failed').replace(/\r?\n/g, ' ').replace(/\|/g, '\\|').slice(0, 240);
      lines.push(`| \`${pkg.subproject || '.'}\` | \`${pkg.name}\` | ${pkg.current} | ${pkg.wanted || '-'} | ${pkg.latest || '-'} | ${pkg.status} | ${pkg.risk || '-'} | ${err} |`);
    }
    lines.push('');
  }

  lines.push(`## Remaining packages to update (${job.remaining.length})`);
  if (job.remaining.length === 0) {
    lines.push('No remaining outdated packages recorded.', '');
  } else {
    lines.push('| Subproject | Package | Current | Wanted | Latest | Type |');
    lines.push('| --- | --- | --- | --- | --- | --- |');
    for (const pkg of job.remaining) {
      lines.push(`| \`${pkg.subproject || '.'}\` | \`${pkg.name}\` | ${pkg.current} | ${pkg.wanted} | ${pkg.latest} | ${pkg.isMajor ? 'major (breaking)' : 'minor/patch'} |`);
    }
    lines.push('');
  }

  lines.push(`## Already passed in this run (${job.passed.length})`);
  if (job.passed.length === 0) {
    lines.push('No packages were updated in this run.', '');
  } else {
    for (const pkg of job.passed) {
      const scope = pkg.subproject && pkg.subproject !== '.' ? `[${pkg.subproject}] ` : '';
      lines.push(`- ${scope}\`${pkg.name}\`: ${pkg.from} -> ${pkg.to}${pkg.risk ? ` (${pkg.risk})` : ''}`);
    }
    lines.push('');
  }

  const stderrExcerpt = tailLines(job.stderr, 80);
  if (stderrExcerpt) {
    lines.push('## Error output (stderr)', '```', stderrExcerpt, '```', '');
  }

  const stdoutExcerpt = tailLines(job.output, 120);
  if (stdoutExcerpt) {
    lines.push('## Execution log excerpt (stdout)', '```', stdoutExcerpt, '```', '');
  }

  lines.push(
    '## Instructions for the LLM agent',
    `1. Checkout \`${job.repository}\` on branch \`${branch}\`${job.prUrl ? ` (PR: ${job.prUrl})` : ''}.`,
    '2. Do not revert packages listed under "Already passed in this run".',
    '3. For each package under "Failed or reverted packages" and "Remaining packages to update", inspect its breaking changes, update the dependency, and apply the required code or test migrations.',
    '4. Run the project test suite (and any extra CI test scripts) after each change to confirm green builds.',
    '5. Summarize every migration made and any package intentionally held back with the reason.'
  );

  return lines.join('\n');
};

export const buildLlmJson = (job: UpdateStatus, baseUrl: string) => ({
  schemaVersion: '1.0',
  jobId: job.jobId,
  status: job.status,
  repository: job.repository,
  request: job.request || {},
  startedAt: job.startedAt,
  completedAt: job.completedAt,
  durationMs: job.durationMs,
  prUrl: job.prUrl,
  links: {
    report: `${baseUrl}${job.reportUrl}`,
    markdown: `${baseUrl}${job.llmContextUrl}`,
    json: `${baseUrl}${job.jsonUrl}`
  },
  summary: {
    passedCount: job.passed.length,
    failedCount: job.failed.length,
    remainingCount: job.remaining.length
  },
  passed: job.passed,
  failed: job.failed,
  remaining: job.remaining,
  error: job.error,
  logs: {
    stdout: job.output || '',
    stderr: job.stderr || ''
  },
  llmPromptMarkdown: buildLlmPromptMarkdown(job, baseUrl)
});
