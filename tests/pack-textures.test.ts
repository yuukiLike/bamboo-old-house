import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { entryHints, packModel } from '../scripts/pack-models.mjs';
import { splitTextures } from '../scripts/pack-textures.mjs';

type View = {
  buffer: number;
  byteOffset?: number;
  byteLength: number;
  extensions?: { EXT_meshopt_compression?: View };
};

function readModel(bytes: Buffer) {
  const end = 20 + bytes.readUInt32LE(12);
  assert.equal(bytes.readUInt32LE(8), bytes.length);
  assert.equal(end % 4, 0);
  assert.equal(bytes.readUInt32LE(end), bytes.length - end - 8);
  const doc = JSON.parse(bytes.toString('utf8', 20, end)) as {
    buffers: { byteLength: number }[];
    bufferViews: View[];
    images: { bufferView: number; mimeType: string; name: string }[];
  };
  const bin = bytes.subarray(end + 8);
  assert.equal(Math.ceil(doc.buffers[0].byteLength / 4) * 4, bin.length);
  function span(view: View) {
    const offset = view.byteOffset ?? 0;
    assert.equal(view.buffer, 0);
    assert.equal(offset % 4, 0);
    assert.ok(offset + view.byteLength <= doc.buffers[0].byteLength);
    return bin.subarray(offset, offset + view.byteLength);
  }
  return { doc, span };
}

await test('architecture keeps every material, geometry byte and original texture, including shared images', async () => {
  const raw = readFileSync(
    new URL('../public/models/architecture.glb', import.meta.url),
  );
  const { base, packs } = await splitTextures(raw);
  const before = readModel(raw);
  const after = readModel(base);
  assert.ok(base.length < raw.length * 0.6);
  assert.ok(packs.length >= 2 && packs.length <= 5);
  assert.match(
    before.doc.images[packs[0].images[0].index].name,
    /^Reference_lime_facade_.*_color$/,
  );
  const upgraded = new Set<number>();
  const shared = new Map<number, string>();
  const views = new Set<number>();
  let detailBytes = 0;
  for (const [p, pack] of packs.entries()) {
    const [part] = packModel(`detail-${p + 1}.bin`, pack.bytes);
    const hash = createHash('sha256')
      .update(pack.bytes)
      .digest('hex')
      .slice(0, 20);
    assert.equal(part.url, `/models/immutable/${hash}/detail-${p + 1}.bin`);
    detailBytes += part.bytes.length;
    for (const { index, offset, length, mime } of pack.images) {
      assert.ok(!upgraded.has(index));
      upgraded.add(index);
      const { bufferView, mimeType } = before.doc.images[index];
      views.add(bufferView);
      const view = before.doc.bufferViews[bufferView];
      const original = before.span(view);
      assert.equal(mime, mimeType);
      assert.equal(length, original.length);
      assert.ok(part.bytes.subarray(offset, offset + length).equals(original));
      const key = view.byteOffset ?? 0;
      const location = `${p}:${offset}`;
      if (shared.has(key)) assert.equal(shared.get(key), location);
      shared.set(key, location);
      const preview = after.span(after.doc.bufferViews[bufferView]);
      assert.ok(preview.length * 2 <= original.length);
      const signature = mime === 'image/png' ? 8 : 3;
      assert.deepEqual(
        preview.subarray(0, signature),
        original.subarray(0, signature),
      );
      if (mime === 'image/png') {
        assert.ok(preview.readUInt32BE(16) < original.readUInt32BE(16));
        assert.ok(preview.readUInt32BE(20) < original.readUInt32BE(20));
      }
    }
  }
  assert.ok(shared.size < upgraded.size);
  assert.ok(base.length + detailBytes < raw.length * 1.07);

  // Restore just the relocated references in the parsed JSON and compare the
  // entire document, including virtual decoded views and all material slots.
  function verify(view: View, moved: View, changed = false) {
    if (view.buffer !== 0) return;
    if (!changed) assert.ok(before.span(view).equals(after.span(moved)));
    if (view.byteOffset === undefined) delete moved.byteOffset;
    else moved.byteOffset = view.byteOffset;
    moved.byteLength = view.byteLength;
  }
  for (const [i, view] of before.doc.bufferViews.entries()) {
    const moved = after.doc.bufferViews[i];
    verify(view, moved, views.has(i));
    const compressed = view.extensions?.EXT_meshopt_compression;
    if (compressed)
      verify(compressed, moved.extensions!.EXT_meshopt_compression!);
  }
  after.doc.buffers[0].byteLength = before.doc.buffers[0].byteLength;
  assert.deepEqual(after.doc, before.doc);
  await assert.rejects(
    splitTextures(raw.subarray(0, -1)),
    /Invalid two-chunk GLB/,
  );
});

await test('only preload a preview when the browser will use its matching detail manifest', () => {
  const name = 'architecture.glb';
  const hints = entryHints(
    '_next/static/chunks/scene-A.js',
    { [name]: ['/first.gz', '/next.gz'] },
    { packs: [{ url: '/detail-1.bin', images: [] }] },
  );
  const script = hints.split('<script>')[1].split('</script>')[0];
  function load(search: string, gzip = true, saveData = false) {
    const preloads: string[] = [];
    const window = {} as {
      __BAMBOO_ASSETS__: Record<string, string[]>;
      __BAMBOO_DETAILS__?: { packs: { url: string }[] };
    };
    runInNewContext(script, {
      window,
      URLSearchParams,
      location: { search },
      navigator: { connection: { saveData } },
      DecompressionStream: gzip ? DecompressionStream : undefined,
      document: {
        createElement: () => ({}),
        head: {
          appendChild: ({ href }: { href: string }) => preloads.push(href),
        },
      },
    });
    return {
      preview: window.__BAMBOO_ASSETS__[name]?.[0],
      detail: window.__BAMBOO_DETAILS__?.packs[0].url,
      preloads,
    };
  }
  const active = {
    preview: '/first.gz',
    detail: '/detail-1.bin',
    preloads: ['/first.gz'],
  };
  const original = { preview: undefined, detail: undefined, preloads: [] };
  assert.deepEqual(load(''), active);
  assert.deepEqual(load('', true, true), { ...active, preloads: [] });
  assert.deepEqual(load('', false), original);
  assert.deepEqual(load('?x=1&progressive=0'), original);
});
