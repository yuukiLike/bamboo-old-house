import assert from 'node:assert/strict';
import test from 'node:test';
import { performanceHistory } from '../scripts/perf/network-history.mjs';
import { createHistoryView } from '../scripts/perf/network-history-view.mjs';

// Freeze the first three releases and their 18 captures, including retests.
const versions = performanceHistory()
  .slice(0, 3)
  .map((v) => ({
    ...v,
    captures: v.captures.filter(
      (c) => c.createdAt <= '2026-12-26T16:55:34.974Z',
    ),
  }));
const settings = {
  esc: String,
  icon: String,
  button: String,
  select: String,
  time: String,
  size: String,
  unit: String,
  percent: String,
  scenarios: { direct: '直接', link: '跨页', revisit: '复访' },
};
type View = ReturnType<typeof createHistoryView>;
function pairKeys(view: View) {
  return view
    .model()
    .pairs.map(({ from, to }: { from: number; to: number }) => from + '-' + to)
    .sort();
}
function stages(view: View) {
  const { before, local, after } = view.model();
  return [before, local, after].map((row) => row.controls ?? null);
}

await test('a pair selects both endpoints, including an earlier target and a skipped release', () => {
  const view = createHistoryView(versions, settings, 'desktop');
  assert.deepEqual(pairKeys(view), ['0-1', '0-2', '1-2']);
  const { baseline, current, before, localBefore, local, after } = view.model();
  assert.deepEqual([baseline.i, current.i], [1, 2]);
  assert.deepEqual(stages(view), [17897, 10447.8, 11619.6]);
  assert.deepEqual(
    [before.capture.online, local.capture.online, after.capture.online],
    [true, false, true],
  );
  assert.equal(localBefore.controls - local.controls, 4899.5);
  assert.equal(after.total - before.total, 1028568);
  assert.equal(before.base - after.base, 11867260);

  view.update('history-pair', '0-1');
  assert.deepEqual(stages(view), [25053, 15347.3, 17897]);
  assert.equal(view.model().current.i, 1);
  view.update('history-pair', '0-2');
  assert.deepEqual(stages(view), [25053, 10447.8, 11619.6]);
  assert.equal(view.model().localBefore.controls, 20047);
});

await test('local retests update only the selected condition and never substitute for direct visits', () => {
  const view = createHistoryView(versions, settings);
  view.update('history-pair', '0-1');
  view.update('history-group', '0');
  view.update('history-date-1', '1');
  assert.deepEqual(stages(view), [25053, 15276, 17897]);
  assert.equal(view.model().current.controls, 15276);
  view.update('history-group', '3');
  assert.deepEqual(stages(view), [25053, 15276, 17897]);
  view.update('history-scenario', 'direct');
  assert.deepEqual(stages(view), [24939, null, 17923]);
  view.update('history-scenario', 'revisit');
  assert.deepEqual(stages(view), [4376, 4042.5, 4234]);
  assert.equal(view.model().after.total, 0);
});

await test('mobile comparisons keep the selected pair even where both measurements are missing', () => {
  const view = createHistoryView(versions, settings, 'mobile');
  assert.deepEqual(stages(view), [27065, 20476.5, 12045.1]);
  assert.equal(view.model().localBefore.controls, 32578.5);
  view.update('history-group', '1');
  view.update('history-date-1', '1');
  assert.equal(view.model().localBefore.controls, 32795.2);
  assert.equal(view.model().before.controls, 27065);
  view.update('history-group', '2');
  assert.equal(view.model().local.controls, 10449.7);
  assert.ok(!view.model().localBefore.capture);
  view.update('history-pair', '0-1');
  const { baseline, current } = view.model();
  assert.deepEqual([baseline.i, current.i], [0, 1]);
  assert.ok(!baseline.capture && !current.capture);
  assert.doesNotThrow(() => view.render());
  view.update('history-group', '5');
  // The earlier 8 Mbps retest is still selected, now as the target.
  assert.deepEqual(stages(view), [null, 32795.2, 27065]);
  view.update('history-group', '1');
  view.update('history-date-1', '0');
  assert.deepEqual(stages(view), [null, 32578.5, 27065]);
  view.update('history-group', '4');
  assert.deepEqual(stages(view), [23855, null, 17887]);
  assert.equal(view.model().before.runs.length, 1);
});

await test('a fourth release offers six forward comparisons and defaults to the last two', () => {
  const next = { ...versions[2], id: 'next', label: '下一版' };
  const view = createHistoryView([...versions, next], settings);
  assert.deepEqual(pairKeys(view), ['0-1', '0-2', '0-3', '1-2', '1-3', '2-3']);
  assert.deepEqual([view.model().baseline.i, view.model().current.i], [2, 3]);
  view.update('history-pair', '1-3');
  assert.deepEqual([view.model().baseline.i, view.model().current.i], [1, 3]);
});
