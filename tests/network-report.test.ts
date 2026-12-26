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
