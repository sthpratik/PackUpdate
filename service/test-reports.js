/**
 * Self-check for shareable PackUpdate report views and LLM handoff endpoints
 */
const assert = require('assert');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'packupdate-report-test-'));
process.env.REPORTS_DIR = tmpDir;

const app = require('./dist/index').default;
const { updateService } = require('./dist/services/updateService');

const request = (port, urlPath) =>
  new Promise((resolve, reject) => {
    http.get({ hostname: '127.0.0.1', port, path: urlPath }, (res) => {
      let body = '';
      res.on('data', (chunk) => { body += chunk; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    }).on('error', reject);
  });

async function run() {
  const sampleJob = {
    jobId: 'job-demo-1234',
    status: 'failed',
    repository: 'acme/web-app',
    request: {
      repository: 'acme/web-app',
      platform: 'github',
      baseBranch: 'main',
      ticketNo: 'ENG-42',
      safeMode: true,
      minorOnly: false,
      passes: 1
    },
    startedAt: '2026-12-08T12:00:00.000Z',
    completedAt: '2026-12-08T12:01:15.000Z',
    durationMs: 75000,
    output: 'Updating lodash...\nLatest version 5.0.0 failed: TypeError: <script>alert(1)</script>',
    stderr: 'ERR! Test suite failed',
    error: 'Process exited with code 1',
    passed: [{ name: 'chalk', from: '4.1.2', to: '4.1.3', risk: 'safe' }],
    failed: [{ name: 'webpack', current: '4.46.0', wanted: '4.47.0', latest: '5.95.0', status: 'reverted', risk: 'risky', error: 'npm test failed: <script>bad()</script>' }],
    remaining: [{ name: 'webpack', current: '4.46.0', wanted: '4.47.0', latest: '5.95.0', isMajor: true }],
    reportUrl: '/reports/job-demo-1234',
    llmContextUrl: '/reports/job-demo-1234.md',
    jsonUrl: '/reports/job-demo-1234.json'
  };

  updateService.saveJob(sampleJob);

  const server = app.listen(0);
  const { port } = server.address();

  try {
    const indexRes = await request(port, '/reports');
    assert.strictEqual(indexRes.status, 200);
    assert(indexRes.body.includes('acme/web-app'));
    assert(indexRes.body.includes('/assets/styles/report.css'));

    const detailRes = await request(port, '/reports/job-demo-1234');
    assert.strictEqual(detailRes.status, 200);
    assert(detailRes.body.includes('webpack'));
    assert(detailRes.body.includes('chalk'));
    assert(!detailRes.body.includes('<script>bad()</script>'), 'Must HTML-escape failure errors');

    const logsRes = await request(port, '/reports/job-demo-1234?tab=logs');
    assert.strictEqual(logsRes.status, 200);
    assert(logsRes.body.includes('[stderr] ERR! Test suite failed'));
    assert(!logsRes.body.includes('<script>alert(1)</script>'), 'Must HTML-escape log output');

    const mdRes = await request(port, '/reports/job-demo-1234.md');
    assert.strictEqual(mdRes.status, 200);
    assert(mdRes.headers['content-type'].includes('text/markdown'));
    assert(mdRes.body.includes('# PackUpdate Fix Request: acme/web-app'));
    assert(mdRes.body.includes('## Failed or reverted packages (1)'));
    assert(mdRes.body.includes('## Remaining packages to update (1)'));
    assert(mdRes.body.includes('## Instructions for the LLM agent'));

    const jsonRes = await request(port, '/reports/job-demo-1234.json');
    assert.strictEqual(jsonRes.status, 200);
    const payload = JSON.parse(jsonRes.body);
    assert.strictEqual(payload.jobId, 'job-demo-1234');
    assert.strictEqual(payload.summary.passedCount, 1);
    assert.strictEqual(payload.summary.failedCount, 1);
    assert.strictEqual(payload.summary.remainingCount, 1);
    assert(typeof payload.llmPromptMarkdown === 'string' && payload.llmPromptMarkdown.length > 0);

    const missingRes = await request(port, '/reports/does-not-exist');
    assert.strictEqual(missingRes.status, 404);
    assert(missingRes.body.includes('Report not found'));

    const cssRes = await request(port, '/assets/styles/report.css');
    assert.strictEqual(cssRes.status, 200);
    assert(cssRes.body.includes('Hallmark'));

    console.log('All report & LLM handoff checks passed.');
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
