import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import test from 'node:test';
import bamboo from '../scripts/perf/adapters/bamboo-network.mjs';
import { summarizeEntry as summarize } from '../scripts/perf/network-metrics.mjs';
import { captureSession } from '../tools/scene-perf/cli/network-cache.cjs';

const summarizeEntry = (
  snapshot: object,
  assets: Parameters<typeof summarize>[1] = bamboo.assets,
) => summarize(snapshot, assets);
const pageUrl = 'https://bamboo.test/cn?source=secret#secret';
const names = [
  'architecture.glb',
  'bamboo.glb',
  'understory.glb',
  'background-foliage.glb',
  'porch-bamboo.glb',
  'dry-fuel.glb',
  'house-landscape.glb',
];

function resource(path: string, startTime = 100, responseEnd = 300) {
  return {
    name: new URL(path, pageUrl).href,
    entryType: 'resource',
    startTime,
    responseEnd,
    duration: responseEnd - startTime,
    requestStart: startTime + 2,
    responseStart: startTime + 10,
    nextHopProtocol: 'h2',
    responseStatus: 200,
    transferSize: 1300,
    encodedBodySize: 1000,
    decodedBodySize: 1500,
  };
}

const models = names.map((name, i) =>
  resource(
    i % 2
      ? '/models/' + name + '?v=secret'
      : '/models/immutable/42ab/' + name + '.gz',
    100 + i,
    300 - i,
  ),
);
const nav = {
  ...resource(pageUrl, 0, 90),
  entryType: 'navigation',
  duration: 500,
  redirectStart: 2,
  redirectEnd: 16,
  domainLookupStart: 18,
  domainLookupEnd: 23,
  connectStart: 23,
  connectEnd: 55,
  secureConnectionStart: 35,
  requestStart: 58,
  responseStart: 81,
};

await test('documents split connection from TLS and keep navigation TTFB distinct from request wait', () => {
  const summary = summarizeEntry({
    pageUrl,
    navigation: [nav],
    fcpMs: 92,
    posterMs: 124,
    lcpMs: 144,
    controlsMs: 370,
    readyMs: 1400,
  });
  assert.ok(summary.navigation);
  assert.equal(summary.navigation.path, '/cn');
  assert.equal(summary.ttfbMs, 81);
  assert.equal(summary.navigation.waitMs, 23);
  assert.equal(summary.navigation.durationMs, 90);
  assert.equal(summary.navigation.downloadMs, 9);
  assert.equal(summary.dnsMs, 5);
  assert.equal(summary.redirectMs, 14);
  assert.equal(summary.connectionMs, 32);
  assert.equal(summary.tcpMs, 12);
  assert.equal(summary.tlsMs, 20);
  assert.deepEqual(
    [
      summary.fcpMs,
      summary.posterMs,
      summary.lcpMs,
      summary.controlsMs,
      summary.readyMs,
    ],
    [92, 124, 144, 370, 1400],
  );
  const quic = summarizeEntry({
    pageUrl,
    navigation: [{ ...nav, nextHopProtocol: 'h3' }],
  });
  assert.equal(quic.tcpMs, null);
});

await test('model span uses overlapping requests for seven assets and excludes background LOD', () => {
  const lod = resource(
    '/models/immutable/0123/architecture-lod.bin.gz',
    95,
    1590,
  );
  const summary = summarizeEntry({
    pageUrl,
    readyMs: 1300,
    resources: [lod, ...models],
  });
  assert.deepEqual(summary.modelsMissing, []);
  assert.deepEqual(summary.duplicateModels, []);
  assert.equal(summary.firstModelMs, 100);
  assert.equal(summary.lastModelMs, 300);
  assert.equal(summary.modelSpanMs, 200);
  assert.equal(summary.afterModelsMs, 1000);
  assert.equal(summary.modelTransferBytes, 9100);
  assert.equal(summary.modelCache.counts.network, 7);
  assert.equal(summary.lod.length, 1);
  assert.equal(summary.lod[0].model, 'architecture-lod.bin');
  assert.equal(summary.resources[1].model, 'architecture.glb');
  assert.equal(summary.resources[2].model, 'bamboo.glb');
  assert.equal(summary.resources[2].path, '/models/bamboo.glb');
});

await test('another scene can supply different paths, required filenames and no LOD', () => {
  const assets = {
    requiredModels: ['car.bin', 'street.bin'],
    lodName: null,
    modelPath: /^\/world\/([^/]+\.bin)\.br$/g,
  };
  const snapshot = {
    pageUrl,
    resources: [
      ...models,
      resource('/world/car.bin.br?secret', 20, 200),
      resource('/world/street.bin.br', 22, 280),
      resource('/world/poster.webp'),
    ],
  };
  const summary = summarizeEntry(snapshot, assets);
  assert.equal(summary.modelCache.total, 2);
  assert.equal(summary.modelSpanMs, 260);
  assert.equal(summary.modelTransferBytes, 2600);
  assert.deepEqual(summary.modelsMissing, []);
  assert.deepEqual(summary.lod, []);
  assert.deepEqual(summarizeEntry(snapshot, assets), summary);
  assert.throws(
    () => summarizeEntry(snapshot, { ...assets, lodName: 'car.bin' }),
    /lodName/,
  );
});

await test('retries are counted as requests, failed and incomplete models never complete a window', () => {
  const retry = resource('/models/architecture.glb?v=other', 250, 640);
  const duplicate = summarizeEntry({
    pageUrl,
    readyMs: 630,
    resources: [...models, retry],
  });
  assert.deepEqual(duplicate.duplicateModels, ['architecture.glb']);
  assert.equal(duplicate.modelTransferBytes, 10400);
  assert.equal(duplicate.afterModelsMs, null);
  const missing = summarizeEntry({
    pageUrl,
    readyMs: 500,
    resources: [
      { ...models[0], responseStatus: 404 },
      { ...models[1], network: { source: 'cdp', complete: false } },
      { ...models[2], network: { source: 'cdp', failed: true } },
      ...models.slice(3),
      resource('https://third-party.test/models/architecture.glb'),
    ],
  });
  assert.deepEqual(missing.modelsMissing, names.slice(0, 3));
  assert.equal(missing.modelTransferBytes, null);
  assert.equal(missing.lastModelMs, null);
  assert.equal(missing.modelSpanMs, null);
  assert.equal(missing.afterModelsMs, null);
});

await test('only current wire responses supply edge evidence, independently of browser cache', () => {
  const network = {
    source: 'cdp',
    responseStatus: 200,
    wireStatus: 200,
    responseHeaders: { 'cf-cache-status': 'MISS', age: '333' },
    wireResponseHeaders: { 'cf-cache-status': 'HIT', age: '13' },
  };
  const summary = summarizeEntry({
    pageUrl,
    resources: [
      { ...models[0], network },
      {
        ...models[1],
        network: { ...network, wireStatus: 304 },
        transferSize: 300,
      },
      {
        ...models[2],
        network: { ...network, wireStatus: null, fromDiskCache: true },
        transferSize: 0,
      },
      { ...models[3], network: { ...network, fromServiceWorker: true } },
      { ...models[4], network: { ...network, wireResponseHeaders: {} } },
      { ...models[5], network: { ...network, wireStatus: null } },
      {
        ...models[6],
        network: {
          ...network,
          wireResponseHeaders: { 'cf-cache-status': 'secret', age: '-3' },
        },
      },
    ],
  });
  assert.equal(summary.modelCache.counts.revalidated, 1);
  assert.equal(summary.modelCache.counts.local, 1);
  assert.equal(summary.modelCache.counts['service-worker'], 1);
  const [hit, validated, ...other] = summary.resources;
  assert.equal(hit.edge, 'HIT');
  assert.equal(hit.age, 13);
  assert.equal(validated.cache, 'revalidated');
  assert.equal(validated.wireStatus, 304);
  assert.equal(validated.responseStatus, 200);
  for (const entry of other) {
    assert.equal(entry.edge, null);
    assert.equal(entry.age, null);
  }
});

await test('shared CDP session matches early wire 304 events and keeps only safe representation metadata', () => {
  const client = Object.assign(new EventEmitter(), { send() {} });
  const capture = captureSession(() => client);
  const requestId = '1';
  const entry = { ...models[0], transferSize: 300 };
  const snapshot = {
    pageUrl,
    timeOrigin: 1000,
    navigation: [],
    resources: [entry],
  };
  try {
    client.emit('Network.responseReceivedExtraInfo', {
      requestId,
      statusCode: 304,
      headers: { 'CF-Cache-Status': 'REVALIDATED', 'Set-Cookie': 'secret' },
    });
    client.emit('Network.requestWillBeSent', {
      requestId,
      type: 'Fetch',
      wallTime: 1.1,
      request: { url: entry.name },
    });
    client.emit('Network.responseReceived', {
      requestId,
      response: {
        status: 200,
        headers: {
          'Content-Encoding': 'br',
          'Cache-Control': 'public, max-age=3600, immutable, custom=secret',
        },
      },
    });
    client.emit('Network.loadingFinished', {
      requestId,
      encodedDataLength: 123,
    });
    const summary = summarizeEntry(capture.attach(snapshot));
    const [row] = summary.resources;
    assert.equal(summary.networkCapture?.matched, 1);
    assert.equal(row.wireStatus, 304);
    assert.equal(row.cache, 'revalidated');
    assert.equal(row.edge, 'REVALIDATED');
    assert.equal(row.cacheControl, 'public, max-age=3600, immutable');
    assert.equal(row.contentEncoding, 'br');
    assert.doesNotMatch(JSON.stringify(summary), /secret/);
  } finally {
    capture.dispose();
  }
  assert.deepEqual(client.eventNames(), []);
});

await test('drops non-HTTP URLs, third-party paths, credentials and opaque metadata', () => {
  const summary = summarizeEntry({
    pageUrl,
    navigation: [nav],
    networkCapture: {
      available: true,
      reason: 'secret',
      entries: { matched: 3 },
    },
    resources: [
      {
        ...models[1],
        network: { source: 'cdp', responseHeaders: { etag: 'secret' } },
      },
      resource('data:text/plain,secret'),
      {
        ...resource('https://user:secret@third-party.test/secret?q=secret'),
        responseStatus: 0,
        transferSize: 0,
        encodedBodySize: 0,
        decodedBodySize: 0,
        requestStart: 0,
        responseStart: 0,
      },
    ],
  });
  assert.equal(summary.resources.length, 2);
  assert.equal(summary.resources[1].cache, 'unknown');
  assert.equal(summary.resources[1].transferBytes, null);
  assert.equal(summary.resources[1].waitMs, null);
  assert.equal(summary.networkCapture?.matched, 3);
  assert.doesNotMatch(JSON.stringify(summary), /secret|third-party\.test/);
});

await test('missing evidence is distinct from known zero transfers and reused connections', () => {
  const unavailable = summarizeEntry({ pageUrl, readyMs: NaN });
  assert.equal(unavailable.navigation, null);
  assert.equal(unavailable.ttfbMs, null);
  assert.equal(unavailable.tlsMs, null);
  assert.equal(unavailable.firstModelMs, null);
  assert.equal(unavailable.readyMs, null);
  assert.equal(unavailable.modelTransferBytes, null);
  const cached = summarizeEntry({
    pageUrl,
    navigation: [
      { ...nav, secureConnectionStart: 0, connectEnd: nav.connectStart },
    ],
    resources: models.map((model) => ({ ...model, transferSize: 0 })),
  });
  assert.equal(cached.tcpMs, 0);
  assert.equal(cached.tlsMs, 0);
  assert.equal(cached.modelTransferBytes, 0);
  assert.equal(cached.modelCache.counts.local, 7);
});

await test('a split model counts all parts exactly once, in any completion order', () => {
  const part = (index: number, count = 2) =>
    resource(`/models/immutable/hash/architecture.glb.${index}of${count}.gz`);
  const measure = (...parts: ReturnType<typeof resource>[]) =>
    summarizeEntry({ pageUrl, resources: [...parts, ...models.slice(1)] });
  const complete = measure(part(2), part(1));
  assert.equal(complete.modelCache.total, 8);
  assert.deepEqual(complete.duplicateModels, []);
  assert.deepEqual(complete.modelsMissing, []);
  assert.deepEqual(measure(part(2), part(2)).duplicateModels, [
    'architecture.glb',
  ]);
  assert.equal(measure(part(2)).lastModelMs, null);
  assert.equal(measure(part(1), part(2, 3)).modelTransferBytes, null);
  assert.equal(measure(part(0), part(2)).modelSpanMs, null);
});

await test('only an explicit asset origin can supply third-party model evidence', () => {
  const cdn = 'https://models.example.org';
  const remote = resource(cdn + '/models/architecture.glb?key=secret');
  const snapshot = { pageUrl, resources: [remote, ...models.slice(1)] };
  assert.deepEqual(summarizeEntry(snapshot).modelsMissing, [
    'architecture.glb',
  ]);
  const summary = summarizeEntry(snapshot, {
    ...bamboo.assets,
    assetOrigins: [cdn],
  });
  assert.deepEqual(summary.modelsMissing, []);
  assert.equal(summary.resources[0].assetOrigin, cdn);
  assert.doesNotMatch(JSON.stringify(summary), /secret/);
});

const packs = [
  '/models/immutable/af7/detail-1.bin',
  '/models/immutable/c06/detail-2.bin',
];
const textures = {
  status: 'ready',
  total: 2,
  loaded: 2,
  failed: 0,
  fullMs: 2300,
  urls: packs,
};

await test('a successful texture retry counts both transfers without changing the base model window', () => {
  const resources = [
    ...models,
    { ...resource(packs[0], 400, 530), responseStatus: 503, transferSize: 350 },
    resource(packs[0] + '?retry=secret', 640, 2000),
    resource(packs[1], 420, 1600),
    resource('/models/immutable/old/detail-1.bin'),
    resource('https://other.test' + packs[0]),
    resource('/models/architecture-lod.bin'),
  ];
  const summary = summarizeEntry({
    pageUrl,
    textures,
    resources,
    controlsMs: 370,
    readyMs: 1400,
  });
  assert.equal(summary.modelSpanMs, 200);
  assert.equal(summary.readyMs, 1400);
  assert.equal(summary.controlsMs, 370);
  assert.equal(summary.afterModelsMs, 1100);
  assert.equal(summary.modelTransferBytes, 9100);
  assert.equal(summary.detailTransferBytes, 2950);
  assert.equal(summary.totalModelTransferBytes, 12050);
  assert.equal(summary.detailRetries, 1);
  assert.equal(summary.detailMissing, 0);
  assert.equal(summary.detailCache?.total, 3);
  assert.equal(summary.fullMs, 2300);
  assert.equal(summary.textureStatus, 'ready');
  assert.deepEqual(summary.duplicateModels, []);
  assert.doesNotMatch(JSON.stringify(summary), /secret|other\.test/);
  const legacy = summarizeEntry({ pageUrl, resources });
  assert.equal('fullMs' in legacy, false);
  assert.equal('textureStatus' in legacy, false);
  assert.equal('detailTransferBytes' in legacy, false);
});

await test('revisits preserve zero transfers and can reach full quality before fade-in ends', () => {
  const cached = summarizeEntry({
    pageUrl,
    textures: { ...textures, fullMs: 960 },
    readyMs: 1030,
    resources: [...models, ...packs.map((url) => resource(url))].map((r) => ({
      ...r,
      transferSize: 0,
    })),
  });
  assert.equal(cached.detailCache?.counts.local, 2);
  assert.equal(cached.detailTransferBytes, 0);
  assert.equal(cached.totalModelTransferBytes, 0);
  assert.equal(cached.fullMs, 960);
  assert.equal(cached.readyMs, 1030);
  const original = summarizeEntry({
    pageUrl,
    resources: models,
    textures: {
      ...textures,
      status: 'original',
      urls: [],
      total: 0,
      loaded: 0,
      fullMs: null,
    },
  });
  assert.equal(original.textureStatus, 'original');
  assert.equal(original.fullMs, null);
  assert.equal(original.detailTransferBytes, 0);
  assert.equal(original.totalModelTransferBytes, original.modelTransferBytes);
});

await test('missing or failed textures and unknown transfers do not become cache hits or full-quality frames', () => {
  const missing = summarizeEntry({
    pageUrl,
    textures: { ...textures, status: 'degraded', loaded: 1, failed: 1 },
    resources: [
      ...models,
      resource(packs[0]),
      { ...resource(packs[1]), responseStatus: 500 },
    ],
  });
  assert.equal(missing.textureStatus, 'degraded');
  assert.equal(missing.detailMissing, 1);
  assert.equal(missing.detailTransferBytes, null);
  assert.equal(missing.totalModelTransferBytes, null);
  assert.equal(missing.fullMs, null);
  const incomplete = summarizeEntry({
    pageUrl,
    textures: { ...textures, status: 'loading' },
    resources: models,
  });
  assert.equal(incomplete.detailMissing, 2);
  assert.equal(incomplete.fullMs, null);
  const unknown = summarizeEntry({
    pageUrl,
    textures,
    resources: [
      ...models,
      resource(packs[0]),
      { ...resource(packs[1]), transferSize: null },
    ],
  });
  assert.equal(unknown.detailMissing, 0);
  assert.equal(unknown.detailTransferBytes, null);
  assert.equal(unknown.totalModelTransferBytes, null);
});
