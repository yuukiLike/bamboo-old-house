// Compare what Chromium actually presented. Calling diagnostics.getPoster()
// would force a new render and hide missed invalidations in a resting scene.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import sharp from 'sharp';
import bamboo from './adapters/bamboo.cjs';

const devices = {
  desktop: { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 },
  mobile: {
    viewport: { width: 402, height: 874 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
};
const cases = ['visual', 'delay', 'retry', 'failure', 'fallback', 'corrupt'];
const detail = (url) =>
  /\/models\/immutable\/[^/]+\/detail-[^/]+\.bin(?:\.gz)?$/.test(url.pathname);
const hall = /^(一楼堂屋|Ground-floor hall|1階の広間)$/;
const limits = {
  meanAbsoluteError: 0.1,
  channelDelta: 8,
  changedFraction: 0.001,
};

// RGB in 8-bit units. Report byte-exact equality separately from the small
// tolerance for GPU rounding.
export function comparePixels(before, after) {
  assert.equal(before.length, after.length, 'Pixel count changed');
  assert(before.length && before.length % 3 === 0, 'Expected RGB pixels');
  let total = 0,
    max = 0,
    changed = 0;
  for (let i = 0; i < before.length; i += 3) {
    let peak = 0;
    for (let j = i; j < i + 3; j++) {
      const delta = Math.abs(before[j] - after[j]);
      total += delta;
      if (delta > peak) peak = delta;
    }
    if (peak > max) max = peak;
    if (peak > limits.channelDelta) changed++;
  }
  const meanAbsoluteError = total / before.length,
    changedFraction = changed / (before.length / 3);
  return {
    exact: max === 0,
    max,
    meanAbsoluteError,
    changedFraction,
    pass:
      meanAbsoluteError <= limits.meanAbsoluteError &&
      changedFraction <= limits.changedFraction,
  };
}

async function capture(page, out, file) {
  // Reduced motion also freezes the wind clock. Wait for the 30 Hz frame
  // pacer, contact-shadow refinement and a compositor pass after each action.
  await page.evaluate(async () => {
    const start = performance.now();
    do {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    } while (performance.now() - start < 300);
    await new Promise((resolve) => requestAnimationFrame(resolve));
  });
  assert.equal(
    await page.locator('.scene-mount.ready canvas').count(),
    1,
    'Missing or duplicate renderer',
  );
  const image = await page.screenshot({
    path: join(out, file),
    style: `
      .experience > :not(.scene-shell), .experience > :not(.scene-shell) *,
      .scene-shell picture, .scene-loading-veil { visibility:hidden!important }
      .scene-mount canvas { outline:none!important }
    `,
  });
  const { data, info } = await sharp(image)
    .removeAlpha()
    .toColourspace('srgb')
    .raw()
    .toBuffer({ resolveWithObject: true });
  assert.equal(info.channels, 3);
  assert(
    data.some((v, i) => Math.abs(v - data[i % 3]) > 8),
    `Blank scene in ${file}`,
  );
  return { data, width: info.width, height: info.height };
}

async function settle(page, view, time) {
  await page
    .locator(
      `.experience.is-${view}[data-time="${time}"]:not(.is-static) .scene-shell[aria-busy="false"]`,
    )
    .waitFor();
}

async function journey(page, shot) {
  await visitYard(page, !shot);
  await shot?.('yard');
  await page.locator('.day-switch button').nth(3).click();
  await settle(page, 'yard', 'night');
  await shot?.('night');
  await page.locator('.day-switch button').nth(1).click();
  await settle(page, 'yard', 'day');
  if (
    (await page.locator('.experience').getAttribute('data-free-mode')) !==
    'true'
  ) {
    await page.locator('.render-toggle').click();
    await page.locator('#enable-free-mode').check();
    await page.locator('#experience-settings .settings-close').click();
  }
  await page.locator('.free-toggle').click();
  await settle(page, 'free', 'day');
  await page.locator('.room-selector').click();
  await page.getByRole('option', { name: hall }).click();
  await page
    .locator('.room-selector')
    .getByText(hall)
    .waitFor({ timeout: 5000 });
  await settle(page, 'free', 'day');
}

async function visitYard(page, rapid = false) {
  if (rapid) {
    // Exercise superseded requests without waiting for an intervening frame.
    await page.evaluate(() => {
      const buttons = document.querySelectorAll('.view-switch button');
      for (const i of [1, 0, 1, 2]) buttons[i].click();
    });
  } else await page.locator('.yard-toggle').click();
  await settle(page, 'yard', 'dusk');
}

async function textures(page, expected) {
  await page.waitForFunction(
    () => window.__BAMBOO_TEXTURES__?.status !== 'loading',
    undefined,
    { polling: 100 },
  );
  const state = await page.evaluate(() => window.__BAMBOO_TEXTURES__);
  assert.equal(state.status, expected);
  if (expected === 'original') return state;
  const { total, loaded, failed, fullMs } = state;
  assert(
    total > 0 && loaded + failed === total,
    'Incomplete texture accounting',
  );
  assert.equal(failed, expected === 'degraded' ? 1 : 0);
  if (expected === 'ready') {
    assert.equal(
      state.restoredImages,
      await page.evaluate(() =>
        window.__BAMBOO_DETAILS__.packs.reduce(
          (n, p) => n + p.images.length,
          0,
        ),
      ),
      'Not every detail image was applied',
    );
    assert(
      Number.isFinite(fullMs) && fullMs > 0,
      'Missing full texture timestamp',
    );
  }
  return state;
}

async function runCase(browser, target, out, run, reference) {
  const { profile, scenario } = run;
  const original = scenario === 'original';
  const context = await browser.newContext({
    ...devices[profile],
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  const gate = Promise.withResolvers();
  try {
    const page = await context.newPage();
    page.setDefaultTimeout(90000);
    page.on('pageerror', (e) => run.errors.push(e.message));
    page.on('console', (msg) => {
      if (
        /context lost|shader error|webgl.*(?:error|invalid)/i.test(msg.text())
      )
        run.errors.push(msg.text());
    });
    page.on('request', (req) => {
      const url = new URL(req.url());
      if (detail(url))
        run.requests[url.pathname] = (run.requests[url.pathname] ?? 0) + 1;
    });
    let restored = false;
    if (scenario === 'fallback') {
      await page.addInitScript(() => {
        window.DecompressionStream = undefined;
      });
    } else if (!original && scenario !== 'visual') {
      await page.route(detail, async (route) => {
        const path = new URL(route.request().url()).pathname;
        if (scenario === 'delay') await gate.promise;
        else {
          run.faultPath ??= path;
          if (
            !restored &&
            run.faultPath === path &&
            (scenario === 'failure' || !run.faults)
          ) {
            run.faults++;
            if (scenario === 'corrupt') {
              const response = await route.fetch();
              const body = await response.body();
              body[body.length - 1] ^= 1;
              return route.fulfill({ response, body });
            }
            return route.fulfill({
              status: 503,
              headers: { 'access-control-allow-origin': '*' },
            });
          }
        }
        await route.continue();
      });
    }
    const url = new URL(target);
    if (original) url.searchParams.set('progressive', '0');
    const response = await page.goto(url.href, {
      waitUntil: 'domcontentloaded',
    });
    assert(response?.ok(), `Navigation failed (${response?.status()})`);
    await page.waitForFunction(bamboo.isReady, undefined, { polling: 100 });
    await settle(page, 'walk', 'dusk');
    run.controls = await page.evaluate(() => ({
      build: window.__BAMBOO__.build,
      quality: window.__BAMBOO__.quality,
      gpu: window.__BAMBOO__.gpu,
      textures: window.__BAMBOO_TEXTURES__,
    }));
    assert.equal(run.controls.quality, profile);
    assert(
      run.controls.textures,
      'Page has no texture diagnostics. Check the deployed build.',
    );

    const shot = async (name, baseline = name) => {
      const file = `${profile}-${scenario}-${name}.png`;
      const frame = await capture(page, out, file);
      const record = { name, file, width: frame.width, height: frame.height };
      run.frames.push(record);
      if (original)
        reference.set(name, { ...frame, build: run.controls.build });
      else {
        const base = reference.get(baseline);
        assert(base, `Missing original for ${baseline}`);
        assert.equal(
          base.build,
          run.controls.build,
          'Build changed during comparison',
        );
        assert.equal(base.width, frame.width);
        assert.equal(base.height, frame.height);
        const diff = comparePixels(base.data, frame.data);
        if (baseline !== name) {
          // Partial quality is informative only. Require equality thresholds
          // once the user-visible texture upgrade has completed.
          record.preview = {
            baseline,
            meanAbsoluteError: diff.meanAbsoluteError,
            changedFraction: diff.changedFraction,
          };
        } else {
          record.diff = diff;
          if (!diff.pass)
            run.errors.push(`Image differs from original: ${file}`);
        }
      }
    };

    if (scenario === 'delay') {
      assert.equal(run.controls.textures.status, 'loading');
      await journey(page);
      await shot('preview-hall', 'hall');
      assert(
        Object.keys(run.requests).length,
        'No detail request was intercepted',
      );
      assert.equal(
        await page.evaluate(() => window.__BAMBOO_TEXTURES__.status),
        'loading',
      );
      gate.resolve();
    }

    run.textures = await textures(
      page,
      original || scenario === 'fallback'
        ? 'original'
        : scenario === 'failure'
          ? 'degraded'
          : 'ready',
    );
    assert.equal(
      Object.keys(run.requests).length,
      original || scenario === 'fallback' ? 0 : run.textures.total,
      'Unexpected number of texture packs',
    );
    for (const [path, count] of Object.entries(run.requests))
      assert.equal(
        count,
        path === run.faultPath ? 2 : 1,
        `Unexpected request count for ${path}`,
      );
    if (['retry', 'failure', 'corrupt'].includes(scenario)) {
      assert.equal(run.faults, scenario === 'failure' ? 2 : 1);
    }
    if (scenario === 'delay') {
      await settle(page, 'free', 'day');
      await shot('hall');
    } else if (scenario === 'failure') {
      await visitYard(page);
      await shot('degraded-yard', 'yard');
      const expected = { ...run.requests, [run.faultPath]: 3 };
      const retry = page.locator('button[data-retry-textures]');
      restored = true;
      await retry.click();
      await page.waitForFunction(
        () => window.__BAMBOO_TEXTURES__.status !== 'degraded',
      );
      run.recovery = await textures(page, 'ready');
      await retry.waitFor({ state: 'hidden' });
      assert.deepEqual(
        run.requests,
        expected,
        'Manual retry should only fetch the failed pack',
      );
      await shot('yard');
    } else {
      await shot('walk');
      if (scenario === 'visual' || original) {
        await journey(page, shot);
        await shot('hall');
      }
    }
  } finally {
    gate.resolve();
    await context.close();
  }
}

function select(value, allowed) {
  const selected = [...new Set(value.split(','))];
  assert(
    selected.every((name) => allowed.includes(name)),
    `Expected values from ${allowed.join(',')}`,
  );
  return selected;
}

async function main() {
  const { values } = parseArgs({
    options: {
      url: { type: 'string', default: 'http://127.0.0.1:4175/cn' },
      out: { type: 'string', default: 'outputs/progressive' },
      profiles: { type: 'string', default: 'desktop,mobile' },
      cases: { type: 'string', default: cases.join(',') },
      help: { type: 'boolean' },
    },
  });
  if (values.help) {
    console.log(
      'node scripts/perf/progressive-smoke.mjs [--url http://127.0.0.1:4175/cn] [--out outputs/progressive] [--profiles desktop,mobile] [--cases visual,delay,retry,failure,fallback,corrupt]',
    );
    return;
  }
  const target = new URL(values.url);
  target.searchParams.delete('progressive');
  if (target.pathname === '/') target.pathname = '/cn';
  const profiles = select(values.profiles, Object.keys(devices));
  const scenarios = ['original', ...select(values.cases, cases)];
  const out = resolve(values.out);
  await mkdir(out, { recursive: true });
  const browser = await chromium.launch({
    headless: true,
    executablePath: process.env.PERF_CHROME || chromium.executablePath(),
    args:
      process.platform === 'darwin'
        ? ['--enable-gpu', '--use-angle=metal']
        : ['--enable-gpu'],
  });
  const report = {
    target: target.origin + target.pathname,
    createdAt: new Date().toISOString(),
    browser: browser.version(),
    limits,
    runs: [],
  };
  try {
    for (const profile of profiles) {
      const reference = new Map();
      for (const scenario of scenarios) {
        const run = {
          profile,
          scenario,
          requests: {},
          faults: 0,
          errors: [],
          frames: [],
        };
        report.runs.push(run);
        try {
          await runCase(browser, target, out, run, reference);
        } catch (e) {
          run.errors.push(e.message);
        }
        run.pass = run.errors.length === 0;
        if (!run.pass) process.exitCode = 1;
        console.log(
          `${profile}/${scenario} ${run.pass ? 'PASS' : 'FAIL'}`,
          run.errors,
        );
        await writeFile(
          join(out, 'results.json'),
          JSON.stringify(report, null, 2) + '\n',
        );
      }
    }
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await main();
