#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { devNull } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { normalizeCacheHeaders } from './network-metrics.mjs';

const exec = promisify(execFile);
const usage = `node scripts/perf/network-http.mjs [options]  (curl >= 7.83)
  --url URL         Page GET, up to 2 MiB (default http://127.0.0.1:4175/cn)
  --asset /PATH     Also GET this same-origin asset, up to 32 MiB. Repeatable.
  --iterations N    Full GETs per target, 1..30 (default 3)
  --timeout SEC     Timeout per GET, 1..180 (default 30)
  --revalidate      Extra conditional GET if a direct response has an ETag
  --out DIRECTORY   New directory for network-http.json
Each GET starts a new curl process. DNS and edge caches may already be warm.
With curl < 8.4, size limits apply only when the response size is known up front.`;

export function parseOptions(args) {
  const { values } = parseArgs({
    args,
    options: {
      url: { type: 'string', default: 'http://127.0.0.1:4175/cn' },
      asset: { type: 'string', multiple: true },
      iterations: { type: 'string', default: '3' },
      timeout: { type: 'string', default: '30' },
      revalidate: { type: 'boolean', default: false },
      out: { type: 'string' },
    },
  });
  function integer(name, max) {
    const value = values[name];
    if (!/^\d+$/.test(value) || +value < 1 || +value > max)
      throw new Error(`--${name} must be an integer in 1..${max}`);
    return +value;
  }
  const page = new URL(values.url);
  if (
    !['https:', 'http:'].includes(page.protocol) ||
    page.username ||
    page.password
  )
    throw new Error('--url requires an HTTP(S) URL without credentials');
  const assets = (values.asset ?? []).map((path) => {
    const url = new URL(path, page);
    if (
      !/^\/[^/\\]/.test(path) ||
      url.origin !== page.origin ||
      url.username ||
      url.password
    )
      throw new Error('--asset requires a same-origin absolute path');
    return url;
  });
  return {
    targets: [page, ...assets],
    iterations: integer('iterations', 30),
    timeout: integer('timeout', 180),
    revalidate: values.revalidate,
    out: values.out ?? `outputs/performance/http-${Date.now()}`,
  };
}

const label = (url) => url.origin + url.pathname;
const ms = (seconds) => Math.round(seconds * 1e6) / 1000;
const curlErrors = {
  6: 'DNS lookup failed',
  7: 'connection failed',
  18: 'partial response',
  28: 'timeout',
  35: 'TLS handshake failed',
  47: 'redirect limit',
  60: 'certificate verification failed',
  63: 'size limit',
};

// Keep an allowlist. Raw curl output includes query strings, cookies, IPs and
// certificates. Even curl errors can contain the full URL.
export function readSample({ response: r, headers }, conditional = false) {
  const get = (name) => headers[name]?.join(', ').slice(0, 512) ?? null;
  const evidence = normalizeCacheHeaders({
    'cf-cache-status': get('cf-cache-status'),
    age: get('age'),
    'content-encoding': get('content-encoding'),
    'cache-control': get('cache-control'),
  });
  const ok = r.http_code === 200 || (conditional && r.http_code === 304);
  const error = r.exitcode
    ? `curl ${r.exitcode} (${curlErrors[r.exitcode] ?? 'transfer failed'})`
    : ok
      ? null
      : `HTTP ${r.http_code}`;
  // curl sums timings across redirects. Never subtract mixed connection phases.
  const direct = !r.num_redirects && !r.exitcode;
  const firstByte = !r.exitcode && r.time_starttransfer > 0;
  return {
    error,
    status: r.http_code || null,
    protocol: r.http_version === '0' ? null : r.http_version,
    finalUrl: label(new URL(r.url_effective)),
    redirects: r.num_redirects,
    timingsMs: {
      redirect: ms(r.time_redirect),
      dns: direct ? ms(r.time_namelookup) : null,
      tcp:
        direct && r.http_version !== '3'
          ? ms(r.time_connect - r.time_namelookup)
          : null,
      tls:
        direct && r.time_appconnect
          ? ms(r.time_appconnect - r.time_connect)
          : null,
      wait:
        direct && firstByte
          ? ms(r.time_starttransfer - r.time_pretransfer)
          : null,
      ttfb: firstByte ? ms(r.time_starttransfer) : null,
      download: firstByte ? ms(r.time_total - r.time_starttransfer) : null,
      total: ms(r.time_total),
    },
    bodyBytes: r.size_download,
    contentType: get('content-type')?.split(';')[0] ?? null,
    contentEncoding: evidence.contentEncoding,
    cacheControl: evidence.cacheControl,
    hasEtag: Boolean(get('etag')),
    cfCacheStatus: evidence.edge,
    cfColo: get('cf-ray')?.match(/-([A-Z]{3})$/)?.[1] ?? null,
    ageSeconds: evidence.age,
  };
}

async function request(url, timeout, limit, etag) {
  const args = [
    '--disable',
    '--silent',
    '--globoff',
    '--proto',
    '=http,https',
    '--max-time',
    String(timeout),
    '--max-filesize',
    limit,
    // Discard the encoded body. Even a curl without Brotli can measure its bytes.
    '--header',
    'Accept-Encoding: br, gzip',
    '--output',
    devNull,
    '--write-out',
    '{"response":%{json},"headers":%{header_json}}',
    // Never forward a validator to a redirect destination.
    ...(etag
      ? ['--header', `If-None-Match: ${etag}`]
      : ['--location', '--max-redirs', '5']),
    '--url',
    url.href,
  ];
  const { stdout } = await exec('curl', args, {
    timeout: (timeout + 2) * 1000,
  }).catch((error) => {
    if (error.code === 'ENOENT') throw new Error('Install curl >= 7.83');
    return error;
  });
  try {
    const raw = JSON.parse(stdout);
    const sample = readSample(raw, Boolean(etag));
    const tag = raw.headers.etag?.[0];
    const validator =
      !sample.error &&
      !sample.redirects &&
      /^(?:W\/)?"[!#-~]{0,512}"$/.test(tag)
        ? tag
        : null;
    return { sample, validator };
  } catch {
    return {
      sample: {
        status: null,
        error: 'Missing curl data. Check curl >= 7.83 and timeout.',
      },
    };
  }
}

function median(numbers) {
  if (!numbers.length) return null;
  numbers.sort((a, b) => a - b);
  const i = Math.floor(numbers.length / 2);
  return numbers.length % 2 ? numbers[i] : (numbers[i - 1] + numbers[i]) / 2;
}

export async function measureHttp(options, probe = request) {
  const { targets, iterations, timeout, revalidate } = options;
  const results = [];
  for (const [index, url] of targets.entries()) {
    const samples = [];
    const limit = index ? '32M' : '2M';
    let validator;
    for (let i = 0; i < iterations; i++) {
      const result = await probe(url, timeout, limit);
      samples.push(result.sample);
      validator = result.validator;
    }
    const conditional =
      revalidate && validator
        ? (await probe(url, timeout, limit, validator)).sample
        : null;
    const ok = samples.filter((s) => !s.error);
    results.push({
      url: label(url),
      samples,
      conditional,
      medianTtfbMs: median(
        ok.map((s) => s.timingsMs.ttfb).filter(Number.isFinite),
      ),
      medianTotalMs: median(ok.map((s) => s.timingsMs.total)),
    });
  }
  return results;
}

async function main(args) {
  if (args.includes('--help')) return console.log(usage);
  const options = parseOptions(args);
  const { out, iterations, timeout, revalidate } = options;
  await mkdir(dirname(out), { recursive: true });
  await mkdir(out);
  const startedAt = new Date().toISOString();
  const results = await measureHttp(options);
  const file = join(out, 'network-http.json');
  const report = { startedAt, iterations, timeout, revalidate, results };
  await writeFile(file, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
  for (const result of results) {
    const { url, samples, conditional, medianTtfbMs, medianTotalMs } = result;
    const statuses = samples.map(
      (s) => s.error ?? `${s.status}/${s.cfCacheStatus ?? '-'}`,
    );
    const check = revalidate
      ? ` ETag GET ${conditional?.error ?? conditional?.status ?? 'skipped'}`
      : '';
    console.log(
      `${url}  ${statuses.join(' ')}  median TTFB ${medianTtfbMs ?? '-'} ms, total ${medianTotalMs ?? '-'} ms${check}`,
    );
    if (samples.some((s) => s.error) || conditional?.error)
      process.exitCode = 1;
  }
  console.log(file);
}

if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
