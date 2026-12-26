import { writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { loadDashboardReports } from './network-dashboard.mjs';
import { renderNetworkDashboard } from './network-report.mjs';

// Always rebuild from the checked-in summaries. Raw captures in outputs/
// include request-level evidence that belongs only in the local dashboard.
export async function publicDashboard() {
  const reports = await loadDashboardReports(async () => null);
  for (const [id, report] of Object.entries(reports)) {
    if (!report.summaryOnly) throw new Error('Unexpected raw capture: ' + id);
    if (report.url !== 'https://yuuki.fans/') {
      report.url = ['worker-memory', 'gallery-mobile'].includes(id)
        ? '本机 Workers 预览'
        : '本机 Vite 预览';
    }
    if (!['synthetic', 'https://yuuki.fans/kuwan/'].includes(report.source))
      report.source = '本机画廊';
  }
  if (!reports['home-after']) throw new Error('Missing published measurements');
  return renderNetworkDashboard(reports, { published: true });
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const html = await publicDashboard();
  await writeFile(
    new URL('../../dist/client/perf.html', import.meta.url),
    html,
  );
  console.log('Published dashboard /perf ·', Buffer.byteLength(html), 'bytes');
}
