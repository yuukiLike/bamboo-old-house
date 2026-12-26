import assert from 'node:assert/strict';
import test from 'node:test';
import { comparePixels } from '../scripts/perf/progressive-smoke.mjs';

await test('progressive comparison distinguishes exact frames and GPU rounding', () => {
  const original = Buffer.alloc(3000, 90);
  const result = comparePixels(original, Buffer.from(original));
  assert.equal(result.exact, true);
  assert.equal(result.pass, true);
  const close = Buffer.from(original);
  close[0]++;
  const rounded = comparePixels(original, close);
  assert.equal(rounded.exact, false);
  assert.equal(rounded.pass, true);
  assert.equal(rounded.max, 1);
  assert.equal(rounded.meanAbsoluteError, 1 / 3000);
  assert.equal(rounded.changedFraction, 0);
});

await test('progressive comparison catches small missing details and global tint independently', () => {
  const original = Buffer.alloc(3000, 90);
  const altered = Buffer.from(original);
  // Three changed channels in one pixel and one in the next count as two pixels.
  altered.fill(100, 0, 4);
  const local = comparePixels(original, altered);
  assert.equal(local.changedFraction, 2 / 1000);
  assert.equal(local.pass, false);
  const tint = comparePixels(original, Buffer.alloc(3000, 91));
  assert.equal(tint.changedFraction, 0);
  assert.equal(tint.pass, false);
  assert.throws(() => comparePixels(original, Buffer.alloc(30)), /Pixel count/);
  assert.throws(() => comparePixels(Buffer.alloc(2), Buffer.alloc(2)), /RGB/);
});
