import bamboo from './adapters/bamboo-network.mjs';
import evidence from '../../docs/performance/optimizations/evidence/network-entry.json' with { type: 'json' };

// Frozen release fingerprints after normalizing the gzip OS byte. The local
// archive predates normalization and retains the same payload lengths.
export const releaseParts = {
  '/models/immutable/1c93a18f476175b157d5/architecture.glb.1of9.gz': 2593009,
  '/models/immutable/ef23f43d851d1c8b26b3/architecture.glb.2of9.gz': 2996472,
  '/models/immutable/ea645955666d5ca88ba5/architecture.glb.3of9.gz': 3146340,
  '/models/immutable/b8738c8995d9817b4d7f/architecture.glb.4of9.gz': 3132537,
  '/models/immutable/918ee44ff95bd0f85824/architecture.glb.5of9.gz': 2085842,
  '/models/immutable/142fe19dc61902dd28cc/architecture.glb.6of9.gz': 2013862,
  '/models/immutable/98b31bfe8251b6253e8f/architecture.glb.7of9.gz': 2086242,
  '/models/immutable/afc958a152b6a0d8859b/architecture.glb.8of9.gz': 2058237,
  '/models/immutable/db12fe86f1de39197268/architecture.glb.9of9.gz': 334241,
  '/models/immutable/5d649de468545625ead5/background-foliage.glb.gz': 507224,
  '/models/immutable/b00aa84f5c809437002c/bamboo.glb.gz': 1032355,
  '/models/immutable/45fa899ff9ea373b6bdc/dry-fuel.glb.gz': 181283,
  '/models/immutable/63ef43eab2f4358b5f5a/house-landscape.glb.1of3.gz': 1776544,
  '/models/immutable/f2a3e4cf95aed15aabf4/house-landscape.glb.2of3.gz': 1590046,
  '/models/immutable/b3ba0192485e120b673b/house-landscape.glb.3of3.gz': 1030813,
  '/models/immutable/92ba74e6f99d84c06fd3/porch-bamboo.glb.gz': 635408,
  '/models/immutable/700f86ac5fa5246396fd/understory.glb.gz': 218088,
};

const baseline = evidence.measurements['home-disk'];
const expectedPaths = Object.keys(releaseParts);
const valid = (n) => Number.isFinite(n) && n >= 0;

function hasReleaseModels(run) {
  if (!Array.isArray(run.resources)) return false;
  const missing = new Set(expectedPaths);
  const models = run.resources.filter((row) =>
    bamboo.assets.requiredModels.includes(row?.model),
  );
  let transferred = 0;
  for (const row of models) {
    const match = bamboo.assets.modelPath.exec(row.path);
    if (
      !missing.delete(row.path) ||
      row.assetOrigin ||
      row.model !== match?.[1] ||
      row.part !== Number(match.groups?.part ?? 1) ||
      row.totalParts !== Number(match.groups?.total ?? 1) ||
      row.encodedBytes !== releaseParts[row.path] ||
      row.responseStatus !== 200 ||
      row.failed !== false ||
      row.incomplete !== false ||
      !valid(row.startMs) ||
      !valid(row.endMs) ||
      row.startMs > row.endMs ||
      !valid(row.transferBytes)
    )
      return false;
    transferred += row.transferBytes;
  }
  return (
    !missing.size &&
    run.modelCache?.total === expectedPaths.length &&
    run.modelCache.transferBytes === transferred &&
    Object.values(run.modelCache.counts ?? {}).reduce(
      (sum, n) => sum + n,
      0,
    ) === expectedPaths.length &&
    transferred === run.modelTransferBytes &&
    run.firstModelMs === Math.min(...models.map((row) => row.startMs)) &&
    run.lastModelMs === Math.max(...models.map((row) => row.endMs))
  );
}

export function validatePostRelease(report) {
  if (
    !report ||
    report.summaryOnly ||
    report.adapter !== bamboo.id ||
    !['url', 'source', 'profile', 'cacheProfile', 'mbps', 'latencyMs'].every(
      (k) => report[k] === baseline[k],
    ) ||
    report.flow !== 'all' ||
    report.iterations !== 3 ||
    typeof report.browser !== 'string' ||
    !report.browser ||
    !(
      Date.parse(report.createdAt) >
      Date.parse(evidence.measurements['after-20'].createdAt)
    ) ||
    !Array.isArray(report.runs) ||
    report.runs.length !== baseline.rows.length
  )
    throw new Error(
      '新版实测须使用 yuuki.fans 首页、跨站模拟来源、桌面、普通磁盘缓存和不限速的三轮完整采集。',
    );

  const expected = new Set(
    baseline.rows.map(([iteration, scenario]) => iteration + '-' + scenario),
  );
  for (const run of report.runs) {
    const capture = run?.networkCapture;
    if (
      !run ||
      !Number.isInteger(run.iteration) ||
      !expected.delete(run.iteration + '-' + run.scenario) ||
      run.error !== null ||
      run.finalUrl !== baseline.url ||
      run.navigation?.path !== '/' ||
      run.navigation.responseStatus !== 200 ||
      run.navigation.failed !== false ||
      run.navigation.incomplete !== false ||
      run.navigationType !== 'navigate' ||
      run.quality !== 'desktop' ||
      (run.scenario === 'direct'
        ? run.referrer !== null
        : !/^http:\/\/127\.0\.0\.1:\d+$/.test(run.referrer)) ||
      !capture?.available ||
      capture.disconnected !== false ||
      capture.truncated !== false ||
      run.modelsMissing?.length !== 0 ||
      run.duplicateModels?.length !== 0 ||
      ![
        run.ttfbMs,
        run.controlsMs,
        run.readyMs,
        run.firstModelMs,
        run.lastModelMs,
        run.modelSpanMs,
        run.modelTransferBytes,
      ].every(valid) ||
      run.lastModelMs > run.controlsMs ||
      run.controlsMs > run.readyMs ||
      run.modelSpanMs !== run.lastModelMs - run.firstModelMs
    )
      throw new Error(
        '新版实测需要三轮成功的直接打开、跨页进入和复访，且每次导航与计时证据完整。',
      );
    if (!hasReleaseModels(run))
      throw new Error(
        '缺少本次优化的 17 个模型分片，或路径、体积与原始记录不符。请确认新版已在正式站生效。',
      );
  }
  return report;
}
