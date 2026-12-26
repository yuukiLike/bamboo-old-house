import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendCapture,
  performanceHistory,
  summarizeCapture,
} from '../scripts/perf/network-history.mjs';
import { createHistoryView } from '../scripts/perf/network-history-view.mjs';
import { releaseParts } from '../scripts/perf/network-postrelease.mjs';
import { publicDashboard } from '../scripts/perf/network-public.mjs';

function capture() {
  const resources = Object.entries(releaseParts).map(([path, encodedBytes]) => {
    const match = path.match(/\/([^/]+\.glb)(?:\.(\d+)of(\d+))?\.gz$/)!;
    return {
      path,
      model: match[1],
      part: Number(match[2] ?? 1),
      totalParts: Number(match[3] ?? 1),
      encodedBytes,
      transferBytes: encodedBytes + 300,
      responseStatus: 200,
      failed: false,
      incomplete: false,
    };
  });
  const url = 'http://127.0.0.1:4175/';
  return {
    createdAt: '2026-12-28T01:10:00.000Z',
    adapter: 'bamboo',
    profile: 'desktop',
    cacheProfile: 'temporary-disk',
    browser: '158.0.8127.18',
    source: 'synthetic',
    url,
    flow: 'direct',
    iterations: 1,
    mbps: 20,
    latencyMs: 80,
    runs: [
      {
        scenario: 'direct',
        iteration: 1,
        quality: 'desktop',
        finalUrl: url,
        error: null,
        navigationType: 'navigate',
        referrer: null,
        navigation: { failed: false, incomplete: false, responseStatus: 200 },
        modelsMissing: [],
        duplicateModels: [],
        networkCapture: {
          available: true,
          disconnected: false,
          truncated: false,
        },
        controlsMs: 10500,
        readyMs: 11500,
        lastModelMs: 9000,
        modelTransferBytes: 27423643,
        modelCache: { total: 17 },
        resources,
      },
    ],
  };
}
const metadata = {
  id: 'next',
  label: '下一版',
  change: '测试新增版本',
  revision: '1234567',
};
await test('history appends a version and a retest without overwriting earlier captures', () => {
  const history: NonNullable<Parameters<typeof performanceHistory>[0]> = [];
  const data = capture();
  appendCapture(history, metadata, data);
  assert.throws(() => appendCapture(history, metadata, data), /已归档/);
  const later = capture();
  later.createdAt = '2026-12-29T01:10:00.000Z';
  later.runs[0].controlsMs = 10200;
  later.runs[0].resources.reverse();
  appendCapture(history, { id: 'next' }, later);
  const records = performanceHistory(history);
  assert.equal(records.length, 1);
  assert.deepEqual(
    records[0].captures.map(
      (c: { runs: { controlsMs: number }[] }) => c.runs[0].controlsMs,
    ),
    [10200, 10500],
  );
  assert.equal(records[0].captures[0].houseBytes, 20446782);
  assert.doesNotMatch(
    JSON.stringify(records),
    /127\.0\.0\.1|immutable|referrer|signature/,
  );
});
await test('history rejects incomplete navigation, wrong assets, fallback, failed and duplicated runs', () => {
  for (const bad of [
    { iterations: 2 },
    { url: 'https://wrong.example/' },
    { cacheProfile: 'incognito' },
    { profile: 'mobile' },
    { summaryOnly: true },
  ]) {
    assert.throws(() => summarizeCapture({ ...capture(), ...bad }));
  }
  const original = capture().runs[0];
  for (const bad of [
    { error: 'failed' },
    { controlsMs: null },
    { textureStatus: 'original' },
    { textureStatus: 'degraded' },
    { modelTransferBytes: 0 },
    { resources: original.resources.slice(1) },
    { resources: [...original.resources.slice(0, -1), original.resources[0]] },
  ]) {
    assert.throws(() =>
      summarizeCapture({ ...capture(), runs: [{ ...original, ...bad }] }),
    );
  }
  const history: NonNullable<Parameters<typeof performanceHistory>[0]> = [];
  appendCapture(history, metadata, capture());
  const changed = capture();
  changed.createdAt = '2026-12-29T01:10:00.000Z';
  const r = changed.runs[0].resources[0];
  r.path = r.path.replace(/\/[a-f0-9]{20}\//, '/00000000000000000000/');
  assert.throws(() => appendCapture(history, { id: 'next' }, changed), /指纹/);
  assert.equal(performanceHistory(history)[0].captures.length, 1);
});
await test('public history uses independent medians, separates environments and preserves older split runs', async () => {
  const page = await publicDashboard();
  const serialized = page.match(
    /<template id="history">([^<]+)<\/template>/,
  )?.[1];
  assert.ok(serialized);
  assert.doesNotMatch(
    serialized,
    /networkCapture|assetOrigin|referrer|immutable|signature|127\.0\.0\.1/,
  );
  const versions = JSON.parse(serialized.replaceAll('&quot;', '"'));
  // Keep the assertion scoped to the first three releases even when
  // later measurements are appended to an existing release.
  const original = versions
    .slice(0, 3)
    .map((v: { captures: { createdAt: string }[] }) => ({
      ...v,
      captures: v.captures.filter(
        (c) => c.createdAt <= '2026-12-26T16:24:14.663Z',
      ),
    }));
  const view = createHistoryView(original, {
    esc: String,
    icon: String,
    button: String,
    select: String,
    time: String,
    size: String,
    unit: String,
    percent: String,
    scenarios: { direct: '直接', link: '跨页', revisit: '复访' },
  });
  const result = view.model();
  assert.deepEqual(
    result.rows.slice(0, 3).map((r: { house: number }) => r.house),
    [25873476, 20446782, 8580722],
  );
  assert.equal(result.group.online, false);
  assert.equal(result.rows[0].controls, 20047);
  assert.equal(result.rows[1].controls, 15347.3);
  assert.equal(result.rows[2].base, 15556383);
  assert.equal(result.rows[2].total, 28452211);
  assert.equal(result.rows[0].full, null);
  view.update('history-date-1', '1');
  assert.equal(view.model().rows[1].controls, 15276);
  view.update('history-baseline', '1');
  assert.equal(view.model().baseline.i, 1);
  view.update('history-scenario', 'revisit');
  assert.equal(view.model().rows[0].total, 2100);
  assert.equal(view.model().rows[2].total, 0);
});

await test('a fourth version joins the chart without merging laboratory and live samples', () => {
  const settings = {
    esc: String,
    icon: String,
    button: String,
    select: String,
    time: String,
    size: String,
    unit: String,
    percent: String,
    scenarios: { direct: '直接', link: '跨页', revisit: '复访' },
  };
  const data = capture();
  const history: NonNullable<Parameters<typeof performanceHistory>[0]> = [];
  appendCapture(history, metadata, data);
  const sample = performanceHistory(history)[0].captures[0];
  const versions = Array.from({ length: 4 }, (_, i) => ({
    label: '版本' + i,
    id: 'v' + i,
    change: '渲染改进',
    revision: '1234567',
    captures: [sample, ...(i === 0 ? [{ ...sample, online: true }] : [])],
  }));
  const view = createHistoryView(versions, settings);
  assert.equal(view.model().current.i, 3);
  assert.equal(view.model().measured.length, 4);
  assert.match(view.render(), /版本3/);
  view.update('history-baseline', '2');
  assert.equal(view.model().baseline.i, 2);
  view.update('history-group', '1');
  assert.equal(view.model().measured.length, 1);
  assert.match(view.render(), /暂无实测/);

  const mobile = {
    ...sample,
    online: true,
    profile: 'mobile',
    mbps: 0,
    latencyMs: 0,
    runs: [{ ...sample.runs[0], scenario: 'link' }],
  };
  versions[0].captures.push(mobile);
  versions[3].captures.push({ ...mobile, gallery: true });
  const phone = () => createHistoryView(versions, settings, 'mobile').model();
  assert.equal(phone().group.online, false);
  versions[3].captures.push(mobile);
  assert.equal(phone().group.online, true);
  assert.equal(phone().group.gallery, false);
  assert.equal(phone().current.i, 3);
  assert.equal(phone().measured.length, 2);
  assert.equal(
    createHistoryView(versions, settings, 'desktop').model().group.online,
    false,
  );
  assert.equal(
    createHistoryView(versions, settings).model().group.online,
    false,
  );
});

await test('progressive history accounts for detail bytes independently and rejects incomplete upgrades', () => {
  const raw = capture();
  const base = raw.runs[0];
  const detail = {
    ...base.resources[0],
    model: null,
    path: '/models/immutable/0123456789abcdef0123/detail-1.bin',
    encodedBytes: 900,
    transferBytes: 1200,
  };
  const run = {
    ...base,
    textureStatus: 'ready',
    fullMs: 13200,
    textureFailed: 0,
    detailMissing: 0,
    detailRetries: 0,
    textureTotal: 1,
    textureLoaded: 1,
    detailTransferBytes: 1200,
    totalModelTransferBytes: base.modelTransferBytes + 1200,
    resources: [...base.resources, detail],
  };
  const result = summarizeCapture({ ...raw, runs: [run] });
  assert.deepEqual(
    result.capture.samples[0].slice(-3),
    [13200, 27423643, 1200],
  );
  for (const bad of [
    { textureStatus: 'degraded' },
    { textureLoaded: 0 },
    { detailMissing: 1 },
    { detailRetries: 1 },
    { fullMs: null },
    { detailTransferBytes: 0 },
    { totalModelTransferBytes: base.modelTransferBytes },
  ]) {
    assert.throws(() =>
      summarizeCapture({ ...raw, runs: [{ ...run, ...bad }] }),
    );
  }
});
