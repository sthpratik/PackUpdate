/**
 * Server-rendered HTML views for PackUpdate shareable reports and LLM handoff
 */
import { UpdateStatus } from '../services/updateService';
import { buildLlmPromptMarkdown } from '../services/llmHandoff';

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const formatDuration = (ms?: number): string => {
  if (ms === undefined || ms === null || Number.isNaN(ms)) return 'In progress';
  if (ms < 1000) return `${ms}\u00A0ms`;
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return mins > 0 ? `${mins}\u00A0m ${secs}\u00A0s` : `${secs}\u00A0s`;
};

const formatDate = (iso?: string): string => {
  if (!iso) return 'Pending';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
};

const statusLabel = (status: UpdateStatus['status']): string => {
  switch (status) {
    case 'completed': return 'Completed';
    case 'failed': return 'Failed';
    case 'running': return 'Running';
    default: return 'Pending';
  }
};

const renderShell = (opts: {
  title: string;
  description: string;
  currentPath: 'index' | 'detail';
  body: string;
  script?: string;
}): string => `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(opts.title)}</title>
  <meta name="description" content="${escapeHtml(opts.description)}">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Syne:wght@700&family=Onest:wght@400;500&family=JetBrains+Mono:wght@500&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="/assets/styles/report.css">
</head>
<body>
  <header class="topbar">
    <div class="container topbar__inner">
      <a class="wordmark" href="/reports" aria-label="PackUpdate reports home">PackUpdate</a>
      <nav class="topnav" aria-label="Primary">
        <a class="topnav__link" href="/reports"${opts.currentPath === 'index' ? ' aria-current="page"' : ''}>Requests ledger</a>
        <a class="topnav__link" href="/health">Service health</a>
      </nav>
    </div>
  </header>
  <main class="page">
    <div class="container">
      ${opts.body}
    </div>
  </main>
  ${opts.script ? `<script>${opts.script}</script>` : ''}
</body>
</html>`;

export const renderNotFoundView = (jobId: string): string =>
  renderShell({
    title: 'Report not found - PackUpdate',
    description: 'The requested PackUpdate report could not be located.',
    currentPath: 'detail',
    body: `
      <section class="empty-state" aria-labelledby="missing-heading">
        <h1 id="missing-heading" class="empty-state__title">Report not found</h1>
        <p class="empty-state__body">No update request matches identifier <span class="code">${escapeHtml(jobId)}</span>. It may have expired or been run on another instance.</p>
        <a class="btn btn--primary" href="/reports">Return to requests ledger</a>
      </section>
    `
  });

export const renderReportsIndex = (
  jobs: UpdateStatus[],
  filters: { status: string; q: string },
  baseUrl: string
): string => {
  const statusFilter = filters.status || 'all';
  const query = (filters.q || '').trim().toLowerCase();

  const filtered = jobs.filter((job) => {
    if (statusFilter !== 'all' && job.status !== statusFilter) return false;
    if (query) {
      const hay = `${job.repository} ${job.jobId} ${job.request?.ticketNo || ''} ${job.request?.baseBranch || ''}`.toLowerCase();
      if (!hay.includes(query)) return false;
    }
    return true;
  });

  const makeFilterHref = (nextStatus: string): string => {
    const params = new URLSearchParams();
    if (nextStatus !== 'all') params.set('status', nextStatus);
    if (filters.q) params.set('q', filters.q);
    const qs = params.toString();
    return qs ? `/reports?${qs}` : '/reports';
  };

  const rowsHtml = filtered.map((job) => {
    const passedCount = job.passed.length || job.updatedPackages || 0;
    const failedCount = job.failed.length || job.failedPackages || 0;
    const remainingCount = job.remaining.length || job.remainingPackages || 0;
    return `
      <tr>
        <td class="code code-accent"><a href="/reports/${encodeURIComponent(job.jobId)}">${escapeHtml(job.jobId.slice(0, 8))}</a></td>
        <td>
          <a href="/reports/${encodeURIComponent(job.jobId)}">${escapeHtml(job.repository)}</a>
          ${job.request?.ticketNo ? `<div class="code">${escapeHtml(job.request.ticketNo)}</div>` : ''}
        </td>
        <td><span class="state-tag state-tag--${escapeHtml(job.status)}">${escapeHtml(statusLabel(job.status))}</span></td>
        <td class="code num">${passedCount}</td>
        <td class="code num">${failedCount}</td>
        <td class="code num">${remainingCount}</td>
        <td class="code num">${escapeHtml(formatDuration(job.durationMs))}</td>
        <td class="code">${escapeHtml(formatDate(job.startedAt))}</td>
        <td><a href="/reports/${encodeURIComponent(job.jobId)}.md">Markdown</a></td>
      </tr>
    `;
  }).join('');

  const body = `
    <div class="report-head">
      <div>
        <h1 class="report-head__title">Package update requests</h1>
        <p class="report-head__sub">Inspect automated dependency runs, review failed updates, and share structured context with an LLM agent.</p>
      </div>
    </div>

    <div class="filter-bar" style="margin-top: var(--space-lg);">
      <nav class="seg" aria-label="Filter by status">
        <a class="seg__item" href="${escapeHtml(makeFilterHref('all'))}"${statusFilter === 'all' ? ' aria-current="page"' : ''}>All (${jobs.length})</a>
        <a class="seg__item" href="${escapeHtml(makeFilterHref('failed'))}"${statusFilter === 'failed' ? ' aria-current="page"' : ''}>Failed</a>
        <a class="seg__item" href="${escapeHtml(makeFilterHref('completed'))}"${statusFilter === 'completed' ? ' aria-current="page"' : ''}>Completed</a>
        <a class="seg__item" href="${escapeHtml(makeFilterHref('running'))}"${statusFilter === 'running' ? ' aria-current="page"' : ''}>Running</a>
      </nav>
      <form class="search-form" method="get" action="/reports">
        ${statusFilter !== 'all' ? `<input type="hidden" name="status" value="${escapeHtml(statusFilter)}">` : ''}
        <label class="visually-hidden" for="q">Filter by repository or job ID</label>
        <input class="field" id="q" name="q" type="search" value="${escapeHtml(filters.q)}" placeholder="org/repo or job id">
        <button class="btn btn--secondary" type="submit">Filter</button>
      </form>
    </div>

    ${filtered.length === 0 ? `
      <section class="empty-state" aria-labelledby="empty-ledger">
        <h2 id="empty-ledger" class="empty-state__title">${jobs.length === 0 ? 'No update requests recorded yet' : 'No requests match the active filter'}</h2>
        <p class="empty-state__body">${jobs.length === 0
          ? `Trigger an update with POST ${escapeHtml(baseUrl)}/api/v1/update and its shareable report will appear here.`
          : 'Clear the repository filter or switch to all statuses to see every request.'}</p>
        ${jobs.length > 0 ? '<a class="btn btn--primary" href="/reports">Show all requests</a>' : ''}
      </section>
    ` : `
      <div class="table-wrap">
        <table class="spec">
          <thead>
            <tr>
              <th scope="col">Job</th>
              <th scope="col">Repository</th>
              <th scope="col">Status</th>
              <th scope="col">Passed</th>
              <th scope="col">Failed</th>
              <th scope="col">Remaining</th>
              <th scope="col">Duration</th>
              <th scope="col">Started</th>
              <th scope="col">LLM handoff</th>
            </tr>
          </thead>
          <tbody>
            ${rowsHtml}
          </tbody>
        </table>
      </div>
    `}
  `;

  return renderShell({
    title: 'Requests ledger - PackUpdate',
    description: 'PackUpdate automated dependency update requests and shareable LLM fix reports.',
    currentPath: 'index',
    body
  });
};

export const renderReportDetail = (
  job: UpdateStatus,
  activeTab: string,
  baseUrl: string
): string => {
  const tab = ['packages', 'logs', 'llm'].includes(activeTab) ? activeTab : 'packages';
  const shareUrl = `${baseUrl}${job.reportUrl}`;
  const mdUrl = `${baseUrl}${job.llmContextUrl}`;
  const jsonUrl = `${baseUrl}${job.jsonUrl}`;
  const llmMarkdown = buildLlmPromptMarkdown(job, baseUrl);
  const curlCmd = `curl -sS "${mdUrl}"`;

  const passedCount = job.passed.length || job.updatedPackages || 0;
  const failedCount = job.failed.length || job.failedPackages || 0;
  const remainingCount = job.remaining.length || job.remainingPackages || 0;

  const combinedLogs = [
    ...(job.output ? job.output.split(/\r?\n/).map((line) => ({ text: line, isErr: /error|failed|❌/i.test(line) })) : []),
    ...(job.stderr ? job.stderr.split(/\r?\n/).map((line) => ({ text: `[stderr] ${line}`, isErr: true })) : [])
  ].filter((l) => l.text.length > 0);

  const packagesSection = `
    ${job.status === 'pending' || job.status === 'running' ? `
      <section class="empty-state" aria-live="polite" style="margin-bottom: var(--space-xl);">
        <h2 class="empty-state__title">Update request is currently ${escapeHtml(job.status)}</h2>
        <p class="empty-state__body">Package pass and fail results populate automatically once the run finishes. Reload to check progress.</p>
        <a class="btn btn--secondary" href="${escapeHtml(job.reportUrl)}">Refresh report</a>
      </section>
    ` : ''}

    ${job.error ? `
      <section class="error-panel" aria-labelledby="proc-err-head">
        <div id="proc-err-head" class="error-panel__title">Process failure</div>
        <pre class="error-panel__body">${escapeHtml(job.error)}</pre>
      </section>
    ` : ''}

    <section class="section-block" aria-labelledby="failed-heading">
      <div class="section-block__head">
        <h2 id="failed-heading">Failed and reverted packages</h2>
        <span class="section-block__count">${failedCount}</span>
      </div>
      ${job.failed.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state__title">No failed packages recorded</div>
          <p class="empty-state__body">Every attempted package either passed tests or no failures occurred before exit.</p>
        </div>
      ` : `
        <div class="table-wrap">
          <table class="spec">
            <thead>
              <tr>
                <th scope="col">Subproject</th>
                <th scope="col">Package</th>
                <th scope="col">Current</th>
                <th scope="col">Wanted</th>
                <th scope="col">Latest</th>
                <th scope="col">Outcome</th>
                <th scope="col">Risk</th>
                <th scope="col">Failure reason</th>
              </tr>
            </thead>
            <tbody>
              ${job.failed.map((pkg) => `
                <tr>
                  <td class="code">${escapeHtml(pkg.subproject || '.')}</td>
                  <td class="code code-accent">${escapeHtml(pkg.name)}</td>
                  <td class="code num">${escapeHtml(pkg.current)}</td>
                  <td class="code num">${escapeHtml(pkg.wanted || '-')}</td>
                  <td class="code num">${escapeHtml(pkg.latest || '-')}</td>
                  <td><span class="state-tag state-tag--failed">${escapeHtml(pkg.status === 'reverted' ? 'Reverted' : 'Failed')}</span></td>
                  <td>${pkg.risk ? `<span class="state-tag${pkg.risk === 'risky' ? ' state-tag--risky' : ''}">${escapeHtml(pkg.risk === 'risky' ? 'Risky' : 'Safe')}</span>` : '-'}</td>
                  <td class="err-cell">${escapeHtml(pkg.error || 'Tests or install failed')}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
    </section>

    <section class="section-block" aria-labelledby="remaining-heading">
      <div class="section-block__head">
        <h2 id="remaining-heading">Remaining packages to update</h2>
        <span class="section-block__count">${remainingCount}</span>
      </div>
      ${job.remaining.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state__title">No remaining outdated packages</div>
          <p class="empty-state__body">Nothing left in npm outdated for this request.</p>
        </div>
      ` : `
        <div class="table-wrap">
          <table class="spec">
            <thead>
              <tr>
                <th scope="col">Subproject</th>
                <th scope="col">Package</th>
                <th scope="col">Current</th>
                <th scope="col">Wanted</th>
                <th scope="col">Latest</th>
                <th scope="col">Change type</th>
              </tr>
            </thead>
            <tbody>
              ${job.remaining.map((pkg) => `
                <tr>
                  <td class="code">${escapeHtml(pkg.subproject || '.')}</td>
                  <td class="code code-accent">${escapeHtml(pkg.name)}</td>
                  <td class="code num">${escapeHtml(pkg.current)}</td>
                  <td class="code num">${escapeHtml(pkg.wanted)}</td>
                  <td class="code num">${escapeHtml(pkg.latest)}</td>
                  <td><span class="state-tag${pkg.isMajor ? ' state-tag--risky' : ''}">${pkg.isMajor ? 'Major' : 'Minor or patch'}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
    </section>

    <section class="section-block" aria-labelledby="passed-heading">
      <div class="section-block__head">
        <h2 id="passed-heading">Passed packages</h2>
        <span class="section-block__count">${passedCount}</span>
      </div>
      ${job.passed.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state__title">No packages updated in this run</div>
          <p class="empty-state__body">Either all dependencies were already current or updates could not pass verification.</p>
        </div>
      ` : `
        <div class="table-wrap">
          <table class="spec">
            <thead>
              <tr>
                <th scope="col">Subproject</th>
                <th scope="col">Package</th>
                <th scope="col">Previous</th>
                <th scope="col">Updated to</th>
                <th scope="col">Risk</th>
              </tr>
            </thead>
            <tbody>
              ${job.passed.map((pkg) => `
                <tr>
                  <td class="code">${escapeHtml(pkg.subproject || '.')}</td>
                  <td class="code code-accent">${escapeHtml(pkg.name)}</td>
                  <td class="code num">${escapeHtml(pkg.from)}</td>
                  <td class="code num">${escapeHtml(pkg.to)}</td>
                  <td>${pkg.risk ? `<span class="state-tag${pkg.risk === 'risky' ? ' state-tag--risky' : ''}">${escapeHtml(pkg.risk === 'risky' ? 'Risky' : 'Safe')}</span>` : '-'}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `}
    </section>
  `;

  const logsSection = `
    <section class="section-block" aria-labelledby="logs-heading">
      <div class="section-block__head">
        <h2 id="logs-heading">Execution logs</h2>
        <span class="section-block__count">${combinedLogs.length} lines</span>
      </div>
      <div class="filter-bar">
        <div class="search-form">
          <label class="visually-hidden" for="log-filter">Filter log lines</label>
          <input class="field" id="log-filter" type="search" placeholder="Search log lines">
        </div>
        <label class="check-toggle">
          <input type="checkbox" id="log-errors-only">
          <span>Errors and failures only</span>
        </label>
        <button class="btn btn--secondary" type="button" data-copy-target="raw-logs">Copy logs</button>
      </div>
      ${combinedLogs.length === 0 ? `
        <div class="empty-state">
          <div class="empty-state__title">No log output captured</div>
          <p class="empty-state__body">Stdout and stderr were empty for this request.</p>
        </div>
      ` : `
        <div class="log-viewer" id="log-viewer" role="region" aria-label="Execution logs">
          ${combinedLogs.map((line, i) => `
            <div class="log-line${line.isErr ? ' log-line--err' : ''}" data-err="${line.isErr ? '1' : '0'}">
              <span class="log-line__no">${i + 1}</span>
              <span class="log-line__text">${escapeHtml(line.text)}</span>
            </div>
          `).join('')}
        </div>
        <textarea id="raw-logs" class="visually-hidden" readonly>${escapeHtml(combinedLogs.map((l) => l.text).join('\n'))}</textarea>
      `}
    </section>
  `;

  const llmSection = `
    <section class="handoff-card" aria-labelledby="llm-heading">
      <div class="handoff-card__head">
        <div>
          <h2 id="llm-heading">Share with an LLM coding agent</h2>
          <p class="handoff-card__desc">Give an agent the direct Markdown URL, fetch the JSON payload, or copy the prompt below so it can resolve breaking changes that automated updates could not apply.</p>
        </div>
        <div class="handoff-card__actions">
          <button class="btn btn--primary" type="button" data-copy-target="llm-markdown">Copy fix prompt</button>
          <button class="btn btn--secondary" type="button" data-copy-text="${escapeHtml(curlCmd)}">Copy curl command</button>
          <a class="btn btn--quiet" href="${escapeHtml(job.llmContextUrl)}">Open Markdown</a>
          <a class="btn btn--quiet" href="${escapeHtml(job.jsonUrl)}">Open JSON</a>
        </div>
      </div>
      <dl class="meta-grid" style="margin-top: 0; margin-bottom: var(--space-md);">
        <div class="meta-item">
          <dt>Shareable report URL</dt>
          <dd class="code"><a href="${escapeHtml(shareUrl)}">${escapeHtml(shareUrl)}</a></dd>
        </div>
        <div class="meta-item">
          <dt>Agent Markdown endpoint</dt>
          <dd class="code"><a href="${escapeHtml(mdUrl)}">${escapeHtml(mdUrl)}</a></dd>
        </div>
        <div class="meta-item">
          <dt>Structured JSON endpoint</dt>
          <dd class="code"><a href="${escapeHtml(jsonUrl)}">${escapeHtml(jsonUrl)}</a></dd>
        </div>
      </dl>
      <pre class="code-block" id="llm-markdown">${escapeHtml(llmMarkdown)}</pre>
    </section>
  `;

  const body = `
    <div class="report-head">
      <div>
        <h1 class="report-head__title">${escapeHtml(job.repository)}</h1>
        <p class="report-head__sub">Request <span class="code">${escapeHtml(job.jobId)}</span> started ${escapeHtml(formatDate(job.startedAt))}.</p>
        <p class="status-live" id="copy-feedback" aria-live="polite"></p>
      </div>
      <div class="report-head__actions">
        <button class="btn btn--primary" type="button" data-copy-target="llm-prompt-hidden">Copy LLM fix prompt</button>
        <button class="btn btn--secondary" type="button" data-copy-text="${escapeHtml(shareUrl)}">Copy share link</button>
        <a class="btn btn--quiet" href="${escapeHtml(job.llmContextUrl)}">Markdown</a>
        <a class="btn btn--quiet" href="${escapeHtml(job.jsonUrl)}">JSON</a>
      </div>
    </div>

    <textarea id="llm-prompt-hidden" class="visually-hidden" readonly>${escapeHtml(llmMarkdown)}</textarea>

    <dl class="meta-grid">
      <div class="meta-item">
        <dt>Run status</dt>
        <dd><span class="state-tag state-tag--${escapeHtml(job.status)}">${escapeHtml(statusLabel(job.status))}</span></dd>
      </div>
      <div class="meta-item">
        <dt>Base branch</dt>
        <dd class="code">${escapeHtml(job.request?.baseBranch || 'default')}</dd>
      </div>
      <div class="meta-item">
        <dt>Platform</dt>
        <dd class="code">${escapeHtml(job.request?.platform || 'unknown')}</dd>
      </div>
      <div class="meta-item">
        <dt>Mode</dt>
        <dd>${job.request?.safeMode === false ? 'Standard' : 'Safe mode'}${job.request?.minorOnly ? ', minor only' : ''}</dd>
      </div>
      ${job.request?.ticketNo ? `
      <div class="meta-item">
        <dt>Ticket</dt>
        <dd class="code">${escapeHtml(job.request.ticketNo)}</dd>
      </div>` : ''}
      ${job.prUrl ? `
      <div class="meta-item">
        <dt>Pull request</dt>
        <dd><a href="${escapeHtml(job.prUrl)}" target="_blank" rel="noopener noreferrer">Open pull request</a></dd>
      </div>` : ''}
    </dl>

    <section class="stat-strip" aria-label="Request summary">
      <div class="stat">
        <div class="stat__label">Passed</div>
        <div class="stat__value${passedCount > 0 ? ' stat__value--success' : ''}">${passedCount}</div>
      </div>
      <div class="stat">
        <div class="stat__label">Failed or reverted</div>
        <div class="stat__value${failedCount > 0 ? ' stat__value--error' : ''}">${failedCount}</div>
      </div>
      <div class="stat">
        <div class="stat__label">Remaining</div>
        <div class="stat__value${remainingCount > 0 ? ' stat__value--accent' : ''}">${remainingCount}</div>
      </div>
      <div class="stat">
        <div class="stat__label">Duration</div>
        <div class="stat__value">${escapeHtml(formatDuration(job.durationMs))}</div>
      </div>
    </section>

    <nav class="tabbar" aria-label="Report sections">
      <a class="tabbar__tab" href="${escapeHtml(job.reportUrl)}?tab=packages"${tab === 'packages' ? ' aria-current="page"' : ''}>Packages (${passedCount + failedCount + remainingCount})</a>
      <a class="tabbar__tab" href="${escapeHtml(job.reportUrl)}?tab=logs"${tab === 'logs' ? ' aria-current="page"' : ''}>Logs (${combinedLogs.length})</a>
      <a class="tabbar__tab" href="${escapeHtml(job.reportUrl)}?tab=llm"${tab === 'llm' ? ' aria-current="page"' : ''}>LLM handoff</a>
    </nav>

    ${tab === 'packages' ? packagesSection : ''}
    ${tab === 'logs' ? logsSection : ''}
    ${tab === 'llm' ? llmSection : ''}
  `;

  const script = `
    (function () {
      var feedback = document.getElementById('copy-feedback');
      function announce(msg) {
        if (!feedback) return;
        feedback.textContent = msg;
        clearTimeout(feedback._t);
        feedback._t = setTimeout(function () { feedback.textContent = ''; }, 3200);
      }
      function copyText(text, label) {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () {
            announce(label + ' copied to clipboard.');
          }, function () {
            announce('Clipboard access was denied. Open the Markdown link to copy manually.');
          });
        } else {
          announce('Clipboard API unavailable. Open the Markdown link to copy manually.');
        }
      }
      document.querySelectorAll('[data-copy-target]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var el = document.getElementById(btn.getAttribute('data-copy-target'));
          if (!el) return;
          var text = 'value' in el ? el.value : el.textContent;
          copyText(text || '', btn.textContent.trim());
        });
      });
      document.querySelectorAll('[data-copy-text]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          copyText(btn.getAttribute('data-copy-text') || '', btn.textContent.trim());
        });
      });
      var filterInput = document.getElementById('log-filter');
      var errToggle = document.getElementById('log-errors-only');
      var viewer = document.getElementById('log-viewer');
      if (viewer && (filterInput || errToggle)) {
        var applyLogFilter = function () {
          var q = filterInput ? filterInput.value.trim().toLowerCase() : '';
          var onlyErr = errToggle ? errToggle.checked : false;
          viewer.querySelectorAll('.log-line').forEach(function (row) {
            var matchErr = !onlyErr || row.getAttribute('data-err') === '1';
            var matchText = !q || (row.textContent || '').toLowerCase().indexOf(q) !== -1;
            row.hidden = !(matchErr && matchText);
          });
        };
        if (filterInput) filterInput.addEventListener('input', applyLogFilter);
        if (errToggle) errToggle.addEventListener('change', applyLogFilter);
      }
    })();
  `;

  return renderShell({
    title: `${job.repository} report - PackUpdate`,
    description: `PackUpdate dependency update report for ${job.repository}: ${passedCount} passed, ${failedCount} failed, ${remainingCount} remaining.`,
    currentPath: 'detail',
    body,
    script
  });
};
