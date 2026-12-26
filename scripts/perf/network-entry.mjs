#!/usr/bin/env node
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { chromium } from 'playwright-core';
import { captureSession } from '../../tools/scene-perf/cli/network-cache.cjs';
import bamboo from './adapters/bamboo-network.mjs';
import { summarizeEntry } from './network-metrics.mjs';
import { renderNetworkReport } from './network-report.mjs';

const usage = `pnpm perf:network [--url http://127.0.0.1:4175/cn] [--out NEW_DIRECTORY]
  --flow all|direct|link  Fresh direct and/or a link click followed by a repeat click
  --from URL              Existing page with a same-tab link to the exact target
                          (default: temporary cross-site page on loopback)
  --adapter FILE.mjs      Project assets, CSS selectors and readiness function
  --cache disk|memory     Temporary disk profile (default) or incognito
  --profile desktop|mobile   --iterations 1..10 (default 1)
  --mbps 1..1000          Emulated download Mbps (default unthrottled)
  --latency-ms 0..2000    Emulated latency (default 0)
  --timeout 5..600        Seconds per navigation/readiness wait (default 180)
Uses PERF_CHROME, matching Chrome for Testing or installed Chrome stable. Each fresh visit loads the full scene.`;

export function parseOptions(args) {
  const { values } = parseArgs({
    args,
    options: Object.fromEntries(
      [
        'url',
        'out',
        'flow',
        'from',
        'adapter',
        'cache',
        'profile',
        'iterations',
        'mbps',
        'latency-ms',
        'timeout',
      ].map((key) => [key, { type: 'string' }]),
    ),
  });
  function number(key, fallback, min, max) {
    if (values[key] === undefined) return fallback;
    const value = Number(values[key]);
    if (!/^\d+$/.test(values[key]) || value < min || value > max)
      throw new Error(`--${key} must be an integer in ${min}..${max}`);
    return value;
  }
  function http(value) {
    const url = new URL(value);
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password
    )
      throw new Error('Use HTTP(S) URLs without credentials');
    return url;
  }
  const {
    flow = 'all',
    profile = 'desktop',
    out = `outputs/performance/network-${Date.now()}`,
  } = values;
  if (
    !['all', 'direct', 'link'].includes(flow) ||
    !['desktop', 'mobile'].includes(profile)
  )
    throw new Error(usage);
  if (values.from && flow === 'direct')
    throw new Error('--from requires a link flow');
  const cache = values.cache ?? 'disk';
  if (!['disk', 'memory'].includes(cache))
    throw new Error('--cache requires disk or memory');
  return {
    target: http(values.url ?? 'http://127.0.0.1:4175/cn'),
    from: values.from ? http(values.from) : null,
    adapterPath: values.adapter,
    cache,
    out,
    flow,
    profile,
    iterations: number('iterations', 1, 1, 10),
    mbps: number('mbps', 0, 1, 1000),
    latencyMs: number('latency-ms', 0, 0, 2000),
    timeout: number('timeout', 180, 5, 600) * 1000,
  };
}

function safeUrl(url) {
  return url.origin + url.pathname;
}

async function sourcePage(target) {
  // A real anchor, not request interception (which disables the browser cache).
  const server = createServer((_req, res) => {
    res.writeHead(200, {
      'Content-Type': 'text/html',
      'Cache-Control': 'no-store',
    });
    res.end('<!doctype html><a id="go">Open scene</a>');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const host = target.hostname === '127.0.0.1' ? 'localhost' : '127.0.0.1';
  return { server, url: new URL(`http://${host}:${server.address().port}/`) };
}

// Runs in each new document. No mutation of product state or network APIs.
function observeEntry({ controlsSelector, posterSelector }) {
  const state = (window.__entryMetrics = {
    controlsMs: null,
    lcpMs: null,
    posterMs: null,
  });
  performance.setResourceTimingBufferSize(2000);
  const observer = new MutationObserver(() => {
    if (document.querySelector(controlsSelector)) {
      state.controlsMs = performance.now();
      observer.disconnect();
    }
  });
  observer.observe(document, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ['class', 'disabled', 'data-entering', 'aria-busy'],
  });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      state.lcpMs = entry.startTime;
      if (posterSelector && entry.element?.matches(posterSelector))
        state.posterMs = entry.startTime;
    }
  }).observe({ type: 'largest-contentful-paint', buffered: true });
}

function readEntry() {
  const entries = (kind) =>
    performance.getEntriesByType(kind).map((entry) => entry.toJSON());
  return {
    ...window.__entryMetrics,
    pageUrl: location.href,
    timeOrigin: performance.timeOrigin,
    referrer: document.referrer,
    navigation: entries('navigation'),
    resources: entries('resource'),
    fcpMs:
      performance.getEntriesByName('first-contentful-paint')[0]?.startTime ??
      null,
    visible: document.visibilityState === 'visible',
  };
}

export async function visit(
  context,
  options,
  adapter,
  source,
  iteration,
  scenario,
) {
  const { target, timeout, mbps, latencyMs } = options;
  const page = await context.newPage();
  page.setDefaultTimeout(timeout);
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await page.addInitScript(observeEntry, {
    controlsSelector: adapter.controlsSelector,
    posterSelector: adapter.posterSelector,
  });
  const run = { iteration, scenario, error: null, resources: [] };
  let anchor,
    capture,
    sourceOrigin,
    readyMs = null;
  let step = '来源页';
  try {
    if (source) {
      await page.goto(source.href);
      sourceOrigin = new URL(page.url()).origin;
      if (!options.from)
        await page.locator('#go').evaluate((a, url) => {
          a.href = url;
        }, target.href);
      const link = await page.evaluateHandle((url) => {
        const link = [...document.links].find(
          (a) =>
            a.href === url &&
            (!a.target || a.target === '_self') &&
            !a.hasAttribute('download'),
        );
        return link ?? null;
      }, target.href);
      anchor = link.asElement();
      if (!anchor) throw new Error('no-link');
    }
    if (mbps || latencyMs) {
      await cdp.send('Network.emulateNetworkConditions', {
        offline: false,
        latency: latencyMs,
        downloadThroughput: mbps ? mbps * 125000 : -1,
        uploadThroughput: -1,
      });
    }
    capture = captureSession(() => cdp);
    step = '页面导航';
    const response = source
      ? (
          await Promise.all([
            page.waitForNavigation({ waitUntil: 'domcontentloaded' }),
            anchor.click({ timeout: Math.min(timeout, 15000) }),
          ])
        )[0]
      : await page.goto(target.href, { waitUntil: 'domcontentloaded' });
    if (!response?.ok()) throw new Error('http-status');
    step = '三维场景';
    const ready = await page.waitForFunction(adapter.isReady, undefined, {
      polling: 100,
    });
    await ready.dispose();
    readyMs = await page.evaluate(() => performance.now());
    // Keep the existing fade-in timing even on a slow or failed upgrade.
    if (adapter.isDetailSettled) {
      step = '高清贴图';
      const settled = await page.waitForFunction(
        adapter.isDetailSettled,
        undefined,
        {
          polling: 100,
        },
      );
      await settled.dispose();
    }
  } catch (err) {
    // Playwright error messages may include request queries, DOM or credentials.
    const reason = err.message.includes('has been closed')
      ? '浏览器意外关闭，请检查 PERF_CHROME'
      : err.name === 'TimeoutError'
        ? '超时'
        : err.message === 'no-link'
          ? '没有匹配的同页链接'
          : err.message.includes('static fallback')
            ? '进入静态回退'
            : '未完成';
    run.error = step + reason;
  }
  try {
    if (capture) {
      const raw = await page.evaluate(readEntry).catch(() => null);
      if (!raw) throw new Error('missing-snapshot');
      const referrer = raw.referrer ? new URL(raw.referrer).origin : null;
      const meta = adapter.readMetadata
        ? await page.evaluate(adapter.readMetadata)
        : {};
      const snapshot = capture.attach({
        ...raw,
        readyMs,
        textures: adapter.isDetailSettled && meta.textures,
      });
      const metrics = summarizeEntry(snapshot, adapter.assets);
      Object.assign(run, metrics, {
        build: meta.build,
        quality: meta.quality,
        referrer,
        finalUrl: safeUrl(new URL(raw.pageUrl)),
        navigationType: raw.navigation[0]?.type,
      });
      if (!run.error) {
        if (
          new URL(raw.pageUrl).pathname !== target.pathname ||
          run.navigationType !== 'navigate' ||
          (referrer !== (sourceOrigin ?? null) &&
            !(options.from && !referrer)) ||
          !raw.visible ||
          new URL(raw.pageUrl).origin !== target.origin
        )
          run.error = '来源、目标页面、导航类型或可见性不符合预期';
        else if (run.modelsMissing.length || run.duplicateModels.length)
          run.error = '必需模型缺失或重复请求';
        else if (run.textureStatus && run.textureStatus !== 'original') {
          if (run.textureStatus === 'degraded')
            run.error = '高清贴图加载失败，画质降级';
          else if (run.fullMs === null || !run.detailPacks || run.detailMissing)
            run.error = '完整画质帧或高清包请求证据不完整';
        }
        if (
          !run.error &&
          (!snapshot.networkCapture.available ||
            snapshot.networkCapture.disconnected ||
            snapshot.networkCapture.truncated ||
            raw.controlsMs === null)
        )
          run.error = '网络采集或控件就绪证据不完整';
      }
    }
  } catch (error) {
    run.error ??=
      error.message === 'missing-snapshot'
        ? '浏览器或标签页关闭'
        : '无法获取页面计时';
  } finally {
    capture?.dispose();
    await page.close().catch(() => {});
  }
  return run;
}

async function runNetwork(options) {
  const { target, from, profile, out, flow, iterations, mbps, latencyMs } =
    options;
  const adapter = options.adapterPath
    ? (await import(pathToFileURL(options.adapterPath).href)).default
    : bamboo;
  if (
    !adapter?.id ||
    !adapter.controlsSelector ||
    typeof adapter.isReady !== 'function' ||
    !adapter.assets?.requiredModels?.length
  )
    throw new Error('Invalid network adapter');
  summarizeEntry({ pageUrl: target.href }, adapter.assets);
  await mkdir(dirname(out), { recursive: true });
  await mkdir(out);
  const executablePath =
    process.env.PERF_CHROME ||
    (existsSync(chromium.executablePath()) ? chromium.executablePath() : null);
  const launch = {
    ...(executablePath ? { executablePath } : { channel: 'chrome' }),
    args:
      process.platform === 'darwin'
        ? ['--enable-gpu', '--use-angle=metal']
        : ['--enable-gpu'],
  };
  let local;
  try {
    if (!from && flow !== 'direct') local = await sourcePage(target);
    const report = {
      adapter: adapter.id,
      url: safeUrl(target),
      source: from ? safeUrl(from) : 'synthetic',
      createdAt: new Date().toISOString(),
      browser: null,
      cacheProfile: options.cache === 'disk' ? 'temporary-disk' : 'incognito',
      profile,
      flow,
      mbps,
      latencyMs,
      iterations,
      runs: [],
    };
    for (let i = 1; i <= iterations; i++) {
      // Alternate which fresh context goes first to reduce edge warmup bias.
      const groups =
        flow === 'all'
          ? i % 2
            ? ['direct', 'link']
            : ['link', 'direct']
          : [flow];
      for (const group of groups) {
        // A temporary disk profile models ordinary browser caching. Incognito
        // caches can evict the large GLBs even between adjacent navigations.
        const device =
          profile === 'mobile'
            ? {
                viewport: { width: 402, height: 874 },
                isMobile: true,
                hasTouch: true,
                deviceScaleFactor: 2,
              }
            : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 };
        const browser =
          options.cache === 'memory' ? await chromium.launch(launch) : null;
        try {
          const context = browser
            ? await browser.newContext(device)
            : await chromium.launchPersistentContext('', {
                ...launch,
                ...device,
              });
          report.browser = context.browser().version();
          try {
            for (const scenario of group === 'direct'
              ? ['direct']
              : ['link', 'revisit']) {
              const run = await visit(
                context,
                options,
                adapter,
                scenario === 'direct' ? null : (from ?? local.url),
                i,
                scenario,
              );
              report.runs.push(run);
              const detail = run.textureStatus
                ? ` · 画质 ${run.textureStatus} · 完整画质 ${run.fullMs === null ? '未知' : Math.round(run.fullMs) + ' ms'} · 高清 ${run.detailTransferBytes ?? '未知'} B · 模型合计 ${run.totalModelTransferBytes ?? '未知'} B · 重试 ${run.detailRetries} 次`
                : '';
              console.log(
                `#${i} ${scenario}`,
                (run.error ??
                  `TTFB ${Math.round(run.ttfbMs)} ms · 模型 ${run.modelTransferBytes ?? '未知'} B · 控件 ${Math.round(run.controlsMs)} ms · 就绪 ${Math.round(run.readyMs)} ms`) +
                  detail,
              );
              await writeFile(
                join(out, 'network.json'),
                JSON.stringify(report, null, 2) + '\n',
              );
              await writeFile(
                join(out, 'report.html'),
                renderNetworkReport(report),
              );
              if (run.error) {
                process.exitCode = 1;
                break;
              }
            }
          } finally {
            await context.close();
          }
        } finally {
          await browser?.close();
        }
      }
    }
    console.log(out);
  } finally {
    local?.server.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv.includes('--help')) console.log(usage);
  else
    runNetwork(parseOptions(process.argv.slice(2))).catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
}
