import assert from 'node:assert/strict';
import test from 'node:test';
import { releaseEstimates } from '../scripts/perf/network-estimate.mjs';
import {
  renderNetworkDashboard,
  renderNetworkReport,
} from '../scripts/perf/network-report.mjs';
import { loadDashboardReports } from '../scripts/perf/network-dashboard.mjs';

await test('release estimates apply the cold ratio only to the measured model window and the warm absolute gain only to revisits', () => {
  const { link, direct, revisit } = releaseEstimates;
  assert.equal(
    link.controlsMs,
    Math.round(25053 - 18865 * (1 - 11640 / 15763)),
  );
  assert.equal(link.modelTransferBytes, 27_423_643);
  assert.equal(
    direct.controlsMs,
    Math.round(24939 - 18810 * (1 - 11640 / 15763)),
  );
  assert.equal(direct.input.scenario, 'link');
  assert.equal(revisit.controlsMs, 4376 - (4194 - 3987));
  assert.equal(revisit.modelTransferBytes, 0);
});

await test('the offline forecast is isolated from the recorded reports and absent in single-page exports', async () => {
  const reports = await loadDashboardReports(async () => null);
  const html = renderNetworkDashboard(reports);
  const captures = html.match(
    /<template id="dataset">([^<]+)<\/template>/,
  )?.[1];
  assert.ok(captures);
  assert.match(captures, /home-after/);
  assert.doesNotMatch(captures, /cold-model-window-ratio/);
  assert.match(html, /<template id="estimates">[^<]+cold-model-window-ratio/);
  assert.doesNotMatch(
    renderNetworkReport({ runs: [] }),
    /<template id="estimates">/,
  );
});
