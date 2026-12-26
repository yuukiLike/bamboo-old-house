import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createHistoryView } from './network-history-view.mjs';
import { performanceHistory } from './network-history.mjs';
import { releaseEstimates } from './network-estimate.mjs';
import { CACHE_LABELS } from '../../tools/scene-perf/core/resource-cache.mjs';

const scenarios = {
  direct: '直接访问',
  link: '跨页点击',
  revisit: '同会话复访',
};
const metrics = [
  ['readyMs', '场景就绪'],
  ['controlsMs', '控件可用'],
  ['ttfbMs', '文档首字节'],
  ['fcpMs', '首次内容绘制'],
  ['posterMs', '封面绘制'],
  ['lcpMs', '最大内容绘制'],
  ['firstModelMs', '模型开始请求'],
  ['lastModelMs', '模型下载完成'],
  ['modelSpanMs', '模型请求跨度'],
  ['afterModelsMs', '模型下载后至就绪'],
  ['modelTransferBytes', '模型传输量'],
];
const progressiveMetrics = [
  ...metrics.slice(0, -1),
  ['modelTransferBytes', '基础模型传输量'],
  ['fullMs', '完整画质首帧'],
  ['detailTransferBytes', '高清包传输量'],
  ['totalModelTransferBytes', '模型合计传输量'],
];
const metricsFor = (runs) =>
  runs.some((r) => r.textureStatus) ? progressiveMetrics : metrics;
const escape = (value) =>
  String(value ?? '—').replace(
    /[&<>"']/g,
    (char) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[char],
  );
const decimal = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 1 });
function ms(value) {
  if (!Number.isFinite(value)) return '—';
  return value >= 1000
    ? (value / 1000).toFixed(2) + ' s'
    : decimal.format(value) + ' ms';
}
function bytes(value) {
  if (!Number.isFinite(value)) return '—';
  if (value >= 1e6) return (value / 1e6).toFixed(2) + ' MB';
  return value >= 1000 ? decimal.format(value / 1000) + ' kB' : value + ' B';
}

function compare(report) {
  const keys =
    report.flow === 'direct'
      ? ['direct']
      : report.flow === 'link'
        ? ['link', 'revisit']
        : Object.keys(scenarios);
  const groups = keys.map((key) =>
    report.runs.filter((run) => run.scenario === key && !run.error),
  );
  const headers = groups.map(
    (group, index) =>
      `<th scope="col">${scenarios[keys[index]]}<small>成功 ${group.length} / ${escape(report.iterations)}</small></th>`,
  );
  const rows = metricsFor(report.runs).map(([field, label]) => {
    const cells = groups.map((group) => {
      const values = group
        .map((run) => run[field])
        .filter(Number.isFinite)
        .sort((a, b) => a - b);
      const n = values.length;
      if (!n) return '<td>—</td>';
      const median =
        (values[Math.floor(n / 2)] + values[Math.floor((n - 1) / 2)]) / 2;
      const format = field.endsWith('Bytes') ? bytes : ms;
      return `<td>${format(median)}${n < group.length ? `<small>仅 ${n} 轮</small>` : ''}</td>`;
    });
    return `<tr><th scope="row">${label}</th>${cells.join('')}</tr>`;
  });
  return `<table><thead><tr><th scope="col">中位数</th>${headers.join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

// The unclassified portion of a request can include queuing and connection setup.
function bar(row, scale) {
  const { startMs, endMs, waitMs, downloadMs } = row;
  if (![startMs, endMs].every(Number.isFinite) || endMs < startMs) return '';
  const duration = endMs - startMs;
  const download = Number.isFinite(downloadMs)
    ? Math.min(duration, downloadMs)
    : 0;
  const wait =
    Number.isFinite(waitMs) && Number.isFinite(downloadMs)
      ? Math.min(duration - download, waitMs)
      : 0;
  const pct = (n) => ((100 * n) / scale).toFixed(3) + '%';
  return `<i style="left:${pct(startMs)};width:${pct(duration)}"><b style="width:${pct(wait)}"></b><em style="width:${pct(download)}"></em></i>`;
}

function request(row, scale) {
  const cache = Object.hasOwn(CACHE_LABELS, row.cache)
    ? CACHE_LABELS[row.cache]
    : '未知';
  const status = row.failed ? '失败' : row.incomplete ? '未完成' : '';
  const path = escape((row.assetOrigin ?? '') + (row.path ?? ''));
  return `<details class="request"><summary class="${status ? 'warning' : ''}">
    <span title="${path}">${escape(row.model ?? row.path)}${row.totalParts > 1 ? ' ' + escape(row.part) + '/' + escape(row.totalParts) : ''}</span>
    <span class="track">${bar(row, scale)}</span>
    <span>${ms(row.durationMs)}</span><span>${bytes(row.transferBytes)}</span>
    <span>${status || cache}${row.cacheSource === 'resource-timing' ? '¹' : ''}</span><span>${escape(row.edge)}</span>
  </summary><div class="evidence"><strong>${path}</strong>
    开始 ${ms(row.startMs)} · 结束 ${ms(row.endMs)} · 等待首字节 ${ms(row.waitMs)} · 下载 ${ms(row.downloadMs)}<br>
    协议 ${escape(row.protocol)} · 网络状态码 ${escape(row.wireStatus)} · 浏览器状态码 ${escape(row.responseStatus)} · ${cache}（${escape(row.cacheSource)}）<br>
    编码响应体 ${bytes(row.encodedBytes)} · HTTP 解码后 ${bytes(row.decodedBytes)} · Content-Encoding ${escape(row.contentEncoding)}<br>
    Cache-Control ${escape(row.cacheControl)} · CF-Cache-Status ${escape(row.edge)} · Age ${Number.isFinite(row.age) ? row.age + ' s' : '—'}
  </div></details>`;
}

function visit(run) {
  const rows = [run.navigation, ...(run.resources ?? [])]
    .filter(Boolean)
    .sort((a, b) => (a.startMs ?? Infinity) - (b.startMs ?? Infinity));
  const scale = Math.max(
    1,
    ...[run.readyMs, ...rows.map((row) => row.endMs)].filter(Number.isFinite),
  );
  const counts = run.modelCache?.counts;
  const capture = run.networkCapture;
  const warnings = [
    run.error,
    !run.navigation && '缺少导航计时',
    run.modelsMissing?.length &&
      '缺失或未完成的模型 ' + run.modelsMissing.join('、'),
    run.duplicateModels?.length &&
      '重复请求的模型 ' + run.duplicateModels.join('、'),
    capture &&
      (!capture.available || capture.disconnected || capture.truncated) &&
      'CDP 证据不完整',
  ].filter(Boolean);
  const timings = metricsFor([run]).map(
    ([field, label]) =>
      `<span>${label} <b>${field.endsWith('Bytes') ? bytes(run[field]) : ms(run[field])}</b></span>`,
  );
  return `<details class="visit"><summary>第 ${escape(run.iteration)} 轮　${escape(scenarios[run.scenario])}　
    ${run.error ? '<strong class="warning">失败</strong>' : `就绪 ${ms(run.readyMs)} · 模型 ${bytes(run.modelTransferBytes)}`}
    ${!run.error && warnings.length ? '<strong class="warning">证据待核对</strong>' : ''}
  </summary>
  ${warnings.map((warning) => `<p class="warning">${escape(warning)}</p>`).join('')}
  <p>${escape(run.build)} · ${escape(run.quality)} · 重定向 ${ms(run.redirectMs)} · DNS ${ms(run.dnsMs)} · TCP ${ms(run.tcpMs)} · TLS ${ms(run.tlsMs)}</p>
  ${run.finalUrl ? `<p>到达 ${escape(run.finalUrl)}　来源域 ${escape(run.referrer)}</p>` : ''}
  <div class="timings">${timings.join('')}</div>
  ${run.textureStatus ? `<p>画质状态 ${escape(run.textureStatus)} · 已加载 ${escape(run.textureLoaded)} / ${escape(run.textureTotal)} · 失败 ${escape(run.textureFailed)} · 高清包 ${escape(run.detailPacks)} 个 · 缺少成功响应 ${escape(run.detailMissing)} 个 · 重试 ${escape(run.detailRetries)} 次</p>` : ''}
  <p>模型请求　${
    Object.entries(CACHE_LABELS)
      .filter(([key]) => counts?.[key] > 0)
      .map(([key, label]) => `${label} ${escape(counts[key])}`)
      .join(' · ') || '—'
  }</p>
  ${
    rows.length
      ? `<div class="columns"><span>资源</span><span>0 → ${ms(scale)}</span><span>耗时</span><span>传输量</span><span>缓存</span><span>边缘</span></div>
  ${rows.map((row) => request(row, scale)).join('')}`
      : '<p>未采集到请求。</p>'
  }
  </details>`;
}

const css = readFileSync(
  new URL('./network-page.css', import.meta.url),
  'utf8',
);
const viewer = readFileSync(
  new URL('./network-page.js', import.meta.url),
  'utf8',
);

function details(report, index) {
  const source =
    report.source === 'synthetic' ? '模拟来源页' : escape(report.source);
  return `<section data-report="${index}">
  <h2>${escape(report.url)} · ${report.summaryOnly ? '归档摘要' : '请求详情'}</h2>
  <p>${escape(report.createdAt)} · Chrome ${escape(report.browser)}${report.flow === 'direct' ? '' : ' · 来源 ' + source}</p>
  ${compare(report)}
  ${
    report.summaryOnly
      ? '<p>本次归档保存了逐轮指标和各模型响应完成时间，未附原始请求头。</p>'
      : `<h2>逐轮请求瀑布</h2>
    <p>展开轮次和请求查看证据。灰色为其他或未细分时间，<i class="wait"></i> 等待首字节，<i class="download"></i> 下载。¹ 表示浏览器计时推断。边缘列仅显示本次网络响应的 CF-Cache-Status。</p>
    ${report.runs.map(visit).join('') || '<p class="warning">没有采集到轮次。</p>'}`
  }
  </section>`;
}

// Bind the executable script to its hash. All captured values are inert text.
export function renderNetworkDashboard(reports, { published = false } = {}) {
  const script = reports.single
    ? viewer
    : viewer.replace('/* HISTORY_VIEW */', () => createHistoryView.toString());
  const digest = createHash('sha256').update(script).digest('base64');
  // Pages may inject the site's existing beacon with or without a version
  // suffix. Do not add it here or allow it in offline reports.
  const analytics = published
    ? ' https://static.cloudflareinsights.com/beacon.min.js https://static.cloudflareinsights.com/beacon.min.js/; connect-src https://yuuki.fans/cdn-cgi/rum https://yuuki.fans/cdn-cgi/rum/ https://cloudflareinsights.com/cdn-cgi/rum https://cloudflareinsights.com/cdn-cgi/rum/'
    : '';
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  ${published ? '<meta name="robots" content="noindex, nofollow">' : ''}
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${digest}'${analytics}; base-uri 'none'">
  <title>3D 场景加载性能</title><style>${css}</style></head>
  <body${published ? ' data-published' : ''}>
  <main id="dashboard"></main>
  <dialog id="inspector" aria-label="测量详情"><div class="modal-head">
   <b id="dialog-title">测量详情</b><form method="dialog"><button aria-label="关闭" class="icon-button">×</button></form></div>
   <div id="notes" hidden></div>
   <div id="records">${Object.values(reports).map(details).join('')}</div>
  </dialog>
  <noscript><style>dialog:not([open]){display:block;position:static;width:100%;max-height:none} .modal-head{display:none}</style></noscript>
  <template id="dataset">${escape(JSON.stringify(reports))}</template>
  ${reports.single ? '' : `<template id="history">${escape(JSON.stringify(performanceHistory()))}</template><template id="estimates">${escape(JSON.stringify(releaseEstimates))}</template>`}
  <script>${script}</script></body></html>`;
}

export function renderNetworkReport(report) {
  return renderNetworkDashboard({ single: report });
}
