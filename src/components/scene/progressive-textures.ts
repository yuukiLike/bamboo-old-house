import * as T from 'three';
import type { GLTFParser } from 'three/addons/loaders/GLTFLoader.js';

interface DetailImage {
  index: number;
  offset: number;
  length: number;
  mime: 'image/png' | 'image/jpeg';
}
interface DetailPack {
  url: string;
  images: DetailImage[];
}
interface TextureProgress {
  status: 'loading' | 'ready' | 'degraded' | 'original';
  total: number;
  loaded: number;
  failed: number;
  fullMs: number | null;
  restoredImages: number;
}
declare global {
  interface Window {
    __BAMBOO_DETAILS__?: { packs: DetailPack[] };
    __BAMBOO_TEXTURES__?: TextureProgress;
  }
}

type Decoded = ImageBitmap | HTMLImageElement;
type Slot = { material: T.Material; key: string };
type Bindings = Map<number, Map<T.Texture, Slot[]>>;

// Retain neither GLTFParser nor the original GLB buffer through refinement.
// Texture clones can have distinct UV transforms but share a glTF image.
export function collectSources(parser: GLTFParser) {
  const sources = new Map<T.Source<unknown>, number>();
  const { textures } = parser.json as { textures: { source: number }[] };
  for (const [texture, ref] of parser.associations) {
    if (texture instanceof T.Texture && ref.textures !== undefined)
      sources.set(texture.source, textures[ref.textures].source);
  }
  return sources;
}

export function bindTextures(
  root: T.Object3D,
  sources: Map<T.Source<unknown>, number>,
) {
  const bindings: Bindings = new Map();
  const seen = new Set<T.Material>();
  function bind(material: T.Material) {
    if (seen.has(material)) return;
    seen.add(material);
    for (const [key, texture] of Object.entries(material)) {
      if (!(texture instanceof T.Texture)) continue;
      const index = sources.get(texture.source);
      if (index === undefined) continue;
      const textures = bindings.get(index) ?? new Map<T.Texture, Slot[]>();
      const slots = textures.get(texture) ?? [];
      slots.push({ material, key });
      textures.set(texture, slots);
      bindings.set(index, textures);
    }
  }
  root.traverse((object) => {
    if (!(object instanceof T.Mesh)) return;
    if (Array.isArray(object.material)) object.material.forEach(bind);
    else bind(object.material);
    if (object.customDepthMaterial) bind(object.customDepthMaterial);
    if (object.customDistanceMaterial) bind(object.customDistanceMaterial);
  });
  return bindings;
}

function closeImage(image: unknown) {
  if (typeof ImageBitmap !== 'undefined' && image instanceof ImageBitmap)
    image.close();
}

// A texture's size cannot change after its first WebGL upload. Detach the
// source on each clone before changing the data, keeping sampler, UV and color
// space settings. All consumers of one image switch in the same JS task.
export function replaceTexture(
  bindings: Bindings,
  index: number,
  source: T.Source<Decoded>,
  owned: Set<T.Texture>,
) {
  const textures = bindings.get(index);
  if (!textures) throw new Error(`Missing house texture ${index}`);
  const previous = new Set<unknown>();
  for (const [old, slots] of textures) {
    const next = old.clone();
    next.source = source;
    next.needsUpdate = true;
    for (const { material, key } of slots) Reflect.set(material, key, next);
    owned.add(next);
    owned.delete(old);
    previous.add(old.source.data);
    old.dispose();
  }
  previous.forEach(closeImage);
  bindings.delete(index);
}

async function decode(
  bytes: ArrayBuffer,
  entry: DetailImage,
  bitmap: boolean,
): Promise<Decoded> {
  const blob = new Blob([new Uint8Array(bytes, entry.offset, entry.length)], {
    type: entry.mime,
  });
  // Match GLTFLoader, including the serialized HTML image path on mobile.
  if (bitmap)
    return createImageBitmap(blob, {
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none',
    });
  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return image;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function readDetail(
  pack: DetailPack,
  signal: AbortSignal,
  retry: boolean,
) {
  const attempt = new AbortController();
  const abort = () => attempt.abort();
  // Slow connections may take minutes. Only time out stalled transfers.
  let timer = setTimeout(abort, 45000);
  signal.addEventListener('abort', abort, { once: true });
  try {
    signal.throwIfAborted();
    const result = await fetch(pack.url, {
      signal: attempt.signal,
      priority: 'low',
      cache: retry ? 'reload' : 'default',
    });
    if (!result.ok) throw new Error(`Detail HTTP ${result.status}`);
    const size = Math.max(
      ...pack.images.map((image) => image.offset + image.length),
    );
    const reader = result.body?.getReader();
    if (!reader) throw new Error('Empty detail pack');
    const data = new Uint8Array(size);
    let offset = 0;
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      if (offset + value.length > size) {
        abort();
        throw new Error('Oversized detail pack');
      }
      data.set(value, offset);
      offset += value.length;
      clearTimeout(timer);
      timer = setTimeout(abort, 45000);
    }
    if (offset !== size) throw new Error('Incomplete detail pack');
    const bytes = data.buffer;
    if (globalThis.crypto?.subtle) {
      const digest = await crypto.subtle.digest('SHA-256', bytes);
      const hash = Array.from(new Uint8Array(digest, 0, 10), (n) =>
        n.toString(16).padStart(2, '0'),
      ).join('');
      if (!pack.url.includes('/' + hash + '/'))
        throw new Error('Detail pack checksum mismatch');
    }
    return bytes;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

interface Options {
  signal: AbortSignal;
  owned: Set<T.Texture>;
  bitmap: boolean;
  retryButton?: (retry: (() => void) | null) => void;
}

// Start after the required models finish. At most two compressed packs are
// in flight or buffered ahead of the decoder during shader warmup.
export function prepareDetails({
  signal,
  owned,
  bitmap,
  retryButton,
}: Options) {
  const packs = window.__BAMBOO_DETAILS__?.packs ?? [];
  const progress: TextureProgress = {
    status: packs.length ? 'loading' : 'original',
    total: packs.length,
    loaded: 0,
    failed: 0,
    fullMs: null,
    restoredImages: 0,
  };
  window.__BAMBOO_TEXTURES__ = progress;
  signal.addEventListener(
    'abort',
    () => {
      if (window.__BAMBOO_TEXTURES__ === progress)
        delete window.__BAMBOO_TEXTURES__;
    },
    { once: true },
  );
  const request = (pack: DetailPack, retry: boolean) =>
    readDetail(pack, signal, retry).then(
      (bytes) => ({ bytes }),
      (error: unknown) => ({ error }),
    );
  const pending = new Map<DetailPack, ReturnType<typeof request>>();
  for (const pack of packs.slice(0, 2)) pending.set(pack, request(pack, false));

  return (
    bindings: Bindings,
    invalidate: () => void,
    afterFrame: (cb: () => void) => void,
  ) => {
    if (!packs.length || signal.aborted) return;
    // GLTFLoader can finish with a null texture on desktop after a preview
    // decode error. No slot can be patched then. Let the user retry against
    // the original GLB instead of downloading the same packs in a loop.
    if (
      packs.some((pack) =>
        pack.images.some((image) => !bindings.has(image.index)),
      )
    ) {
      progress.status = 'degraded';
      progress.failed = packs.length;
      retryButton?.(() => {
        if (signal.aborted) return;
        const url = new URL(location.href);
        url.searchParams.set('progressive', '0');
        location.replace(url.href);
      });
      return;
    }
    const restored = new Set<number>();
    async function apply(pack: DetailPack, bytes: ArrayBuffer) {
      let start = performance.now();
      // Different materials may point at the same bytes. Decode those once
      // and share a Source without sharing UV, color space or sampler state.
      const spans = new Map<number, DetailImage[]>();
      for (const entry of pack.images) {
        if (restored.has(entry.index)) continue;
        const refs = spans.get(entry.offset) ?? [];
        refs.push(entry);
        spans.set(entry.offset, refs);
      }
      for (const refs of spans.values()) {
        signal.throwIfAborted();
        const entry = refs[0];
        const image = await decode(bytes, entry, bitmap);
        if (signal.aborted) {
          closeImage(image);
          signal.throwIfAborted();
        }
        const source = new T.Source(image);
        for (const { index } of refs) {
          replaceTexture(bindings, index, source, owned);
          restored.add(index);
        }
        progress.restoredImages = restored.size;
        invalidate();
        // Spread large uploads over frames, including from a warm disk cache.
        if (
          performance.now() - start >= 4 ||
          image.width * image.height >= 1024 * 1024
        ) {
          await new Promise<void>((resolve) => afterFrame(resolve));
          start = performance.now();
        }
      }
    }
    async function run(queue: DetailPack[], manual: boolean) {
      const failed: DetailPack[] = [];
      for (const [index, pack] of queue.entries()) {
        if (signal.aborted) return;
        const next = queue[index + 1];
        if (next && !pending.has(next))
          pending.set(next, request(next, manual));
        const current = pending.get(pack) ?? request(pack, manual);
        pending.delete(pack);
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            const result = await (attempt ? request(pack, true) : current);
            if ('error' in result) throw result.error;
            await apply(pack, result.bytes);
            progress.loaded++;
            break;
          } catch (error) {
            if (signal.aborted) return;
            if (!attempt) continue;
            console.warn('Could not refine house textures', pack.url, error);
            failed.push(pack);
            progress.failed++;
          }
        }
      }
      if (signal.aborted) return;
      if (failed.length) {
        progress.status = 'degraded';
        retryButton?.(() => {
          if (signal.aborted || progress.status !== 'degraded') return;
          progress.status = 'loading';
          progress.failed = 0;
          retryButton?.(null);
          void run(failed, true);
        });
        return;
      }
      afterFrame(() => {
        if (signal.aborted) return;
        progress.fullMs = performance.now();
        progress.status = 'ready';
      });
    }
    void run(packs, false);
  };
}
