import { createHash } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import bamboo from './adapters/bamboo-network.mjs';
import archive from '../../docs/performance/optimizations/evidence/network-history.json' with { type: 'json' };
import legacy from '../../docs/performance/optimizations/evidence/network-entry.json' with { type: 'json' };
import parts from '../../docs/performance/optimizations/evidence/network-models.json' with { type: 'json' };

const archivePath = new URL(
  '../../docs/performance/optimizations/evidence/network-history.json',
  import.meta.url,
);
const valid = (n) => Number.isFinite(n) && n >= 0;
function check(condition, message) {
  if (!condition) throw new Error(message);
}

// Keep the original published medians and the forecast inputs frozen.
// Historical scenes loaded all textures up front, without a fullMs mark.
function fromLegacy(id) {
  const { createdAt, profile, mbps, latencyMs, browser, url, source, rows } =
    legacy.measurements[id];
  const house = parts.models.indexOf('architecture.glb');
  const houseBytes = parts.measurements[id][0]
    .filter(([i]) => i === house)
    .reduce((sum, [, , bytes]) => sum + bytes, 0);
  return {
    createdAt,
    profile,
    mbps,
    latencyMs,
    browser,
    houseBytes,
    online: url === 'https://yuuki.fans/',
    gallery: source !== 'synthetic',
    samples: rows.map((row) => {
      const { iteration, scenario, controlsMs, readyMs, modelTransferBytes } =
        Object.fromEntries(legacy.fields.map((key, i) => [key, row[i]]));
      return [
        iteration,
        scenario,
        controlsMs,
        readyMs,
        null,
        modelTransferBytes,
        0,
      ];
    }),
  };
}

const fields = [
  'iteration',
  'scenario',
  'controlsMs',
  'readyMs',
  'fullMs',
  'modelTransferBytes',
  'detailTransferBytes',
];
const scenarios = {
  all: ['direct', 'link', 'revisit'],
  direct: ['direct'],
  link: ['link', 'revisit'],
};
const detailPath = /^\/models\/immutable\/[a-f0-9]{20}\/detail-\d+\.bin$/;

function inspectModels(run) {
  const base = run.resources.filter((row) =>
    bamboo.assets.requiredModels.includes(row.model),
  );
  const details = run.resources.filter((row) => detailPath.test(row.path));
  const rows = [...base, ...details];
  const sum = (items, key) => items.reduce((total, r) => total + r[key], 0);
  for (const model of bamboo.assets.requiredModels) {
    const files = base.filter((r) => r.model === model);
    check(
      files.length > 0 &&
        new Set(files.map((r) => r.part)).size === files.length &&
        files.every((r) => {
          const match = bamboo.assets.modelPath.exec(r.path);
          return (
            match?.[1] === model &&
            Number(match.groups?.part ?? 1) === r.part &&
            Number(match.groups?.total ?? 1) === files.length &&
            r.totalParts === files.length &&
            r.part >= 1 &&
            r.part <= files.length
          );
        }),
      '模型分片不完整或重复',
    );
  }
  check(
    rows.every(
      (r) =>
        !r.assetOrigin &&
        r.responseStatus === 200 &&
        r.failed === false &&
        r.incomplete === false &&
        Number.isSafeInteger(r.encodedBytes) &&
        r.encodedBytes > 0 &&
        valid(r.transferBytes),
    ) &&
      sum(base, 'transferBytes') === run.modelTransferBytes &&
      run.modelCache?.total === base.length,
    '模型传输记录不完整',
  );
  if (details.length || run.textureStatus) {
    check(
      run.textureStatus === 'ready' &&
        valid(run.fullMs) &&
        run.fullMs > 0 &&
        run.textureFailed === 0 &&
        run.detailMissing === 0 &&
        run.detailRetries === 0 &&
        run.textureLoaded === details.length &&
        run.textureTotal === details.length &&
        details.length > 0 &&
        new Set(details.map((r) => r.path)).size === details.length &&
        sum(details, 'transferBytes') === run.detailTransferBytes &&
        sum(rows, 'transferBytes') === run.totalModelTransferBytes,
      '高清包未完整加载、发生重试或使用了原图对照模式',
    );
  } else {
    check(
      run.fullMs == null &&
        run.detailTransferBytes == null &&
        run.totalModelTransferBytes == null,
      '缺少画质状态或高清资源记录',
    );
  }
  const signature = createHash('sha256')
    .update(
      JSON.stringify(
        rows
          .map((r) => [r.path, r.encodedBytes])
          .sort(([a], [b]) => (a === b ? 0 : a < b ? -1 : 1)),
      ),
    )
    .digest('hex');
  return {
    signature,
    houseBytes: sum(
      base.filter((r) => r.model === 'architecture.glb'),
      'encodedBytes',
    ),
  };
}

// Only store whitelisted metrics. Never embed raw requests, URLs, local paths
// or response headers in the public archive.
export function summarizeCapture(report) {
  const {
    adapter,
    profile,
    mbps,
    latencyMs,
    browser,
    url,
    source,
    cacheProfile,
    flow,
    createdAt,
    iterations,
    runs,
  } = report;
  const online = url === 'https://yuuki.fans/';
  const gallery = online && source === 'https://yuuki.fans/kuwan/';
  check(
    adapter === 'bamboo' &&
      !report.summaryOnly &&
      (online || /^http:\/\/127\.0\.0\.1:\d+\/$/.test(url)) &&
      (source === 'synthetic' || gallery) &&
      cacheProfile === 'temporary-disk' &&
      ['mobile', 'desktop'].includes(profile) &&
      valid(mbps) &&
      valid(latencyMs) &&
      /^\d+(?:\.\d+){3}$/.test(browser) &&
      new Date(createdAt).toISOString() === createdAt &&
      Number.isInteger(iterations) &&
      iterations > 0 &&
      iterations <= 10 &&
      Object.hasOwn(scenarios, flow),
    '需要竹屋首页、临时磁盘缓存和完整的原始测试条件',
  );
  const expected = new Set(
    Array.from({ length: iterations }, (_, i) =>
      scenarios[flow].map((s) => [i + 1, s].join('/')),
    ).flat(),
  );
  check(runs.length === expected.size, '缺少完整轮次');
  let manifest;
  const samples = runs.map((run) => {
    const capture = run.networkCapture;
    check(
      Number.isInteger(run.iteration) &&
        typeof run.scenario === 'string' &&
        expected.delete([run.iteration, run.scenario].join('/')) &&
        run.error === null &&
        run.quality === profile &&
        run.finalUrl === url &&
        run.navigationType === 'navigate' &&
        run.navigation?.responseStatus === 200 &&
        run.navigation.failed === false &&
        run.navigation.incomplete === false &&
        (run.scenario === 'direct'
          ? run.referrer === null
          : gallery
            ? run.referrer === 'https://yuuki.fans'
            : /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(run.referrer)) &&
        capture?.available &&
        capture.disconnected === false &&
        capture.truncated === false &&
        run.modelsMissing?.length === 0 &&
        run.duplicateModels?.length === 0 &&
        valid(run.controlsMs) &&
        valid(run.readyMs) &&
        run.readyMs >= run.controlsMs &&
        valid(run.lastModelMs) &&
        run.lastModelMs <= run.controlsMs,
      '存在缺失、重复、失败或非同条件的轮次',
    );
    const assets = inspectModels(run);
    manifest ??= assets;
    check(assets.signature === manifest.signature, '采集期间模型版本发生变化');
    return [
      run.iteration,
      run.scenario,
      run.controlsMs,
      run.readyMs,
      run.fullMs ?? null,
      run.modelTransferBytes,
      run.detailTransferBytes ?? 0,
    ].map((n) => (typeof n === 'number' ? Math.round(n * 10) / 10 : n));
  });
  return {
    signature: manifest.signature,
    capture: {
      createdAt,
      profile,
      mbps,
      latencyMs,
      browser,
      online,
      gallery,
      houseBytes: manifest.houseBytes,
      samples,
    },
  };
}

export function appendCapture(history, metadata, report) {
  const { id, label, change, revision } = metadata;
  check(
    /^[a-z0-9][a-z0-9-]{0,47}$/.test(id ?? ''),
    '请提供版本 --id，使用小写字母、数字和短横线',
  );
  const { signature, capture } = summarizeCapture(report);
  let version = history.find((v) => v.id === id);
  check(
    !history.some((v) =>
      [...(v.legacy ?? []).map(fromLegacy), ...v.captures].some(
        (c) => c.createdAt === capture.createdAt,
      ),
    ),
    '这次采集已归档',
  );
  if (!version) {
    check(
      label?.trim() &&
        label.length <= 24 &&
        change?.trim() &&
        change.length <= 160 &&
        /^[a-f0-9]{7,64}$/.test(revision ?? ''),
      '新增版本请提供 --label、--change 和 --revision（提交或构建摘要）',
    );
    version = { id, label, change, revision, signature, captures: [] };
    history.push(version);
  } else {
    check(
      version.signature === signature,
      '模型指纹与所选版本不符，请检查部署或使用新的版本 ID',
    );
    for (const key of ['label', 'change', 'revision'])
      check(
        metadata[key] === undefined || metadata[key] === version[key],
        '不能覆盖已有版本说明',
      );
  }
  version.captures.push(capture);
}

export function performanceHistory(history = archive) {
  return history.map(
    ({ id, label, change, revision, legacy: ids = [], captures }) => ({
      id,
      label,
      change,
      revision,
      captures: [...ids.map(fromLegacy), ...captures]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .map(({ samples, ...meta }) => ({
          ...meta,
          runs: samples.map((row) =>
            Object.fromEntries(fields.map((key, i) => [key, row[i]])),
          ),
        })),
    }),
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const { values } = parseArgs({
      options: {
        report: { type: 'string', multiple: true },
        id: { type: 'string' },
        label: { type: 'string' },
        change: { type: 'string' },
        revision: { type: 'string' },
      },
    });
    check(values.report?.length, '请用 --report 指定一个或多个 network.json');
    const history = structuredClone(archive);
    for (const file of values.report)
      appendCapture(history, values, JSON.parse(await readFile(file, 'utf8')));
    const output = new URL(archivePath.href + '.' + process.pid + '.tmp');
    const json = JSON.stringify(history, null, 2).replace(
      /\[\s+([0-9]+,\s+"(?:direct|link|revisit)",[\d.,\snull]+)\]/g,
      (_, row) => '[' + row.trim().replace(/\s+/g, ' ') + ']',
    );
    await writeFile(output, json + '\n');
    await rename(output, archivePath);
    console.log(
      '已追加 ' +
        values.report.length +
        ' 份实测记录。运行 pnpm perf:dashboard 更新本机看板。',
    );
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
