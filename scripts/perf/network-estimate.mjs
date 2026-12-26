// Keep this release's forecast fixed, independently of a later production
// capture, the round selected in the UI, and local raw capture availability.
import archive from '../../docs/performance/optimizations/evidence/network-entry.json' with { type: 'json' };

function median(id, scenario, key) {
  const column = archive.fields.indexOf(key);
  const values = archive.measurements[id].rows
    .filter((row) => row[1] === scenario)
    .map((row) => row[column])
    .sort((a, b) => a - b);
  if (values.length !== 3 || !values.every(Number.isFinite))
    throw new Error(`Missing forecast input ${id}/${scenario}/${key}`);
  return values[1];
}

// Only project the model window for first visits. DNS, document delivery,
// preload lead time, decoding and scene setup retain their online costs.
// No equivalent direct-entry A/B test exists, so use the cold link proxy.
function estimate(scenario) {
  const warm = scenario === 'revisit';
  const proxy = warm ? 'revisit' : 'link';
  const field = warm ? 'controlsMs' : 'modelSpanMs';
  const before = median('before-20', proxy, field);
  const after = median('after-20', proxy, field);
  const baseline = median('home-disk', scenario, 'controlsMs');
  const onlineSpan = median('home-disk', scenario, 'modelSpanMs');
  const saved = warm ? before - after : onlineSpan * (1 - after / before);
  return {
    method: warm ? 'warm-controls-difference' : 'cold-model-window-ratio',
    input: {
      scenario: proxy,
      field,
      beforeMs: before,
      afterMs: after,
      baselineControlsMs: baseline,
      baselineModelSpanMs: onlineSpan,
    },
    controlsMs: Math.round(baseline - saved),
    modelTransferBytes: median('after-20', proxy, 'modelTransferBytes'),
  };
}
export const releaseEstimates = Object.fromEntries(
  ['link', 'direct', 'revisit'].map((k) => [k, estimate(k)]),
);
