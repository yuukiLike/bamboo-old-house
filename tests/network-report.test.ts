import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { renderNetworkReport } from '../scripts/perf/network-report.mjs';

await test('network report separates scenarios, excludes errors and keeps zero and missing values distinct', () => {
  const html = renderNetworkReport({
    iterations: 3,
    runs: [
      { scenario: 'direct', readyMs: 100, modelTransferBytes: 0 },
      { scenario: 'direct', readyMs: 101, modelTransferBytes: null },
      { scenario: 'direct', readyMs: 999, error: '导航超时' },
      { scenario: 'link', readyMs: 230, modelTransferBytes: 5000 },
      { scenario: 'revisit', readyMs: 86 },
    ],
  });
  assert.match(html, /成功 2 \/ 3/);
  assert.match(html, /<td>100.5 ms<\/td><td>230 ms<\/td><td>86 ms<\/td>/);
  assert.match(
    html,
    /<td>0 B<small>仅 1 轮<\/small><\/td><td>5 kB<\/td><td>—<\/td>/,
  );
  assert.match(html, /导航超时/);
  assert.doesNotMatch(html, /NaN|Infinity|undefined/);
  assert.doesNotMatch(html, /<th scope="row">完整画质首帧/);
});

await test('full-quality results and transfers use successful rounds only and keep failures inspectable', () => {
  const sample = {
    scenario: 'link',
    textureStatus: 'ready',
    textureLoaded: 2,
    textureTotal: 2,
    textureFailed: 0,
    detailPacks: 2,
    detailMissing: 0,
    detailRetries: 1,
    modelTransferBytes: 1000,
    detailTransferBytes: 2000,
    totalModelTransferBytes: 3000,
    fullMs: 1600,
  };
  const html = renderNetworkReport({
    iterations: 2,
    flow: 'link',
    runs: [
      sample,
      {
        ...sample,
        error: '画质降级',
        textureStatus: 'degraded',
        textureFailed: 1,
        fullMs: 9900,
      },
      {
        ...sample,
        scenario: 'revisit',
        modelTransferBytes: 0,
        detailTransferBytes: 0,
        totalModelTransferBytes: 0,
        fullMs: 520,
      },
    ],
  });
  assert.match(html, /完整画质首帧<\/th><td>1.60 s<\/td><td>520 ms<\/td>/);
  assert.match(html, /基础模型传输量<\/th><td>1 kB<\/td><td>0 B<\/td>/);
  assert.match(html, /高清包传输量<\/th><td>2 kB<\/td><td>0 B<\/td>/);
  assert.match(html, /模型合计传输量<\/th><td>3 kB<\/td><td>0 B<\/td>/);
  assert.match(html, /画质状态 degraded .*失败 1 .*重试 1 次/);
});

await test('network report escapes text, preserves wire evidence and scales each waterfall separately', () => {
  const attack = '"><script>alert(1)</script>';
  const resource = {
    path: attack,
    model: 'bamboo.glb',
    startMs: 100,
    endMs: 300,
    waitMs: 25,
    downloadMs: 150,
    cache: 'revalidated',
    wireStatus: 304,
    responseStatus: 200,
    edge: 'HIT',
    age: 0,
  };
  const html = renderNetworkReport({
    source: attack,
    url: attack,
    flow: 'link',
    iterations: 1,
    runs: [
      { scenario: 'link', readyMs: 400, resources: [resource] },
      {
        scenario: 'revisit',
        readyMs: 500,
        resources: [resource],
        error: attack,
      },
    ],
  });
  assert.doesNotMatch(html, /直接访问|<script>alert|title=""/);
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
  assert.equal(scripts.length, 1);
  const digest = createHash('sha256').update(scripts[0][1]).digest('base64');
  assert.ok(html.includes(`script-src 'sha256-${digest}'`));
  assert.doesNotMatch(html, /cloudflareinsights\.com|connect-src/);
  assert.ok(renderNetworkReport({ runs: [] }).includes(scripts[0][0]));
  assert.match(html, /<template id="dataset">[^<]+<\/template>/);
  assert.match(html, /&quot;&gt;&lt;script&gt;/);
  assert.match(html, /left:25.000%;width:50.000%/);
  assert.match(html, /left:20.000%;width:40.000%/);
  assert.match(html, /网络状态码 304 · 浏览器状态码 200/);
  assert.match(html, /CF-Cache-Status HIT · Age 0 s/);
});
