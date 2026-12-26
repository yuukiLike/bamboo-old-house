import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js';
import {
  bindTextures,
  collectSources,
  replaceTexture,
  readDetail,
  prepareDetails,
} from '../src/components/scene/progressive-textures.ts';

await test('image indices, shared LOD materials, samplers and color spaces survive an upgrade', () => {
  const old = new T.Texture();
  old.colorSpace = T.SRGBColorSpace;
  old.anisotropy = 8;
  old.flipY = false;
  old.repeat.set(2, 4);
  const alternate = old.clone();
  alternate.colorSpace = T.NoColorSpace;
  alternate.channel = 1;
  const unrelated = new T.Texture();
  const sources = collectSources({
    associations: new Map([
      [old, { textures: 0 }],
      [unrelated, { textures: 1 }],
    ]),
    json: { textures: [{ source: 1 }, { source: 0 }] },
  } as unknown as GLTFParser);
  const material = new T.MeshStandardMaterial({
    map: old,
    roughnessMap: alternate,
    metalnessMap: alternate,
    normalMap: unrelated,
  });
  const another = material.clone();
  const root = new T.Group();
  const house = new T.Mesh(new T.BoxGeometry(), [material, another]);
  root.add(house, house.clone());
  const owned = new Set([old, alternate, unrelated]);
  const bindings = bindTextures(root, sources);
  let disposed = 0;
  for (const texture of [old, alternate])
    texture.addEventListener('dispose', () => disposed++);
  const high = new T.Source({ width: 2048, height: 2048 } as HTMLImageElement);
  replaceTexture(bindings, 1, high, owned);
  assert.equal(disposed, 2);
  assert.equal(bindings.has(1), false);
  assert.equal(owned.size, 3);
  assert.ok(!owned.has(old) && !owned.has(alternate));
  assert.notEqual(material.map, old);
  assert.equal(material.map?.source, high);
  assert.equal(another.map, material.map);
  assert.equal(material.roughnessMap?.source, high);
  assert.equal(material.roughnessMap, material.metalnessMap);
  assert.equal(material.roughnessMap?.channel, 1);
  assert.equal(material.roughnessMap?.colorSpace, T.NoColorSpace);
  assert.equal(material.map?.colorSpace, T.SRGBColorSpace);
  assert.equal(material.map?.anisotropy, 8);
  assert.equal(material.map?.flipY, false);
  assert.deepEqual(material.map?.repeat.toArray(), [2, 4]);
  assert.equal(material.normalMap, unrelated);
  assert.throws(
    () => replaceTexture(bindings, 1, high, owned),
    /Missing house texture/,
  );
});

const pack = {
  url: '/models/immutable/ba7816bf8f01cfea4141/detail-1.bin',
  images: [{ index: 0, offset: 0, length: 3, mime: 'image/png' as const }],
};
await test('invalid, truncated and oversized packs are never decoded, retry bypasses cache', async (t) => {
  const values = ['abd', 'ab', 'abcd', 'abc'];
  const opts: RequestInit[] = [];
  t.mock.method(globalThis, 'fetch', (_url: string, options: RequestInit) => {
    opts.push(options);
    return Promise.resolve(new Response(values.shift()));
  });
  const { signal } = new AbortController();
  await assert.rejects(readDetail(pack, signal, false), /checksum/);
  await assert.rejects(readDetail(pack, signal, false), /Incomplete/);
  await assert.rejects(readDetail(pack, signal, false), /Oversized/);
  assert.equal(
    new TextDecoder().decode(await readDetail(pack, signal, true)),
    'abc',
  );
  assert.equal(opts[0].priority, 'low');
  assert.equal(opts[0].cache, 'default');
  assert.equal(opts.at(-1)?.cache, 'reload');
});

await test('aborting the scene cancels outstanding requests, with no retry or stale diagnostic', async (t) => {
  let count = 0;
  t.mock.method(
    globalThis,
    'fetch',
    (_url: string, options: RequestInit) =>
      new Promise((_resolve, reject) => {
        count++;
        options.signal?.addEventListener(
          'abort',
          () => reject(new Error('cancelled')),
          { once: true },
        );
      }),
  );
  const controller = new AbortController();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { __BAMBOO_DETAILS__: { packs: [pack, { ...pack }, { ...pack }] } },
  });
  try {
    const apply = prepareDetails({
      signal: controller.signal,
      owned: new Set(),
      bitmap: true,
      retryButton: () => assert.fail('retry after dispose'),
    });
    assert.equal(window.__BAMBOO_TEXTURES__?.status, 'loading');
    apply(
      new Map([[0, new Map()]]),
      () => assert.fail('updated after dispose'),
      () => assert.fail('rendered after dispose'),
    );
    controller.abort();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(window.__BAMBOO_TEXTURES__, undefined);
    assert.equal(count, 2);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
  }
});
