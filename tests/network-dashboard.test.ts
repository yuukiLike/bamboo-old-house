import assert from 'node:assert/strict';
import test from 'node:test';
import { loadDashboardReports } from '../scripts/perf/network-dashboard.mjs';
import { publicDashboard } from '../scripts/perf/network-public.mjs';
import {
  releaseParts,
  validatePostRelease,
} from '../scripts/perf/network-postrelease.mjs';

function postReleaseFixture() {
  const runs = [1, 2, 3].flatMap((iteration) =>
    ['direct', 'link', 'revisit'].map((scenario) => {
      const resources = Object.entries(releaseParts).map(
        ([path, encodedBytes], index) => {
          const m = path.match(/\/([^/]+\.glb)(?:\.(\d+)of(\d+))?\.gz$/);
          assert.ok(m);
          return {
            path,
            model: m[1],
            part: Number(m[2] ?? 1),
            totalParts: Number(m[3] ?? 1),
            encodedBytes,
            responseStatus: 200,
            failed: false,
            incomplete: false,
            startMs: index + 1,
            endMs: index + 101,
            transferBytes: scenario === 'revisit' ? 0 : encodedBytes + 300,
          };
        },
      );
      return {
        iteration,
        scenario,
        resources,
        finalUrl: 'https://yuuki.fans/',
        error: null,
        quality: 'desktop',
        navigation: {
          path: '/',
          responseStatus: 200,
          failed: false,
          incomplete: false,
        },
        ttfbMs: 0.5,
        modelCache: {
          total: 17,
          transferBytes: scenario === 'revisit' ? 0 : 27_423_643,
          counts: { [scenario === 'revisit' ? 'local' : 'network']: 17 },
        },
        navigationType: 'navigate',
        referrer: scenario === 'direct' ? null : 'http://127.0.0.1:4199',
        networkCapture: {
          available: true,
          truncated: false,
          disconnected: false,
        },
        modelsMissing: [],
        duplicateModels: [],
        controlsMs: 150,
        readyMs: 200,
        firstModelMs: 1,
        lastModelMs: 117,
        modelSpanMs: 116,
        modelTransferBytes: scenario === 'revisit' ? 0 : 27_423_643,
      };
    }),
  );
  return {
    adapter: 'bamboo',
    url: 'https://yuuki.fans/',
    flow: 'all',
    source: 'synthetic',
    profile: 'desktop',
    mbps: 0,
    latencyMs: 0,
    cacheProfile: 'temporary-disk',
    browser: '158',
    createdAt: '2026-12-27T00:00:00.000Z',
    iterations: 3,
    runs,
  };
}

type Report = {
  createdAt: string;
  summaryOnly?: boolean;
  cacheProfile: string;
  runs: {
    lastModelMs: number;
    modelTransferBytes: number;
    modelCache: { counts: Record<string, number> };
    resources: {
      model: string;
      endMs: number;
      encodedBytes: number;
      wireStatus?: number;
    }[];
  }[];
};

const load = async (read: Parameters<typeof loadDashboardReports>[0]) =>
  (await loadDashboardReports(read)) as Record<string, Report>;

await test('public perf route uses archived summaries only and keeps the opt-in scene panel separate', async () => {
  const page = await publicDashboard();
  assert.match(page, /<body data-published>/);
  assert.match(page, /name="robots" content="noindex, nofollow"/);
  assert.match(
    page,
    /https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js /,
  );
  assert.match(page, /href="\/cn\?perf=1&amp;perfUI=1"/);
  assert.doesNotMatch(
    page,
    /127\.0\.0\.1|localhost|\/Users\/|\/models\/immutable|<script src=/,
  );
  const data = page.match(/<template id="dataset">([^<]+)<\/template>/)?.[1];
  assert.ok(data);
  assert.doesNotMatch(
    data,
    /referrer|networkCapture|wireStatus|cacheControl|assetOrigin/,
  );
  const reports = JSON.parse(data.replaceAll('&quot;', '"')) as Record<
    string,
    {
      summaryOnly: boolean;
      runs: { scenario: string; controlsMs: number }[];
    }
  >;
  assert.ok(Object.values(reports).every((r) => r.summaryOnly));
  const linkTimes = (id: string) =>
    reports[id].runs
      .filter((r) => r.scenario === 'link')
      .map((r) => r.controlsMs)
      .sort((a, b) => a - b);
  assert.equal(linkTimes('home-disk')[1], 25053);
  assert.equal(linkTimes('home-after')[1], 17897);
  assert.deepEqual(linkTimes('gallery-after'), [17887]);
});

await test('release fingerprint matches the archived 17 model parts and accepts complete production captures', async () => {
  const archived = (await load(async () => null))['after-20'].runs[0];
  const report = postReleaseFixture();
  const parts = (rows: { model: string; encodedBytes: number }[]) =>
    rows.map((r) => r.model + '-' + r.encodedBytes).sort();
  assert.deepEqual(parts(report.runs[0].resources), parts(archived.resources));
  report.runs[1].resources.reverse();
  assert.equal(validatePostRelease(report), report);
});

await test('post-release results reject local, stale, incomplete, mixed and duplicate samples', () => {
  const report = postReleaseFixture();
  for (const change of [
    { url: 'http://127.0.0.1:4175/' },
    { profile: 'mobile' },
    { mbps: 20 },
    { latencyMs: 80 },
    { source: 'https://yuuki.fans/kuwan/' },
    { cacheProfile: 'incognito' },
    { runs: report.runs.slice(0, 8) },
    { createdAt: '2026-01-01T00:00:00.000Z' },
    { summaryOnly: true },
  ])
    assert.throws(() => validatePostRelease({ ...report, ...change }));
  const sample = report.runs[0];
  const resources = sample.resources;
  for (const change of [
    { scenario: 'link' },
    { error: '导航失败' },
    { controlsMs: null },
    { finalUrl: 'http://localhost/' },
    { networkCapture: { available: false } },
    { navigation: null },
    { modelCache: null },
    { modelTransferBytes: 0 },
    { resources: resources.slice(1) },
    { resources: [...resources, resources[0]] },
    ...[
      { path: '/models/architecture.glb' },
      {
        path: resources[0].path.replace(
          /\/[a-f0-9]{20}\//,
          '/00000000000000000000/',
        ),
      },
      { encodedBytes: 1 },
      { failed: true },
      { incomplete: true },
      { assetOrigin: 'https://other.test' },
    ].map((row) => ({
      resources: [{ ...resources[0], ...row }, ...resources.slice(1)],
    })),
  ])
    assert.throws(() =>
      validatePostRelease({
        ...report,
        runs: [{ ...sample, ...change }, ...report.runs.slice(1)],
      }),
    );
});

await test('historical dashboard works without local captures and preserves model bytes on cache hits', async () => {
  const reports = await load(async () => null);
  assert.equal(Object.keys(reports).length, 10);
  assert.equal(reports['home-after'].runs.length, 9);
  assert.equal(reports['gallery-after'].runs.length, 2);
  for (const report of Object.values(reports)) {
    assert.equal(report.summaryOnly, true);
    for (const run of report.runs) {
      const { local, network, revalidated } = run.modelCache.counts;
      assert.equal(run.resources.length, local + network + revalidated);
      assert.equal(
        Math.max(...run.resources.map((r) => r.endMs)),
        run.lastModelMs,
      );
      assert.equal(new Set(run.resources.map((r) => r.model)).size, 7);
      assert.equal(
        run.resources.reduce((sum, r) => sum + r.encodedBytes, 0),
        run.resources.length === 17 ? 27_418_543 : 38_265_124,
      );
    }
  }
  const revisit = reports['after-20'].runs[1];
  assert.equal(revisit.modelTransferBytes, 0);
  assert.equal(revisit.modelCache.counts.local, 17);
  assert.equal(revisit.resources[0].wireStatus, undefined);
});

await test('only complete captures with matching timestamps replace the archive', async () => {
  const archive = await load(async () => null);
  const reports = await load(async (id) => {
    const entry = archive[id];
    return {
      ...entry,
      summaryOnly: false,
      cacheProfile: undefined,
      createdAt: id === 'after-20' ? 'other capture' : entry.createdAt,
      runs: id === 'before-20' ? entry.runs.slice(1) : entry.runs,
    };
  });
  assert.equal(reports['before-20'].summaryOnly, true);
  assert.equal(reports['after-20'].summaryOnly, true);
  assert.equal(reports['live-testing'].summaryOnly, false);
  assert.equal(reports['live-testing'].cacheProfile, 'incognito');
});
