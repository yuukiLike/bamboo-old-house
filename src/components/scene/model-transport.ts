declare global {
  interface Window {
    __BAMBOO_ASSETS__?: Record<string, string[]>;
  }
}

export function modelUrls(path: string, version: string) {
  const name = path.split('/').at(-1)!;
  const parts =
    typeof window === 'undefined'
      ? undefined
      : window.__BAMBOO_ASSETS__?.[name];
  if (
    parts?.length &&
    (!parts[0].endsWith('.gz') || typeof DecompressionStream === 'function')
  )
    return parts;
  return [path + '?v=' + encodeURIComponent(version)];
}

export async function decodePart(response: Response, url: string) {
  if (!response.ok) throw new Error(`资源未能载入 (${response.status})`);
  const bytes = await response.arrayBuffer();
  if (!bytes.byteLength) throw new Error('资源为空');
  // Fetch removes HTTP content encodings. Some hosts send the .gz file as
  // opaque bytes, others have already decoded it (e.g. Vite preview).
  if (
    url.endsWith('.gz') &&
    bytes.byteLength >= 3 &&
    new DataView(bytes).getUint16(0) === 0x1f8b &&
    new Uint8Array(bytes)[2] === 8
  ) {
    const decoded = new Blob([bytes])
      .stream()
      .pipeThrough(new DecompressionStream('gzip'));
    return new Response(decoded).arrayBuffer();
  }
  return bytes;
}

export async function downloadModel(
  path: string,
  version: string,
  signal: AbortSignal,
) {
  signal.throwIfAborted();
  const urls = modelUrls(path, version);
  const parts = await Promise.all(
    urls.map(async (url) => {
      const response = await fetch(url, { signal });
      const data = await decodePart(response, url);
      signal.throwIfAborted();
      return data;
    }),
  );
  // Promise.all preserves the manifest order even when parts finish out of order.
  return {
    parts,
    bytes: parts.reduce((total, part) => total + part.byteLength, 0),
  };
}

export function assembleModel({
  parts,
  bytes,
}: Awaited<ReturnType<typeof downloadModel>>) {
  const buffer = parts.length === 1 ? parts[0] : new ArrayBuffer(bytes);
  if (parts.length > 1) {
    const target = new Uint8Array(buffer);
    let offset = 0;
    for (const part of parts) {
      target.set(new Uint8Array(part), offset);
      offset += part.byteLength;
    }
  }
  const header = new DataView(buffer);
  if (
    bytes < 12 ||
    header.getUint32(0, true) !== 0x46546c67 ||
    header.getUint32(8, true) !== bytes
  ) {
    throw new Error('GLB_ASSET_MISMATCH');
  }
  return buffer;
}
