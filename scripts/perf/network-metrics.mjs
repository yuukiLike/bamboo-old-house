import {
  classifyResourceCache,
  summarizeResourceCache,
} from '../../tools/scene-perf/core/resource-cache.mjs';

const edgeStatuses = new Set([
  'HIT',
  'MISS',
  'EXPIRED',
  'STALE',
  'BYPASS',
  'REVALIDATED',
  'UPDATING',
  'DYNAMIC',
  'NONE/UNKNOWN',
]);
const cacheDirective =
  /^(?:(?:s-maxage|max-age|stale-while-revalidate|stale-if-error)=\d+|public|private|immutable|no-store|no-cache|must-revalidate|proxy-revalidate|no-transform)$/;

const value = (n) => (Number.isFinite(n) && n >= 0 ? n : null);
const elapsed = (from, to) =>
  value(from) !== null && value(to) !== null ? value(to - from) : null;

// The curl and CDP collectors pass lower-case header names and scalar values.
export function normalizeCacheHeaders(headers) {
  const edge = headers['cf-cache-status']?.trim().toUpperCase();
  const age = headers.age;
  const encoding = headers['content-encoding'];
  return {
    edge: edgeStatuses.has(edge) ? edge : null,
    age:
      /^\d+$/.test(age) && Number.isSafeInteger(Number(age))
        ? Number(age)
        : null,
    contentEncoding: /^(?:br|gzip|deflate|zstd|identity)$/i.test(encoding)
      ? encoding
      : null,
    cacheControl:
      headers['cache-control']
        ?.toLowerCase()
        .split(',')
        .map((s) => s.trim())
        .filter((s) => cacheDirective.test(s))
        .join(', ') || null,
  };
}

// A locally reused response can include a CF-Cache-Status and Age from a
// previous visit. Only keep those fields from this visit's wire response.
function edgeEvidence(network, cache) {
  const wire =
    cache.wireStatus !== null &&
    ['network', 'revalidated'].includes(cache.status)
      ? network?.wireResponseHeaders
      : null;
  return normalizeCacheHeaders({
    'cf-cache-status': wire?.['cf-cache-status'],
    age: wire?.age,
    'content-encoding':
      wire?.['content-encoding'] ??
      network?.responseHeaders?.['content-encoding'],
    'cache-control': cache.cacheControl,
  });
}

function describe(
  entry,
  pageUrl,
  { requiredModels, lodName, modelPath, assetOrigins = [] },
) {
  if (!entry?.name || !URL.canParse(entry.name, pageUrl)) return null;
  const url = new URL(entry.name, pageUrl);
  if (!['http:', 'https:'].includes(url.protocol)) return null;
  const sameOrigin = url.origin === pageUrl.origin;
  const allowed = sameOrigin || assetOrigins.includes(url.origin);
  const path = allowed ? url.pathname : '[third-party]';
  // Clone before exec so even a caller's global pattern has no shared cursor.
  const match = allowed ? new RegExp(modelPath).exec(path) : null;
  const name = match?.[1];
  const cache = classifyResourceCache(entry, { pageUrl: pageUrl.href });
  const startMs = value(entry.startTime);
  // Navigation duration extends to loadEventEnd. Use responseEnd for the
  // document so its interval is comparable with the resource rows.
  const endMs =
    value(entry.responseEnd) ??
    (entry.entryType === 'resource' &&
    startMs !== null &&
    value(entry.duration) !== null
      ? startMs + entry.duration
      : null);
  const failed =
    entry.network?.failed === true ||
    [cache.responseStatus, cache.wireStatus].some((status) => status >= 400) ||
    (cache.wireStatus === 304 && cache.status !== 'revalidated') ||
    (sameOrigin &&
      entry.responseStatus === 0 &&
      !cache.responseStatus &&
      !cache.encodedBodyBytes);
  const row = {
    path,
    assetOrigin: !sameOrigin && allowed ? url.origin : null,
    model: requiredModels.includes(name) || name === lodName ? name : null,
    part: Number(match?.groups?.part ?? 1),
    totalParts: Number(match?.groups?.total ?? 1),
    startMs,
    endMs,
    durationMs: elapsed(startMs, endMs),
    waitMs:
      entry.requestStart > 0
        ? elapsed(entry.requestStart, entry.responseStart)
        : null,
    downloadMs:
      entry.responseStart > 0 ? elapsed(entry.responseStart, endMs) : null,
    transferBytes: cache.transferBytes,
    encodedBytes: cache.encodedBodyBytes,
    decodedBytes: cache.decodedBodyBytes,
    cache: cache.status,
    cacheSource: cache.source,
    wireStatus: cache.wireStatus,
    responseStatus: cache.responseStatus,
    protocol: /^(?:h[23](?:-\d+)?|http\/[0-9.]+|quic)$/i.test(
      entry.nextHopProtocol,
    )
      ? entry.nextHopProtocol
      : null,
    ...edgeEvidence(entry.network, cache),
    failed,
    incomplete: entry.network?.complete === false,
  };
  // The full cache record is used for aggregation only. It can contain
  // response headers such as opaque ETags which do not belong in the report.
  return { row, cache };
}

// Only manifest-declared packs count toward the final model. Keep every
// transfer attempt, but a single successful response per pack is sufficient.
function textureMetrics(textures, entries, pageUrl, modelTransferBytes) {
  if (!textures) return {};
  const { status, total, loaded, failed, fullMs, urls } = textures;
  const original = status === 'original';
  const expected = new Set();
  if (!original) {
    for (const name of urls) {
      const url = new URL(name, pageUrl);
      expected.add(url.origin + url.pathname);
    }
  }
  const seen = new Set();
  const complete = new Set();
  const packs = entries.filter(({ row }) => {
    const key = (row.assetOrigin ?? pageUrl.origin) + row.path;
    if (!expected.has(key) || row.model) return false;
    seen.add(key);
    if (!row.failed && !row.incomplete) complete.add(key);
    return true;
  });
  const detailCache = summarizeResourceCache(packs);
  const detailMissing = expected.size - complete.size;
  const detailTransferBytes = original
    ? 0
    : expected.size &&
        !detailMissing &&
        detailCache.transferKnownCount === packs.length
      ? detailCache.transferBytes
      : null;
  return {
    textureStatus: ['ready', 'loading', 'degraded', 'original'].includes(status)
      ? status
      : 'unknown',
    textureTotal: value(total),
    textureLoaded: value(loaded),
    textureFailed: value(failed),
    fullMs:
      status === 'ready' &&
      total > 0 &&
      total === expected.size &&
      loaded === total &&
      failed === 0
        ? value(fullMs)
        : null,
    detailPacks: expected.size,
    detailMissing,
    detailRetries: packs.length - seen.size,
    detailCache,
    detailTransferBytes,
    totalModelTransferBytes:
      modelTransferBytes !== null && detailTransferBytes !== null
        ? modelTransferBytes + detailTransferBytes
        : null,
  };
}

/** @param {{requiredModels: string[], lodName: string | null, modelPath: RegExp, assetOrigins?: string[]}} assets */
export function summarizeEntry(snapshot, assets) {
  const { requiredModels, lodName, modelPath, assetOrigins = [] } = assets;
  if (
    !Array.isArray(assetOrigins) ||
    !assetOrigins.every(
      (origin) =>
        typeof origin === 'string' &&
        URL.canParse(origin) &&
        new URL(origin).origin === origin &&
        /^https?:/.test(origin),
    ) ||
    !Array.isArray(requiredModels) ||
    !requiredModels.length ||
    !requiredModels.every((name) => typeof name === 'string' && name) ||
    new Set(requiredModels).size !== requiredModels.length ||
    !(modelPath instanceof RegExp) ||
    (lodName !== null &&
      (!lodName ||
        typeof lodName !== 'string' ||
        requiredModels.includes(lodName)))
  ) {
    throw new Error(
      'Expected unique required model names, a separate lodName or null, a modelPath RegExp, and optional HTTP asset origins',
    );
  }
  const pageUrl = new URL(snapshot.pageUrl);
  const nav = snapshot.navigation?.[0];
  const navigation = describe(nav, pageUrl, assets)?.row ?? null;
  const entries = (snapshot.resources ?? [])
    .map((entry) => describe(entry, pageUrl, assets))
    .filter(Boolean);
  const resources = entries.map((entry) => entry.row);
  const models = entries.filter((entry) =>
    requiredModels.includes(entry.row.model),
  );
  const modelCache = summarizeResourceCache(models);
  const successful = models.filter(({ row }) => !row.failed && !row.incomplete);
  const modelsMissing = [],
    duplicateModels = [];
  for (const name of requiredModels) {
    const requests = models.filter(({ row }) => row.model === name);
    const total = requests[0]?.row.totalParts;
    const complete = successful.filter(({ row }) => row.model === name);
    if (
      !total ||
      requests.some(
        ({ row }) =>
          row.totalParts !== total || row.part < 1 || row.part > total,
      ) ||
      new Set(complete.map(({ row }) => row.part)).size !== total
    )
      modelsMissing.push(name);
    if (new Set(requests.map(({ row }) => row.part)).size !== requests.length)
      duplicateModels.push(name);
  }

  // Parallel transfers overlap. The model window excludes background LOD,
  // and an incomplete capture must not look like a faster complete one.
  const firstModelMs =
    models.length && models.every(({ row }) => row.startMs !== null)
      ? Math.min(...models.map(({ row }) => row.startMs))
      : null;
  const lastModelMs =
    successful.length &&
    !modelsMissing.length &&
    successful.every(({ row }) => row.durationMs !== null)
      ? Math.max(...successful.map(({ row }) => row.endMs))
      : null;
  const modelTransferBytes =
    !modelsMissing.length && modelCache.transferKnownCount === models.length
      ? modelCache.transferBytes
      : null;
  const readyMs = value(snapshot.readyMs);
  const secure = nav?.secureConnectionStart;
  const connectionMs = elapsed(nav?.connectStart, nav?.connectEnd);
  const tlsMs =
    secure > 0 ? elapsed(secure, nav?.connectEnd) : secure === 0 ? 0 : null;
  const capture = snapshot.networkCapture;
  return {
    ttfbMs:
      nav?.responseStart > 0 ? elapsed(nav.startTime, nav.responseStart) : null,
    dnsMs: elapsed(nav?.domainLookupStart, nav?.domainLookupEnd),
    connectionMs,
    // TLS is a subinterval of connectStart..connectEnd. HTTP/3 uses QUIC.
    tcpMs: /^(h3|quic)/i.test(navigation?.protocol)
      ? null
      : elapsed(nav?.connectStart, secure > 0 ? secure : nav?.connectEnd),
    tlsMs,
    redirectMs:
      nav?.redirectCount > 0 && !nav.redirectEnd
        ? null
        : elapsed(nav?.redirectStart, nav?.redirectEnd),
    fcpMs: value(snapshot.fcpMs),
    lcpMs: value(snapshot.lcpMs),
    posterMs: value(snapshot.posterMs),
    controlsMs: value(snapshot.controlsMs),
    readyMs,
    firstModelMs,
    lastModelMs,
    modelSpanMs: elapsed(firstModelMs, lastModelMs),
    afterModelsMs: elapsed(lastModelMs, readyMs),
    modelTransferBytes,
    ...textureMetrics(snapshot.textures, entries, pageUrl, modelTransferBytes),
    modelCache,
    modelsMissing,
    duplicateModels,
    navigation,
    resources,
    lod: lodName ? resources.filter((row) => row.model === lodName) : [],
    networkCapture: capture
      ? {
          available: capture.available === true,
          disconnected: capture.disconnected === true,
          truncated: capture.truncated === true,
          missing: value(capture.missing),
          matched: value(capture.entries?.matched),
          missingWireStatus: value(capture.missingWireStatus),
        }
      : null,
  };
}
