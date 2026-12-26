// Run on a fresh static export. Keep the original GLBs for older browsers.
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync, gunzipSync } from 'node:zlib';
import assets from '../src/components/scene/model-assets.json' with { type: 'json' };
import { splitTextures } from './pack-textures.mjs';

// A single 25 MB response can be downloaded again even on an immediate revisit
// in a memory-only browser. Each part must be independently decodable/cacheable.
export function packModel(name, original) {
  if (!/^[a-z0-9-]+\.(glb|bin)$/.test(name) || !original.length)
    throw new Error('Invalid model');
  const gzip = name.endsWith('.glb');
  const size = gzip ? 3 * 1024 * 1024 : original.length;
  const count = Math.ceil(original.length / size);
  return Array.from({ length: count }, (_, index) => {
    const part = original.subarray(index * size, (index + 1) * size);
    const bytes = gzip ? gzipSync(part, { level: 9 }) : part;
    // RFC 1952 OS = unknown. Keep the same immutable URL across build hosts.
    if (gzip) bytes[9] = 0xff;
    if (gzip && !gunzipSync(bytes).equals(part))
      throw new Error('Gzip mismatch: ' + name);
    const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 20);
    const suffix = count > 1 ? `.${index + 1}of${count}` : '';
    return {
      url: `/models/immutable/${hash}/${name}${suffix}${gzip ? '.gz' : ''}`,
      bytes,
    };
  });
}

export function entryHints(scene, urls, details) {
  if (!/^_next\/static\/chunks\/[\w-]+\.js$/.test(scene))
    throw new Error('Missing scene chunk');
  // Reuse the same URL and credentials mode as fetch. Only speculate on one
  // part, so HTML, CSS and the responsive poster can take priority.
  return `<link rel="modulepreload" href="/${scene}" crossorigin="anonymous" fetchpriority="low"><script>
window.__BAMBOO_ASSETS__=${JSON.stringify(urls)};
if(typeof DecompressionStream==="function"&&new URLSearchParams(location.search).get("progressive")!=="0"){
  window.__BAMBOO_DETAILS__=${JSON.stringify(details)};
}else{
  delete window.__BAMBOO_ASSETS__["architecture.glb"];
}
if(window.__BAMBOO_DETAILS__&&!navigator.connection?.saveData){
  const hint=document.createElement("link");
  hint.rel="preload";hint.as="fetch";hint.crossOrigin="anonymous";hint.fetchPriority="low";
  hint.href=window.__BAMBOO_ASSETS__["architecture.glb"][0];
  document.head.appendChild(hint);
}
</script>`;
}

export async function packModels(directory, check = false) {
  const manifest = JSON.parse(
    await readFile(join(directory, '.vite/manifest.json'), 'utf8'),
  );
  const scene = manifest['src/components/scene/scene.ts']?.file;
  if (check) {
    const headers = await readFile(join(directory, '_headers'), 'utf8');
    for (const prefix of [
      '/models/immutable/',
      '/_next/static/chunks/',
      '/_next/static/css/',
    ]) {
      if (
        !headers.includes(
          prefix + '*\n  Cache-Control: public, max-age=31536000, immutable',
        )
      ) {
        throw new Error('Missing immutable cache policy for ' + prefix);
      }
    }
  }
  const urls = {};
  const details = { packs: [] };
  let rawBytes = 0,
    detailBytes = 0,
    packedBytes = 0;
  async function emit({ url, bytes }) {
    const file = join(directory, url);
    if (check) {
      if (!(await readFile(file)).equals(bytes))
        throw new Error('Changed packed data: ' + url);
    } else {
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, bytes);
    }
  }
  for (const name of [...assets.requiredModels, assets.lodName]) {
    const raw = await readFile(join(directory, 'models', name));
    let base = raw;
    if (name === 'architecture.glb') {
      const split = await splitTextures(raw);
      base = split.base;
      for (const [index, pack] of split.packs.entries()) {
        const [part] = packModel(`detail-${index + 1}.bin`, pack.bytes);
        await emit(part);
        detailBytes += part.bytes.length;
        details.packs.push({ url: part.url, images: pack.images });
      }
    }
    const parts = packModel(name, base);
    for (const { url, bytes } of parts) {
      await emit({ url, bytes });
      if (name.endsWith('.glb')) packedBytes += bytes.length;
    }
    urls[name] = parts.map(({ url }) => url);
    if (name.endsWith('.glb')) rawBytes += raw.length;
    if (check)
      console.log(
        name,
        parts.length,
        'requests,',
        parts.reduce((sum, p) => sum + p.bytes.length, 0),
        'B',
      );
  }
  // A size regression is deterministic even when CI has no GPU or network.
  if (check && packedBytes > 16_000_000)
    throw new Error(`Startup GLB budget exceeded: ${packedBytes} B > 16 MB`);
  if (check && packedBytes + detailBytes > 29_000_000)
    throw new Error(
      `Full GLB budget exceeded: ${packedBytes + detailBytes} B > 29 MB`,
    );
  const hints = entryHints(scene, urls, details);
  await readFile(join(directory, scene));
  const entries = [];
  for (const entry of ['index', 'en', 'cn', 'ja']) {
    const file = join(directory, entry + '.html');
    const html = await readFile(file, 'utf8');
    if (check) {
      if (!html.includes(hints))
        throw new Error('Missing or stale asset URLs: ' + entry);
      continue;
    }
    if (!html.includes('</head>') || html.includes('window.__BAMBOO_ASSETS__='))
      throw new Error('Expected fresh export: ' + entry);
    entries.push({ file, html });
  }
  // Don't activate a new manifest until every asset and page has passed validation.
  for (const { file, html } of entries)
    await writeFile(file, html.replace('</head>', hints + '</head>'));
  console.log(`Required models: ${rawBytes} → ${packedBytes} B (gzip)`);
  console.log(
    `Original textures: ${details.packs.length} packs, ${detailBytes} B; full models: ${packedBytes + detailBytes} B`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await packModels('dist/client', process.argv.includes('--check'));
}
