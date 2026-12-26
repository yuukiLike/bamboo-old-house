import assert from 'node:assert/strict';
import test from 'node:test';
import {
  measureHttp,
  parseOptions,
  readSample,
} from '../scripts/perf/network-http.mjs';

const response = {
  url_effective: 'https://example.org/cn?private#private',
  remote_ip: 'private',
  http_code: 200,
  http_version: '2',
  exitcode: 0,
  num_redirects: 0,
  time_redirect: 0,
  time_namelookup: 0.015,
  time_connect: 0.04,
  time_appconnect: 0.1,
  time_pretransfer: 0.11,
  time_starttransfer: 0.23,
  time_total: 0.31,
  size_download: 4100,
};

await test('HTTP probes use bounded requests and require explicit same-origin assets', () => {
  assert.equal(parseOptions([]).targets.length, 1);
  for (const args of [
    ['--iterations', '0'],
    ['--timeout', '1.5'],
    ['--timeout', '999'],
    ['--url', 'file:///etc/passwd'],
    ['--url', 'https://key@example.org'],
    ['--asset', '//example.org/'],
    ['--asset', '/\\example.org/'],
    ['--asset', 'https://example.org/'],
  ])
    assert.throws(() => parseOptions(args));
});

await test('curl cumulative seconds become phase milliseconds with allowlisted evidence', () => {
  const sample = readSample({
    response,
    headers: {
      age: ['0'],
      'cf-ray': ['private-LAX'],
      'cf-cache-status': ['HIT'],
      'cache-control': ['public', 'max-age=600'],
      'content-encoding': ['br'],
      etag: ['"private"'],
      'set-cookie': ['private'],
      location: ['private'],
    },
  });
  assert.deepEqual(sample.timingsMs, {
    redirect: 0,
    dns: 15,
    tcp: 25,
    tls: 60,
    wait: 120,
    ttfb: 230,
    download: 80,
    total: 310,
  });
  assert.equal(sample.finalUrl, 'https://example.org/cn');
  assert.equal(sample.cfColo, 'LAX');
  assert.equal(sample.cfCacheStatus, 'HIT');
  assert.equal(sample.contentEncoding, 'br');
  assert.equal(sample.ageSeconds, 0);
  assert.equal(sample.cacheControl, 'public, max-age=600');
  assert.equal(sample.bodyBytes, 4100);
  assert.equal(sample.hasEtag, true);
  assert.doesNotMatch(JSON.stringify(sample), /private/);
});

await test('redirects keep aggregate timing, failed transfers remain errors', () => {
  const followed = readSample({
    response: { ...response, time_redirect: 0.05, num_redirects: 1 },
    headers: {},
  });
  assert.equal(followed.timingsMs.redirect, 50);
  assert.equal(followed.timingsMs.ttfb, 230);
  assert.equal(followed.timingsMs.tls, null);
  assert.equal(followed.timingsMs.wait, null);
  assert.equal(followed.ageSeconds, null);
  const partial = readSample({
    response: { ...response, exitcode: 28 },
    headers: {},
  });
  assert.match(partial.error ?? '', /28/);
  assert.equal(partial.timingsMs.download, null);
  const failed = readSample({
    response: { ...response, http_code: 404 },
    headers: {},
  });
  assert.equal(failed.error, 'HTTP 404');
});

await test('medians exclude failures and extra conditional GETs, secrets stay in memory', async () => {
  const options = parseOptions([
    '--url',
    'https://example.org/cn?private',
    '--asset',
    '/test.glb?v=private',
    '--iterations',
    '3',
    '--revalidate',
  ]);
  const requests: string[] = [];
  const report = await measureHttp(
    options,
    async (url: URL, _timeout: number, limit: string, tag?: string) => {
      requests.push(`${url.pathname} ${limit}${tag ? ' conditional' : ''}`);
      const n = requests.length;
      const conditional = Boolean(tag);
      if (conditional) assert.equal(tag, '"private"');
      const raw = {
        ...response,
        time_total: n,
        http_code: conditional ? 304 : n === 1 ? 503 : 200,
      };
      return {
        sample: readSample({ response: raw, headers: {} }, conditional),
        validator: url.pathname === '/cn' ? null : '"private"',
      };
    },
  );
  assert.deepEqual(requests, [
    '/cn 2M',
    '/cn 2M',
    '/cn 2M',
    '/test.glb 32M',
    '/test.glb 32M',
    '/test.glb 32M',
    '/test.glb 32M conditional',
  ]);
  assert.equal(report[0].medianTotalMs, 2500);
  assert.equal(report[0].conditional, null);
  assert.equal(report[1].medianTotalMs, 5000);
  assert.equal(report[1].conditional?.status, 304);
  assert.equal(report[1].conditional?.error, null);
  assert.doesNotMatch(JSON.stringify(report), /private/);
});
