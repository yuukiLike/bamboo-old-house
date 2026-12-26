import sharp from 'sharp';

const aligned = (bytes) => Math.ceil(bytes / 4) * 4;
const imageThreshold = 48 * 1024;
const packTarget = 3 * 1024 * 1024;

// This exporter writes one embedded buffer, a JSON chunk and a BIN chunk.
// Never silently drop additional chunks or modify an external buffer.
function readGlb(bytes) {
  if (bytes.length < 28) throw new Error('Truncated GLB');
  const end = 20 + bytes.readUInt32LE(12);
  if (
    end % 4 ||
    end + 8 > bytes.length ||
    bytes.toString('ascii', 0, 4) !== 'glTF' ||
    bytes.readUInt32LE(4) !== 2 ||
    bytes.readUInt32LE(8) !== bytes.length ||
    bytes.toString('ascii', 16, 20) !== 'JSON' ||
    bytes.toString('ascii', end + 4, end + 8) !== 'BIN\0' ||
    end + 8 + bytes.readUInt32LE(end) !== bytes.length
  )
    throw new Error('Invalid two-chunk GLB');
  const doc = JSON.parse(bytes.toString('utf8', 20, end));
  const bin = bytes.subarray(end + 8);
  if (doc.buffers[0].uri || aligned(doc.buffers[0].byteLength) !== bin.length)
    throw new Error('Expected one embedded GLB buffer');
  return { doc, bin };
}

function encodeGlb(doc, bin) {
  const json = Buffer.from(JSON.stringify(doc));
  const end = 20 + aligned(json.length);
  const bytes = Buffer.alloc(end + 8 + bin.length);
  bytes.write('glTF');
  bytes.writeUInt32LE(2, 4);
  bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(end - 20, 12);
  bytes.write('JSON', 16);
  json.copy(bytes, 20);
  bytes.fill(32, 20 + json.length, end);
  bytes.writeUInt32LE(bin.length, end);
  bytes.write('BIN\0', end + 4);
  bin.copy(bytes, end + 8);
  return bytes;
}

// The exporter shares a single span between multiple glTF images, sometimes
// via separate bufferViews. Preserve all image/texture/material indices.
function imageSpans(doc, bin) {
  const unique = new Map();
  for (const [index, image] of doc.images.entries()) {
    const view = doc.bufferViews[image.bufferView];
    const mime = image.mimeType;
    if (
      view?.buffer !== 0 ||
      view.byteLength < imageThreshold ||
      !['image/png', 'image/jpeg'].includes(mime)
    )
      continue;
    const start = view.byteOffset ?? 0;
    const end = start + view.byteLength;
    if (start % 4 || end > doc.buffers[0].byteLength)
      throw new Error('Invalid image span in GLB');
    if (!unique.has(start))
      unique.set(start, {
        start,
        end,
        mime,
        name: image.name ?? '',
        bytes: bin.subarray(start, end),
        refs: [],
      });
    const item = unique.get(start);
    if (item.end !== end || item.mime !== mime)
      throw new Error('Conflicting images in GLB');
    item.refs.push({ index, view });
  }
  return [...unique.values()].sort((a, b) => a.start - b.start);
}

async function previewFor(image) {
  // Keep the façade readable from the starting camera. Preserve alpha and
  // avoid lossy recompression of normal/roughness maps, including previews.
  const size = image.name.startsWith('Reference_lime_facade_')
    ? 512
    : image.mime === 'image/jpeg'
      ? 320
      : 192;
  const source = sharp(image.bytes);
  const original = await source.metadata();
  if (Math.max(original.width, original.height) <= size) return;
  const thumbnail = source.resize(size, size, { fit: 'inside' });
  const preview = await (
    image.mime === 'image/png'
      ? thumbnail.png({ compressionLevel: 9 })
      : thumbnail.jpeg({ quality: 90 })
  ).toBuffer();
  const small = await sharp(preview).metadata();
  if (
    small.format !== original.format ||
    small.hasAlpha !== original.hasAlpha ||
    Math.max(small.width, small.height) !== size
  )
    throw new Error('Invalid texture preview: ' + image.name);
  return preview;
}

function replaceImages(doc, bin, changes) {
  const previews = new Map();
  const chunks = [];
  let cursor = 0;
  for (const item of changes) {
    if (item.start < cursor) throw new Error('Overlapping GLB images');
    chunks.push(
      bin.subarray(cursor, item.start),
      item.preview,
      Buffer.alloc(aligned(item.preview.length) - item.preview.length),
    );
    for (const ref of item.refs) previews.set(ref.view, item.preview);
    cursor = aligned(item.end);
  }
  chunks.push(bin.subarray(cursor));
  const result = Buffer.concat(chunks);

  function relocate(view) {
    // In a meshopt GLB, buffer 1 names the virtual decoded geometry. Its
    // offsets stay fixed; the extension itself points into the compact BIN.
    if (view?.buffer !== 0) return;
    const start = view.byteOffset ?? 0;
    const original = bin.subarray(start, start + view.byteLength);
    const preview = previews.get(view);
    let offset = start;
    for (const item of changes) {
      if (start >= aligned(item.end)) {
        offset -= aligned(item.end) - item.start - aligned(item.preview.length);
      } else {
        if (!preview && start + view.byteLength > item.start)
          throw new Error('Non-image view overlaps replaced texture');
        break;
      }
    }
    view.byteOffset = offset;
    if (preview) view.byteLength = preview.length;
    const moved = result.subarray(offset, offset + view.byteLength);
    if (moved.length !== view.byteLength || !moved.equals(preview ?? original))
      throw new Error('GLB buffer relocation mismatch');
  }
  for (const view of doc.bufferViews) {
    relocate(view);
    relocate(view.extensions?.EXT_meshopt_compression);
  }
  // Include final padding even if the original last image excluded it.
  doc.buffers[0].byteLength = result.length;
  return encodeGlb(doc, result);
}

function detailPacks(changes) {
  // One contiguous original per image, including the large façade. Keep the
  // exterior ahead of indoor detail without splitting individual images.
  const priority = ({ name }) =>
    name.startsWith('Reference_lime_facade_')
      ? 0
      : /^(Interior|Owner|Kitchen)_/.test(name)
        ? 2
        : 1;
  const packs = [];
  for (const item of [...changes].sort(
    (a, b) => priority(a) - priority(b) || b.bytes.length - a.bytes.length,
  )) {
    let pack = packs.at(-1);
    if (!pack || pack.length + item.bytes.length > packTarget) {
      pack = { length: 0, chunks: [], images: [] };
      packs.push(pack);
    }
    const { bytes, mime } = item;
    for (const { index } of item.refs)
      pack.images.push({
        index,
        offset: pack.length,
        length: bytes.length,
        mime,
      });
    pack.chunks.push(bytes);
    pack.length += bytes.length;
  }
  return packs.map(({ chunks, images }) => ({
    bytes: Buffer.concat(chunks),
    images,
  }));
}

export async function splitTextures(bytes) {
  const { doc, bin } = readGlb(bytes);
  const changes = [];
  // Bound native decode memory even for large 4K sources.
  for (const image of imageSpans(doc, bin)) {
    const preview = await previewFor(image);
    if (preview && preview.length * 2 <= image.bytes.length)
      changes.push({ ...image, preview });
  }
  if (!changes.length) return { base: bytes, packs: [] };
  const packs = detailPacks(changes);
  // Verify the runtime lookup before relocating the original image views.
  for (const pack of packs) {
    for (const { index, offset, length } of pack.images) {
      const view = doc.bufferViews[doc.images[index].bufferView];
      const start = view.byteOffset ?? 0;
      const original = bin.subarray(start, start + view.byteLength);
      if (!pack.bytes.subarray(offset, offset + length).equals(original))
        throw new Error('Original texture mismatch at image ' + index);
    }
  }
  return { base: replaceImages(doc, bin, changes), packs };
}
