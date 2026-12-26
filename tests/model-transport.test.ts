import assert from 'node:assert/strict';
import test from 'node:test';
import { gunzipSync } from 'node:zlib';
import { packModel } from '../scripts/pack-models.mjs';
import {
  assembleModel,
  decodePart,
  downloadModel,
  modelUrls,
} from '../src/components/scene/model-transport.ts';

const name = 'architecture.glb';
const path = '/models/' + name;
const data = Buffer.alloc(3 * 1024 * 1024 + 41, 17);
data.write('glTF');
data.writeUInt32LE(2, 4);
data.writeUInt32LE(data.byteLength, 8);
data[data.length - 1] = 215;
const packed = packModel(name, data);

await test('independent gzip parts round-trip, change URLs only where bytes changed, and LOD remains raw', () => {
  assert.equal(packed.length, 2);
  for (const part of packed) assert.equal(part.bytes[9], 0xff);
  assert.match(
    packed[1].url,
    /^\/models\/immutable\/[a-f0-9]{20}\/architecture.glb.2of2.gz$/,
  );
  assert.deepEqual(
    Buffer.concat(packed.map((part) => gunzipSync(part.bytes))),
    data,
  );
  const changed = Buffer.from(data);
  changed[changed.length - 1]++;
  const next = packModel(name, changed);
  assert.equal(next[0].url, packed[0].url);
  assert.notEqual(next[1].url, packed[1].url);
  const [lod] = packModel('architecture-lod.bin', Buffer.of(1, 2, 3));
  assert.ok(lod.url.endsWith('.bin'));
  assert.deepEqual(lod.bytes, Buffer.of(1, 2, 3));
  assert.throws(() => packModel('../unsafe.glb', data));
});

await test('opaque gzip and HTTP-decoded parts assemble in manifest order even after out-of-order responses', async (context) => {
  assert.deepEqual(modelUrls(path, 'test build'), [path + '?v=test%20build']);
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: { __BAMBOO_ASSETS__: { [name]: packed.map((part) => part.url) } },
  });
  context.after(() => Reflect.deleteProperty(globalThis, 'window'));
  const first = Promise.withResolvers<Response>();
  const controller = new AbortController();
  const fetches = context.mock.method(
    globalThis,
    'fetch',
    async (url: string, init: RequestInit) => {
      assert.equal(init.signal, controller.signal);
      if (url === packed[0].url) return first.promise;
      assert.equal(url, packed[1].url);
      return new Response(new Uint8Array(gunzipSync(packed[1].bytes)), {
        headers: { 'Content-Encoding': 'gzip' },
      });
    },
  );
  const pending = downloadModel(path, 'test', controller.signal);
  assert.equal(fetches.mock.callCount(), 2);
  first.resolve(new Response(new Uint8Array(packed[0].bytes)));
  const download = await pending;
  assert.deepEqual(Buffer.from(assembleModel(download)), data);
  assert.throws(
    () =>
      assembleModel({
        parts: [download.parts[0]],
        bytes: download.parts[0].byteLength,
      }),
    /MISMATCH/,
  );
  controller.abort();
  await assert.rejects(downloadModel(path, 'test', controller.signal), {
    name: 'AbortError',
  });
});

await test('an HTTP or corrupt gzip failure never produces a model', async () => {
  await assert.rejects(
    decodePart(new Response('', { status: 404 }), packed[0].url),
    /404/,
  );
  await assert.rejects(
    decodePart(new Response(Uint8Array.of(31, 139, 8, 0, 0)), packed[0].url),
  );
});
