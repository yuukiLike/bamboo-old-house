import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import bamboo from '../scripts/perf/adapters/bamboo-network.mjs';
import { parseOptions, visit } from '../scripts/perf/network-entry.mjs';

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

// Execute the serialized browser callbacks against a clock we can advance
// without networking, sleeping, or mutating globalThis.window.
async function measure(
  stage: 'ready' | 'degraded' | 'timeout' | 'legacy' | 'custom',
) {
  const options = parseOptions([]);
  const url = '/models/immutable/abc/detail-1.bin';
  const state = {
    status: 'loading',
    total: 1,
    loaded: 0,
    failed: 0,
    fullMs: null as number | null,
  };
  const resources = bamboo.assets.requiredModels.map(
    (name) => '/models/' + name,
  );
  let now = 1100;
  const scope = {
    location: options.target,
    document: { visibilityState: 'visible' },
    window: {
      __entryMetrics: { controlsMs: 500 },
      ...(stage === 'legacy'
        ? {}
        : {
            __BAMBOO_DETAILS__: { packs: [{ url }] },
            __BAMBOO_TEXTURES__: state,
          }),
    },
    performance: {
      timeOrigin: 0,
      now: () => now,
      getEntriesByName: () => [],
      getEntriesByType: (kind: string) =>
        (kind === 'navigation'
          ? [{ type: 'navigate', name: options.target.href }]
          : resources.map((name) => ({
              name,
              transferSize: 500,
              encodedBodySize: 200,
              responseStatus: 200,
            }))
        ).map((data) => ({ toJSON: () => data })),
    },
  };
  const adapter = {
    ...bamboo,
    isReady: () => true,
    ...(stage === 'custom' && { isDetailSettled: undefined }),
  };
  const evaluate = async (fn: () => unknown) =>
    runInNewContext('(' + fn.toString() + ')()', scope);
  const page = {
    evaluate,
    setDefaultTimeout() {},
    async addInitScript() {},
    async close() {},
    async goto() {
      return { ok: () => true };
    },
    async waitForFunction(fn: () => boolean) {
      if (!(await evaluate(fn))) {
        assert.equal(fn, bamboo.isDetailSettled);
        now = 3100;
        if (stage === 'timeout')
          throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
        state.status = stage;
        state.loaded = Number(stage === 'ready');
        state.failed = Number(stage === 'degraded');
        if (stage === 'ready') {
          resources.push(url);
          state.fullMs = 3000;
        }
        assert.equal(await evaluate(fn), true);
      }
      return { async dispose() {} };
    },
  };
  const context = {
    newPage: () => page,
    newCDPSession: () => Object.assign(new EventEmitter(), { send() {} }),
  };
  return visit(context, options, adapter, null, 1, 'direct');
}

await test('texture collection preserves controls and fade-in timing and fails incomplete upgrades', async () => {
  const ready = await measure('ready');
  assert.partialDeepStrictEqual(ready, {
    error: null,
    controlsMs: 500,
    readyMs: 1100,
    fullMs: 3000,
    textureStatus: 'ready',
    detailTransferBytes: 500,
    totalModelTransferBytes: 4000,
  });
  for (const stage of ['timeout', 'degraded'] as const) {
    const failed = await measure(stage);
    assert.partialDeepStrictEqual(failed, {
      error:
        stage === 'timeout' ? '高清贴图超时' : '高清贴图加载失败，画质降级',
      controlsMs: 500,
      readyMs: 1100,
      fullMs: null,
      textureStatus: stage === 'timeout' ? 'loading' : 'degraded',
    });
  }
});

await test('legacy scenes and adapters without the optional detail stage keep the old schema', async () => {
  for (const stage of ['legacy', 'custom'] as const) {
    const run = await measure(stage);
    assert.partialDeepStrictEqual(run, {
      error: null,
      controlsMs: 500,
      readyMs: 1100,
    });
    assert.equal('textureStatus' in run, false);
    assert.equal('fullMs' in run, false);
  }
});
