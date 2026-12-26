#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { copyFile, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { validatePostRelease } from './network-postrelease.mjs';
import evidence from '../../docs/performance/optimizations/evidence/network-entry.json' with { type: 'json' };
import parts from '../../docs/performance/optimizations/evidence/network-models.json' with { type: 'json' };

const base = fileURLToPath(
  new URL('../../outputs/performance/', import.meta.url),
);

// Each archived model array follows the corresponding network-entry row.
// Encoded body size is available even on cache hits. Keep it separate from
// the transfer size reported by the browser for this particular visit.
function archivedReport(
  id,
  {
    rows,
    createdAt,
    browser,
    profile,
    mbps,
    latencyMs,
    cacheProfile,
    url,
    source,
  },
) {
  const runs = rows.map((row, i) => {
    const { local, network, revalidated, ...timings } = Object.fromEntries(
      evidence.fields.map((key, field) => [key, row[field]]),
    );
    const resources = parts.measurements[id][i].map(
      ([index, endMs, encodedBytes]) => ({
        model: parts.models[index],
        endMs,
        encodedBytes,
      }),
    );
    return {
      ...timings,
      error: null,
      afterModelsMs: timings.readyMs - timings.lastModelMs,
      resources,
      modelCache: {
        total: resources.length,
        counts: { local, network, revalidated },
      },
    };
  });
  return {
    createdAt,
    browser,
    profile,
    mbps,
    latencyMs,
    cacheProfile,
    url,
    source,
    summaryOnly: true,
    flow: runs.some((r) => r.scenario === 'direct') ? 'all' : 'link',
    iterations: Math.max(...runs.map((r) => r.iteration)),
    runs,
  };
}

async function readCapture(id) {
  // Only postRelease() can replace the published measurement with a raw run.
  if (id === 'home-after') return null;
  try {
    return JSON.parse(await readFile(join(base, id, 'network.json'), 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

export async function loadDashboardReports(read = readCapture) {
  const reports = {};
  for (const [id, entry] of Object.entries(evidence.measurements)) {
    // A later capture in a reused output directory must never change a
    // historical comparison. A partial capture also falls back as a unit.
    const full = await read(id);
    const matches =
      full?.createdAt === entry.createdAt &&
      Array.isArray(full.runs) &&
      full.runs.length === entry.rows.length &&
      full.runs.every(
        (run, i) =>
          run?.iteration === entry.rows[i][0] &&
          run.scenario === entry.rows[i][1] &&
          !run.error &&
          Array.isArray(run.resources) &&
          run.resources.filter((r) => parts.models.includes(r?.model))
            .length === parts.measurements[id][i].length,
      );
    reports[id] = matches
      ? { ...full, cacheProfile: full.cacheProfile ?? entry.cacheProfile }
      : archivedReport(id, entry);
  }
  return reports;
}

// Keep partial runs away from the dashboard. Only a validated capture can
// replace the last accepted production result, including on later rebuilds.
async function postRelease() {
  const { values } = parseArgs({
    options: {
      after: { type: 'string' },
      'measure-after': { type: 'boolean' },
    },
  });
  let input = values.after;
  if (values['measure-after']) {
    if (input !== undefined)
      throw new Error('--measure-after 与 --after 不能同时使用。');
    const output = join(base, 'production-' + Date.now());
    execFileSync(
      process.execPath,
      [
        fileURLToPath(new URL('./network-entry.mjs', import.meta.url)),
        '--url',
        evidence.measurements['home-disk'].url,
        '--iterations',
        '3',
        '--out',
        output,
      ],
      { stdio: 'inherit' },
    );
    input = join(output, 'network.json');
  }
  const directory = join(base, 'home-after');
  const saved = join(directory, 'network.json');
  let raw;
  try {
    raw = await readFile(input ?? saved, 'utf8');
  } catch (error) {
    if (input === undefined && error.code === 'ENOENT') return null;
    throw error;
  }
  const report = validatePostRelease(JSON.parse(raw));
  if (input !== undefined) {
    await mkdir(directory, { recursive: true });
    const temporary = saved + '.' + process.pid + '.tmp';
    await writeFile(temporary, raw);
    await rename(temporary, saved);
  }
  return report;
}

async function main() {
  const { renderNetworkDashboard, renderNetworkReport } =
    await import('./network-report.mjs');
  const reports = await loadDashboardReports();
  const after = await postRelease();
  if (after) reports['home-after'] = after;
  const out = join(base, 'results');
  await mkdir(out, { recursive: true });
  for (const [id, report] of Object.entries(reports)) {
    await writeFile(join(out, id + '.html'), renderNetworkReport(report));
  }
  await copyFile(
    new URL(
      '../../docs/performance/optimizations/evidence/network-entry.json',
      import.meta.url,
    ),
    join(out, 'evidence.json'),
  );
  await writeFile(join(out, 'index.html'), renderNetworkDashboard(reports));
  console.log(join(out, 'index.html'));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
