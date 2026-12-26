import assert from 'node:assert/strict';
import test from 'node:test';
import { parseOptions } from '../scripts/perf/network-entry.mjs';

await test('network CLI defaults to ordinary browser cache and validates profiles, URLs and throttle settings', () => {
  assert.equal(parseOptions([]).cache, 'disk');
  const custom = parseOptions([
    '--cache',
    'memory',
    '--flow',
    'link',
    '--from',
    'https://example.org',
    '--mbps',
    '8',
    '--latency-ms',
    '130',
  ]);
  assert.equal(custom.mbps, 8);
  assert.equal(custom.latencyMs, 130);
  assert.equal(custom.from?.origin, 'https://example.org');
  for (const args of [
    ['--mbps', '0'],
    ['--iterations', '31'],
    ['--cache', 'cold'],
    ['--timeout', '3'],
    ['--profile', 'tablet'],
    ['--from', 'file:///tmp'],
    ['--url', 'http://name:pass@example.org/'],
    ['--flow', 'direct', '--from', 'https://example.org'],
  ]) {
    assert.throws(() => parseOptions(args));
  }
});
