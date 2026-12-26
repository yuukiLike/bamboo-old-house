// Self-contained viewer. The report generator hashes this source for the CSP.
((createHistoryView) => {
  const $ = (selector) => document.querySelector(selector);
  const reports = JSON.parse($('#dataset').content.textContent);
  const ids = Object.keys(reports);
  const portfolio = !reports.single;
  const published = document.body.hasAttribute('data-published');
  const estimates = portfolio
    ? JSON.parse($('#estimates').content.textContent)
    : null;
  const hasAfter = Boolean(reports['home-after']);
  const extra = {
    ...(reports['gallery-after']
      ? { 'gallery-after': '分片压缩版线上 · 画廊返回' }
      : {}),
    'gallery-live': '旧版线上 · 画廊返回',
    'live-testing': '旧版线上 · 无痕窗口',
    'worker-memory': '本机 Workers · 无痕窗口',
    'gallery-mobile': '本机 Workers · 画廊返回',
    'final-visit': '本机 Vite · 画廊返回',
  };
  const modes = {
    history: '优化历程',
    live: '上线对比',
    compare: '本机对比',
    more: '专项测试',
  };
  const scenarios = {
    direct: '直接打开',
    link: '跨页进入',
    revisit: '再次进入',
  };
  const state = {
    mode: portfolio ? 'history' : 'single',
    extra: Object.keys(extra)[0],
    scenario: 'link',
    round: 0,
    version: 0,
  };
  const colors = [
    '#b4ef78',
    '#a999ff',
    '#5ecfce',
    '#f5b96e',
    '#ef859d',
    '#8ebafa',
    '#abc2cd',
  ];
  const esc = (v) =>
    String(v ?? '—').replace(
      /[&<>"']/g,
      (c) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&#39;',
        })[c],
    );
  const valid = (n) => Number.isFinite(n) && n >= 0;
  const time = (n) =>
    !valid(n)
      ? '—'
      : n < 1000
        ? Math.round(n) + ' ms'
        : (n / 1000).toFixed(2) + ' s';
  const size = (n) =>
    !valid(n)
      ? '—'
      : n < 1000
        ? n + ' B'
        : n < 1e6
          ? (n / 1000).toFixed(1) + ' kB'
          : (n / 1e6).toFixed(2) + ' MB';
  const unit = (label) =>
    label.replace(/ (s|ms|B|kB|MB)$/, ' <small>$1</small>');
  const percent = (n) => n.toFixed(1) + '%';
  const path = {
    timer:
      'M9 2h6M12 6v-4M19 8l2-2M12 14l3-4 M20 14a8 8 0 1 1-16 0 8 8 0 1 1 16 0',
    data: 'M12 2l9 5v10l-9 5-9-5V7zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5',
    start: 'M13 2L4 14h7l-1 8 10-13h-8z',
    network: 'M2 12h5l3-8 4 16 3-8h5',
    export: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
    info: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M12 11v6M12 7v.4',
    globe:
      'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M2 12h20M12 2c6 6 6 14 0 20-6-6-6-14 0-20',
    desktop: 'M2 4h20v13H2zM8 21h8M12 17v4',
    mobile: 'M6 2h12v20H6zM11 18h2',
    wifi: 'M2 8q10-9 20 0M5 12q7-6 14 0M8 16q4-3 8 0M12 20h.1',
    play: 'M6 4l13 8-13 8Z',
    pause: 'M8 5v14M16 5v14',
    down: 'M5 5l13 13M7 18h11V7',
    up: 'M5 19L18 6M7 6h11v11',
    arrow: 'M5 12h14m-5-5 5 5-5 5',
    layers: 'M3 7l9-5 9 5-9 5zM3 12l9 5 9-5M3 17l9 5 9-5',
    bars: 'M3 5h8M8 10h10M4 15h5m4 5h8',
    chevron: 'M6 9l6 6 6-6',
    date: 'M4 5h16v16H4zM8 3v4M16 3v4M4 10h16',
  };
  const icon = (key, n = 16) =>
    `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="${key === 'play' ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${path[key]}"/></svg>`;
  const button = (key, value, label, active) =>
    `<button data-action="${key}" data-value="${value}" aria-pressed="${active}">${label}</button>`;
  const select = (name, title, options, current) =>
    `<label class="select"><select aria-label="${title}" data-field="${name}">${Object.entries(
      options,
    )
      .map(
        ([k, v]) =>
          `<option value="${k}" ${k === String(current) ? 'selected' : ''}>${v}</option>`,
      )
      .join('')}</select>${icon('chevron', 14)}</label>`;

  const versions = portfolio
    ? JSON.parse($('#history').content.textContent)
    : null;
  const query = new URLSearchParams(location.search);
  const historyView = portfolio
    ? createHistoryView(
        versions,
        {
          esc,
          icon,
          button,
          select,
          time,
          size,
          unit,
          percent,
          scenarios,
        },
        ['desktop', 'mobile'].includes(query.get('profile'))
          ? query.get('profile')
          : published
            ? matchMedia('(max-width: 768px)').matches
              ? 'mobile'
              : 'desktop'
            : '',
      )
    : null;
  if (historyView) {
    const indexOfVersion = (name) =>
      versions.findIndex((v) => v.id === query.get(name));
    historyView.update(
      'history-pair',
      indexOfVersion('from') + '-' + indexOfVersion('to'),
    );
  }
  function updateHistory(field, value) {
    historyView.update(field, value);
    if (field !== 'history-pair' || !published) return;
    const { baseline, current } = historyView.model();
    const url = new URL(location.href);
    url.searchParams.set('from', versions[baseline.i].id);
    url.searchParams.set('to', versions[current.i].id);
    window.history.replaceState(null, '', url);
  }
  // Compute independent medians for the headline figures. For time-series
  // views choose an actual run, never a synthetic series of median endpoints.
  function series(id, scenario, label, round = state.round) {
    const report = reports[id];
    const all = report.runs.filter(
      (r) => r.scenario === scenario && (!round || round === r.iteration),
    );
    const good = all.filter((r) => !r.error);
    function median(key) {
      const v = good
        .map((r) => r[key])
        .filter(valid)
        .sort((a, b) => a - b);
      const mid = Math.floor(v.length / 2);
      return v.length ? (v[mid] + v[Math.floor((v.length - 1) / 2)]) / 2 : null;
    }
    const mid = median('controlsMs');
    const closest =
      good
        .filter((r) => valid(r.controlsMs))
        .sort(
          (a, b) => Math.abs(a.controlsMs - mid) - Math.abs(b.controlsMs - mid),
        )[0] ?? good[0];
    const resources =
      closest?.resources?.filter(
        (r) => r.model && !closest.lod?.some((l) => l.path === r.path),
      ) ?? [];
    return {
      id,
      report,
      label,
      all,
      median,
      run: closest,
      resources,
      good: good.length,
      total: round ? 1 : report.iterations,
    };
  }

  function getView() {
    const pair = state.mode === 'compare';
    const id = pair
      ? 'after-20'
      : state.mode === 'more'
        ? state.extra
        : state.mode === 'live'
          ? 'home-disk'
          : 'single';
    const report = reports[id];
    const keys =
      report.flow === 'direct'
        ? ['direct']
        : report.flow === 'link'
          ? ['link', 'revisit']
          : ['direct', 'link', 'revisit'];
    if (!keys.includes(state.scenario)) state.scenario = keys[0];
    const labels = keys.map((k) => [
      k,
      pair && k === 'link' ? '首次进入' : scenarios[k],
    ]);
    if (state.mode === 'live') {
      const sets = [series('home-disk', state.scenario, '旧版实测')];
      if (hasAfter)
        sets.unshift(series('home-after', state.scenario, '新版实测'));
      return { pair, report, labels, sets };
    }
    const current = series(
      id,
      state.scenario,
      pair ? '优化后' : scenarios[state.scenario],
    );
    const sets = [current];
    if (pair) sets.push(series('before-20', state.scenario, '优化前'));
    else if (keys.length > 1) {
      const other =
        state.scenario === 'revisit'
          ? 'link'
          : state.scenario === 'direct'
            ? 'link'
            : keys.includes('direct')
              ? 'direct'
              : 'revisit';
      sets.push(series(id, other, scenarios[other]));
    }
    return { pair, report, labels, sets };
  }

  const kpis = [
    ['controlsMs', '控件可用', 'timer', time],
    ['modelTransferBytes', '模型传输量', 'data', size],
    ['firstModelMs', '首个模型请求', 'start', time],
    ['modelSpanMs', '模型请求跨度', 'network', time],
  ];
  function textureSummary({ all, median }) {
    const statuses = [
      ['ready', '高清就绪'],
      ['original', '原始模型'],
      ['degraded', '画质降级'],
      ['loading', '加载未完成'],
      ['unknown', '状态未知'],
    ]
      .map(([status, label]) => {
        const n = all.filter((r) => r.textureStatus === status).length;
        if (!n) return '';
        const warning = status !== 'ready' && status !== 'original';
        return `<span class="${warning ? 'warning' : ''}">${label}${all.length > 1 ? ' ' + n + ' 轮' : ''}</span>`;
      })
      .join('');
    if (!statuses) return '';
    return `<section class="panel texture-summary" aria-live="polite">
      <div><h3>${scenarios[state.scenario]} · 画质状态</h3>${statuses}</div>
      <div><h3>完整画质首帧</h3><b>${time(median('fullMs'))}</b></div>
      <div><h3>高清包传输量</h3><b>${size(median('detailTransferBytes'))}</b></div>
      <div><h3>模型合计传输量</h3><b>${size(median('totalModelTransferBytes'))}</b></div>
      <p class="caption">完整画质计至原图替换后首次提交绘制。模型合计含基础模型、高清包及重试。下方图表展示基础模型。</p>
    </section>`;
  }
  function metric([key, label, symbol, format], sets) {
    if (
      !portfolio &&
      key === 'modelTransferBytes' &&
      sets[0].all.some((r) => r.textureStatus)
    )
      label = '基础模型传输量';
    const [a, b] = sets.map((s) => s.median(key));
    const delta = valid(a) && b > 0 ? ((a - b) / b) * 100 : null;
    const compact = delta > 100 || b === 0;
    const trend =
      !valid(a) || !valid(b) || a === b || (!compact && Math.abs(delta) < 0.05)
        ? ''
        : `<span class="delta ${a > b ? 'rise' : ''}">${icon(a > b ? 'up' : 'down', 13)}${compact ? format(a - b) : percent(Math.abs(delta))}</span>`;
    return `<section class="metric"><h3>${icon(symbol, 17)}${label}</h3>
      <div class="big">${unit(format(a))}${trend}</div>
      <div class="previous">${sets[1] ? `${sets[1].label} <b>${format(b)}</b>` : '本轮测量'}${key === 'controlsMs' && valid(b) && valid(a) && b !== a ? `<span>·　${b > a ? '提前' : '延后'} ${time(Math.abs(b - a))}</span>` : ''}</div></section>`;
  }

  function releaseComparison(rounds) {
    const scenario = state.scenario;
    // Keep all three cards at the same aggregation. The round selector is
    // scoped to the trace section below and never changes the forecast.
    const baseline = series('home-disk', scenario, '', 0);
    const after = hasAfter ? series('home-after', scenario, '', 0) : null;
    const forecast = estimates[scenario];
    const beforeMs = baseline.median('controlsMs');
    const expectedMs = forecast.controlsMs;
    const afterMs = after?.median('controlsMs');
    const max = Math.max(beforeMs, expectedMs, afterMs ?? 0);
    const short = (n) => (n / 1000).toFixed(1) + ' s';
    const stamp = (set) => esc(set.report.createdAt.slice(0, 10));
    const relative = (n, projected) => {
      const diff = beforeMs - n;
      return `<span class="change ${diff < 0 ? 'slower' : ''}">${icon(diff < 0 ? 'up' : 'down', 14)}${projected ? short(Math.abs(diff)) : time(Math.abs(diff))}</span>`;
    };
    function card(kind, title, stamp, value, bytes) {
      const projected = kind === 'expected';
      const pending = !valid(value);
      const reading = pending
        ? '待上线复测'
        : projected
          ? '约 ' + unit(short(value))
          : unit(time(value));
      const status =
        kind === 'baseline' ? 'globe' : projected ? 'network' : 'timer';
      return `<article class="metric release-card ${kind} ${pending ? 'pending' : ''}">
        <div class="card-head"><h3>${icon(status, 17)}${title}</h3><small>${stamp}</small></div>
        <div class="reading">${reading}${kind === 'baseline' || pending ? '' : relative(value, projected)}</div>
        <div class="comparison-track" aria-hidden="true">${pending ? '' : `<div style="width:${(100 * value) / max}%"></div>`}</div>
        <div class="card-foot">${pending ? '发布后在 yuuki.fans 复测' : `<span>${projected ? '预计' : ''}模型传输量</span><b>${size(bytes)}</b>`}</div>
      </article>`;
    }
    const { input } = forecast;
    const saved = input.baselineControlsMs - expectedMs;
    const warm = scenario === 'revisit';
    const method = warm
      ? `假设新版 17 个分片都能复用本地缓存。本机复访的可操作时间从 ${time(input.beforeMs)} 降到 ${time(input.afterMs)}，将这 ${time(input.beforeMs - input.afterMs)} 的差值从旧版线上复访时间扣除。若缓存被清理或失效，模型需要重新下载。`
      : `本机 20 Mbps、80 ms 限速测试中，跨页首访模型加载从 ${time(input.beforeMs)} 缩短到 ${time(input.afterMs)}。假设线上模型加载也缩短 ${percent(100 * (1 - input.afterMs / input.beforeMs))}，旧版线上 ${time(input.baselineModelSpanMs)} 的模型加载可节省约 ${short(saved)}。其余阶段按旧版耗时计算。${scenario === 'direct' ? '本机没有单独测直达，沿用跨页首访比例。' : ''}`;
    const error = hasAfter ? afterMs - expectedMs : null;
    const comparison =
      error !== null
        ? Math.abs(error) < 50
          ? '实测与预估相差不足 0.05 s'
          : `实测比预估${error > 0 ? '慢' : '快'} ${short(Math.abs(error))}`
        : `预计比旧版提前 ${short(saved)}，缩短约 ${percent((100 * saved) / input.baselineControlsMs)}`;
    return `<section class="release" aria-live="polite">
      <div class="release-heading"><h2>从${scenarios[scenario]}到控件可用</h2><span>${comparison}</span></div>
      <div class="release-cards">
      ${card('baseline', '旧版线上实测', stamp(baseline), beforeMs, baseline.median('modelTransferBytes'))}
      ${card('expected', '分片版上线预估', '发布前推算', expectedMs, forecast.modelTransferBytes)}
      ${card('observed', '分片版上线后实测', after ? stamp(after) : '尚无数据', afterMs, after?.median('modelTransferBytes'))}
      </div>
      <details class="method"><summary>${icon('info', 15)}${warm ? '按复访缓存全部命中估算' : '仅按模型加载阶段的改善估算'} <span>估算依据 ${icon('chevron', 14)}</span></summary>
        <p>${method}</p><p>估算以旧版线上三轮中位数和本机新旧版对照为依据。模型传输量采用本机新版的测量值。实际表现受网络、设备和缓存状态影响。</p>
      </details>
    </section>
    <div class="trace-head"><h2>${hasAfter ? '新旧版线上实测详情' : '旧版线上实测详情'}</h2>
      ${select('round', '实测详情轮次', { ...rounds, 0: '中位数对应轮次' }, state.round)}</div>`;
  }

  function masthead(source) {
    return `<header><div class="wrap head">
      <div class="brand"><svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true"><g fill="currentColor"><path d="M2 27 8 9h5L7 27zm8 0L18 3h5l-8 24zm8 0 5-15h5l-5 15z"/><path d="M4 6Q13 0 15 4 12 9 4 6Z"/></g></svg>${source}</div>
      ${
        portfolio
          ? `<nav>${Object.entries(modes)
              .map(([k, v]) => button('mode', k, v, k === state.mode))
              .join('')}</nav>`
          : ''
      }
      <div class="actions">${published ? `<a class="live-panel-link" href="/cn?perf=1&amp;perfUI=1" title="打开 3D 场景，查看当前设备的实时性能">实时面板${icon('up', 15)}</a>` : ''}<button data-action="notes" aria-label="测量说明" title="测量说明" class="icon-button">${icon('info', 18)}</button><button data-action="export" class="outline" aria-label="导出数据">${icon('export')}<span>导出数据</span></button></div></div></header>`;
  }

  function heading({ report, pair, labels, sets }) {
    const live = state.mode === 'live';
    const rounds = {
      0:
        report.iterations > 1
          ? `${esc(report.iterations)} 轮中位数`
          : '单轮实测',
    };
    if (report.iterations > 1)
      for (let i = 1; i <= report.iterations; i++)
        rounds[i] = '第 ' + i + ' 轮';
    const origin = pair
      ? '本机限速对照'
      : state.mode === 'live'
        ? '线上 · yuuki.fans'
        : esc(report.url);
    const source =
      portfolio || report.adapter === 'bamboo' ? '四时竹声' : '3D 场景';
    const network =
      [
        report.mbps ? `${esc(report.mbps)} Mbps` : '',
        report.latencyMs ? `${esc(report.latencyMs)} ms` : '',
      ]
        .filter(Boolean)
        .join(' / ') || '未节流';
    const date = esc(report.createdAt?.slice(0, 10));
    const warnings = sets
      .filter((s) => s.good < s.total)
      .map((s) => `${s.label} 成功 ${s.good} / ${s.total}`);
    return (
      masthead(source) +
      `
      <div class="wrap content">
        <div class="intro"><div><h1>${live ? '分片压缩 · 上线对比' : pair ? '分片压缩 · 本机对比' : '3D 场景加载性能'}</h1><div class="meta">
          <span>${icon(pair ? 'network' : 'globe', 15)}${origin}</span>
          ${published && live ? `<span>${icon('date', 15)}${esc(reports['home-after'].createdAt.slice(0, 10))} 分片压缩版测试快照</span>` : ''}
          <span>${icon(report.profile === 'mobile' ? 'mobile' : 'desktop', 15)}${report.profile === 'mobile' ? '手机模拟' : '桌面端'}</span>
          <span>${icon('wifi', 15)}${network}</span><span>${live ? icon('bars', 15) + '3 轮中位数' : icon('date', 15) + date}</span>
        </div></div>
        <div class="filters">
          ${state.mode === 'more' ? select('extra', '测试环境', extra, state.extra) : ''}
          ${labels.length > 1 ? `<div class="switch">${labels.map(([key, name]) => button('scenario', key, name, key === state.scenario)).join('')}</div>` : ''}
          ${!live && report.iterations > 1 ? select('round', '选择轮次', rounds, state.round) : ''}
        </div></div>
        ${warnings.length ? `<button data-action="records" class="warning">${esc(warnings.join(' · '))}，查看缺失和失败记录 ${icon('arrow')}</button>` : ''}
        ${live ? releaseComparison(rounds) : `<div class="metrics" aria-live="polite">${kpis.map((metricData) => metric(metricData, sets)).join('')}</div>`}`
    );
  }
  const phases = ['模型请求前', '模型加载', '解析与场景准备', '画面淡入'];
  function phaseSummary(sets, index) {
    const values = sets.map((s) => {
      const r = s.run;
      const ends = [
        0,
        r?.firstModelMs,
        r?.lastModelMs,
        r?.controlsMs,
        r?.readyMs,
      ];
      const a = ends[index],
        b = ends[index + 1];
      return valid(a) && valid(b) && b >= a ? b - a : null;
    });
    const delta =
      values.length === 2 && values.every(valid) ? values[1] - values[0] : null;
    const diff = delta
      ? `<b>${delta > 0 ? '缩短' : '增加'} ${time(Math.abs(delta))}</b>`
      : '';
    return `<strong>${phases[index]}</strong> ${sets.map((s, i) => s.label + ' ' + time(values[i])).join('　')} ${diff}`;
  }
  function timeline(sets) {
    const max = Math.max(1, ...sets.map((s) => s.run?.readyMs ?? 0));
    const rows = sets
      .map(({ label, run }) => {
        const cuts = [
          0,
          run?.firstModelMs,
          run?.lastModelMs,
          run?.controlsMs,
          run?.readyMs,
        ];
        if (!cuts.every((v, i) => valid(v) && (!i || v >= cuts[i - 1])))
          return '';
        const bands = phases
          .map((phase, i) => {
            const duration = cuts[i + 1] - cuts[i];
            const width = (100 * duration) / max;
            const tip = `${phase} · ${time(duration)}`;
            return `<span data-phase="${i}" class="band c${i}" title="${tip}" aria-label="${tip}" style="width:${width}%">${width > 13 ? time(duration) : ''}</span>`;
          })
          .join('');
        return `<div class="timeline-row"><span>${label}</span><div class="timeline-track">${bands}</div><b>${time(run.readyMs)}</b></div>`;
      })
      .join('');
    const note = sets
      .filter((s) => s.run)
      .map((s) => s.label + '第 ' + esc(s.run.iteration) + ' 轮')
      .join(' / ');
    return `<section class="panel timeline"><div class="panel-title"><h2>加载阶段</h2><button class="link" data-action="records">${icon('bars', 18)}${sets.every((s) => s.report.summaryOnly) ? '查看测量详情' : '查看请求瀑布'}${icon('arrow', 15)}</button></div>
      <div class="legend">${phases.map((p, i) => `<button data-phase="${i}" aria-pressed="${i === 1}"><i class="c${i}"></i>${p}</button>`).join('')}</div>
      ${rows || '<p>缺少完整的阶段时间</p>'}
      ${rows ? `<div id="phase-summary" aria-live="polite">${phaseSummary(sets, 1)}</div>` : ''}
      <p class="caption">${note}${note ? '。' : ''}${!state.round && sets[0].total > 1 ? '图表取控件可用时间最接近中位数的实测轮次。' : ''}右侧总耗时包含画面淡入。</p></section>`;
  }
  // Count whole responses at their measured end times. The API doesn't
  // report intermediate progress through the body of an individual file.
  function responses({ resources, run }) {
    if (
      !resources.length ||
      run?.modelsMissing?.length ||
      run?.duplicateModels?.length ||
      resources.some(
        (r) =>
          r.incomplete || r.failed || !valid(r.endMs) || !valid(r.encodedBytes),
      )
    )
      return [];
    const total = resources.reduce((n, r) => n + r.encodedBytes, 0);
    if (!total) return [];
    let received = 0;
    return [...resources]
      .sort((a, b) => a.endMs - b.endMs)
      .map((r) => ({
        t: r.endMs,
        y: (100 * (received += r.encodedBytes)) / total,
      }));
  }
  let animation = 0;
  let progress = 0;
  let scrub;
  function playbackLabel(playing) {
    const button = $('#playback');
    if (button)
      button.innerHTML = playing
        ? icon('pause', 14) + '暂停'
        : icon('play', 14) + '回放';
  }
  function stop() {
    cancelAnimationFrame(animation);
    animation = 0;
    playbackLabel(false);
  }
  function play() {
    if (animation) {
      stop();
      return;
    }
    if (progress >= 1) progress = 0;
    const start = performance.now() - progress * 6000;
    function frame(now) {
      progress = Math.min(1, Math.max(0, (now - start) / 6000));
      scrub(progress);
      if (progress < 1) animation = requestAnimationFrame(frame);
      else stop();
    }
    playbackLabel(true);
    animation = requestAnimationFrame(frame);
  }
  function plot(sets) {
    const chart = $('#plot');
    const series = sets.map((s) => responses(s));
    const max = Math.max(0, ...series.map((points) => points.at(-1)?.t ?? 0));
    if (!max) {
      chart.innerHTML = '<div class="empty">缺少完整的模型响应记录</div>';
      $('#playback').disabled = true;
      return;
    }
    const w = chart.clientWidth,
      h = chart.clientHeight;
    const x0 = 44,
      x1 = w - 16,
      y0 = h - 29,
      y1 = 33;
    const ticks = w > 550 ? 6 : 4;
    const step = 10 ** Math.floor(Math.log10(max / ticks)) / 2;
    const interval = Math.ceil(max / ticks / step) * step;
    const limit = interval * ticks;
    const x = (t) => x0 + ((x1 - x0) * t) / limit;
    const y = (v) => y0 - ((y0 - y1) * v) / 100;
    const grids =
      [0, 25, 50, 75, 100]
        .map(
          (v) =>
            `<path d="M${x0} ${y(v)}H${x1}"/><text x="${x0 - 11}" y="${y(v) + 4}" text-anchor="end">${v}%</text>`,
        )
        .join('') +
      Array.from({ length: ticks + 1 }, (_, i) => {
        const t = i * interval;
        const label = limit >= 1000 ? t / 1000 + 's' : Math.round(t) + 'ms';
        return `<path d="M${x(t)} ${y1}V${y0}"/><text x="${x(t)}" y="${y0 + 22}" text-anchor="middle">${label}</text>`;
      }).join('');
    const close =
      series.length === 2 &&
      series.every((a) => a.length) &&
      Math.abs(x(series[0].at(-1).t) - x(series[1].at(-1).t)) < 78;
    const lines = series
      .map((points, i) => {
        if (!points.length) return '';
        const color = plotColor(i),
          last = points.at(-1);
        const d =
          `M${x0} ${y0}` + points.map((p) => `H${x(p.t)}V${y(p.y)}`).join('');
        const tagX = Math.min(w - 30, Math.max(x0 + 27, x(last.t)));
        return `<linearGradient id="fill${i}" x2="0" y2="1"><stop stop-color="${color}" stop-opacity=".23"/><stop offset="1" stop-color="${color}" stop-opacity=".015"/></linearGradient>
        <path fill="url(#fill${i})" d="${d}V${y0}Z"/>
        <path d="${d}" fill="none" stroke="${color}" stroke-width="2.3" stroke-linejoin="round"/>
        ${points.map(({ t, y: v }) => `<circle cx="${x(t)}" cy="${y(v)}" r="2.7" fill="${color}" stroke="#16181c"/>`).join('')}
        <circle cx="${x(last.t)}" cy="${y1}" r="5" fill="${color}" stroke="#181b1d" stroke-width="2"/>
        <text x="${tagX}" y="${close ? 13 + i * 14 : 19}" text-anchor="middle" fill="${color}" font-size="12" font-weight="600">${time(last.t)}</text>`;
      })
      .reverse()
      .join('');
    chart.innerHTML = `<svg width="100%" height="100%" aria-hidden="true"><g class="grid">${grids}</g><clipPath id="time-clip"><rect width="100%" height="100%"/></clipPath><g clip-path="url(#time-clip)">${lines}</g>
      <g id="guide" visibility="hidden"><path d="M0 ${y1}V${y0}" stroke="#d7dadf" stroke-dasharray="3 4"/>
      ${series.map((points, i) => (points.length ? `<circle id="dot${i}" r="4" fill="${plotColor(i)}" stroke="#101114" stroke-width="2"/>` : '')).join('')}</g></svg><div class="tip" hidden></div>`;
    const guide = $('#guide'),
      tip = $('#plot .tip');
    scrub = (fraction) => {
      progress = fraction;
      const t = fraction * limit;
      $('#time-clip rect').setAttribute(
        'width',
        animation && fraction < 1 ? x(t) + 1 : '100%',
      );
      const values = series.map((a, i) => {
        const pct = a.length ? (a.findLast((p) => p.t <= t)?.y ?? 0) : null;
        if (pct !== null) $('#dot' + i).setAttribute('cy', y(pct));
        return sets[i].label + '　' + (pct === null ? '—' : percent(pct));
      });
      guide.setAttribute('visibility', 'visible');
      guide.setAttribute('transform', `translate(${x(t)},0)`);
      tip.hidden = false;
      tip.innerHTML =
        `<b>${time(t)}</b>` +
        values
          .map((v, i) => `<span style="color:${plotColor(i)}">${v}</span>`)
          .join('');
      tip.style.left =
        Math.max(0, x(t) + (x(t) > w / 2 ? -tip.offsetWidth - 12 : 12)) + 'px';
      chart.setAttribute('aria-valuenow', Math.round(100 * fraction));
      chart.setAttribute('aria-valuetext', time(t) + ' ' + values.join(' '));
    };
    chart.onpointermove = (e) => {
      if (!animation)
        scrub(
          Math.max(
            0,
            Math.min(
              1,
              (e.clientX - chart.getBoundingClientRect().left - x0) / (x1 - x0),
            ),
          ),
        );
    };
    chart.onpointerdown = (e) => {
      stop();
      chart.onpointermove(e);
    };
    chart.onpointerleave = chart.onblur = () => {
      if (!animation) {
        tip.hidden = true;
        guide.setAttribute('visibility', 'hidden');
        progress = 0;
        $('#time-clip rect').setAttribute('width', '100%');
        chart.setAttribute('aria-valuenow', 0);
        chart.removeAttribute('aria-valuetext');
      }
    };
    chart.onkeydown = (e) => {
      if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) {
        e.preventDefault();
        stop();
        scrub(
          e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? 1
              : Math.max(
                  0,
                  Math.min(
                    1,
                    progress + (e.key === 'ArrowLeft' ? -0.02 : 0.02),
                  ),
                ),
        );
      }
    };
    if (progress) scrub(progress);
  }

  const names = {
    'architecture.glb': '老屋建筑',
    'house-landscape.glb': '库湾地形',
    'bamboo.glb': '竹林',
    'understory.glb': '林下植被',
    'porch-bamboo.glb': '廊前竹林',
    'dry-fuel.glb': '枯枝',
    'background-foliage.glb': '远景植被',
  };
  const cacheLabels = {
    local: '本地复用',
    revalidated: '协商复用',
    network: '网络传输',
    'service-worker': 'Service Worker',
    unknown: '未知',
  };
  const plotColor = (i) =>
    state.mode === 'live' && !hasAfter ? colors[1] : colors[i];
  const dot = (i) => `<i style="background:${colors[i]}"></i>`;
  function ring(sets) {
    const { run, resources } = sets[state.version];
    const cache = state.scenario === 'revisit' || run?.scenario === 'revisit';
    const totals = new Map();
    for (const r of resources)
      totals.set(r.model, (totals.get(r.model) ?? 0) + r.encodedBytes);
    const groups = cache
      ? Object.entries(run?.modelCache?.counts ?? {})
          .filter(([, count]) => count > 0)
          .map(([k, v]) => [cacheLabels[k] ?? k, v])
      : [...totals]
          .sort((a, b) => b[1] - a[1])
          .map(([k, v]) => [
            (portfolio || sets[state.version].report.adapter === 'bamboo') &&
            Object.hasOwn(names, k)
              ? names[k]
              : k,
            v,
          ]);
    if (!cache && groups.length > 3) {
      const others = groups.splice(2);
      groups.push([
        '其他 ' + others.length + ' 组',
        others.reduce((n, g) => n + g[1], 0),
      ]);
    }
    const total = groups.reduce((n, g) => n + g[1], 0);
    const switcher =
      sets.length > 1
        ? `<div class="switch mini">${sets.map((s, i) => button('version', i, s.label, i === state.version)).join('')}</div>`
        : '';
    const title = `<div class="panel-title"><h2>${cache ? '模型请求来源' : '模型体积构成'}</h2>${switcher}</div>`;
    if (!total || (!cache && !responses({ resources, run }).length))
      return title + '<div class="empty">缺少完整的模型记录</div>';
    const format = cache ? (v) => v + ' 次' : size;
    let offset = 0;
    const arcs = groups
      .map(([, n], i) => {
        const length = (100 * n) / total;
        const gap = groups.length === 1 ? 0 : Math.min(0.75, length / 4);
        const arc = `<circle data-slice="${i}" cx="100" cy="100" r="86" pathLength="100" stroke="${colors[i]}" stroke-dasharray="${length - gap} ${100 - length + gap}" stroke-dashoffset="${-offset}" />`;
        offset += length;
        return arc;
      })
      .join('');
    return (
      title +
      `<div class="composition">
      <div class="ring"><svg viewBox="0 0 200 200" fill="none" stroke-width="22" aria-hidden="true">${arcs}</svg>
        <div class="center"><b>${unit(format(total))}</b><span>${cache ? '模型请求' : totals.size + ' 组模型'}</span></div></div>
      <div class="breakdown">${groups.map(([name, n], i) => `<button data-slice="${i}" aria-pressed="false">${dot(i)}<span title="${esc(name)}">${esc(name)}</span><b>${format(n)}</b><em>${percent((100 * n) / total)}</em></button>`).join('')}</div>
    </div>`
    );
  }

  function explain(view) {
    if (state.mode === 'live') {
      const entries = Object.entries(scenarios).map(([key, label]) =>
        series('home-disk', key, label),
      );
      const longest = Math.max(...entries.map((s) => s.median('controlsMs')));
      const bars = entries
        .map(({ label, median }, i) => {
          const n = median('controlsMs');
          return `<div class="timeline-row"><span>${label}</span><div class="timeline-track"><div style="width:${(100 * n) / longest}%;background:${colors[i]}"></div></div><b>${time(n)}</b></div>`;
        })
        .join('');
      return `<section class="panel paths"><h2>旧版实测 · 不同入口到控件可用</h2>${bars}
        <p class="caption">${state.round ? '第 ' + state.round + ' 轮' : '3 轮中位数'}。线上已使用 Cloudflare。两种首访路径都要接收 ${size(entries[1].median('modelTransferBytes'))} 模型，复访只需重新验证已缓存的文件。</p></section>`;
    }
    if (!view.pair) return '';
    const a = series('after-20', 'link', ''),
      b = series('before-20', 'link', '');
    const reuse = series('after-20', 'revisit', '');
    const change = (symbol, title, stat, note) =>
      `<div><h3>${icon(symbol, 17)}${title}</h3><strong>${stat}</strong><p>${note}</p></div>`;
    return `<section class="explain"><h2>这次优化做了什么</h2><div>
      ${change('start', '更早发起请求', time(b.median('firstModelMs')) + icon('arrow', 18) + time(a.median('firstModelMs')), '入口提前加载场景模块，优先显示封面。浏览器支持解压且未开启省流量时，低优先级预取建筑首片。')}
      ${change('layers', '无损压缩模型', size(b.median('modelTransferBytes')) + icon('arrow', 18) + size(a.median('modelTransferBytes')), '把 7 组模型分为 17 片，逐片用 gzip 压缩。构建时解压并逐字节核对，保留原有模型与贴图。')}
      ${change('data', '复访复用本地缓存', '复访传输 ' + size(reuse.median('modelTransferBytes')), '按文件内容生成版本地址，分片可缓存一年。模型更新后地址随之改变，页面入口仍可及时更新。')}
    </div></section>`;
  }
  function render() {
    stop();
    progress = 0;
    if (state.mode === 'history') {
      $('#dashboard').innerHTML = masthead('四时竹声') + historyView.render();
      return;
    }
    const view = getView();
    const { sets, pair } = view;
    const note = pair
      ? '本机限速对照 · 仅反映本机环境'
      : state.mode === 'live'
        ? hasAfter
          ? 'yuuki.fans · 新旧版线上实测与发布前预估'
          : 'yuuki.fans · 仅旧版有线上实测'
        : null;
    $('#dashboard').innerHTML =
      heading(view) +
      (portfolio ? '' : textureSummary(sets[0])) +
      `
      <div class="charts">
        <section class="panel curve">
          <div class="panel-title"><h2>模型接收进度</h2><button class="outline" id="playback" data-action="play">${icon('play', 14)}回放</button></div>
          <div class="legend">${sets.map((s, i) => `<span><i style="background:${plotColor(i)}"></i>${s.label}${state.mode === 'live' ? ' · 首个请求 ' + time(s.run?.firstModelMs) : ''}</span>`).join('')}</div>
          <div id="plot" role="slider" aria-label="查看指定时刻的模型完成比例" tabindex="0" aria-valuenow="0"></div>
          <p class="caption">按已完成响应的模型体积累计，包含缓存读取。${sets
            .filter((s) => !responses(s).length)
            .map((s) => s.label + '数据不完整。')
            .join('')}</p>
        </section>
        <section id="composition" class="panel">${ring(sets)}</section>
      </div>${timeline(sets)}${explain(view)}
      <footer><span>${note ?? '3D 场景性能测量'}</span><button class="link" data-action="notes">${icon('info', 15)}测量说明</button></footer>
    </div>`;
    plot(sets);
  }

  function openDialog(notes) {
    if (state.mode === 'history') {
      $('#dialog-title').textContent = '测量说明';
      $('#notes').hidden = false;
      $('#records').hidden = true;
      $('#notes').innerHTML = historyView.notes;
      $('#inspector').showModal();
      $('#inspector').scrollTop = 0;
      return;
    }
    const { sets, pair, report } = getView();
    $('#dialog-title').textContent = notes ? '测量说明' : '测量详情';
    $('#notes').hidden = !notes;
    $('#records').hidden = notes;
    if (notes) {
      $('#notes').innerHTML =
        `<h2>测试条件</h2><p>${pair ? '两版均在本机生产预览中限速，用相同的浏览器和默认画质测试。上线前后的表现请看「上线对比」。' : esc(report.url) + ' · ' + esc(report.createdAt)} 每次从目标页导航开始计时，未包含来源应用打开浏览器的时间。</p>
      <p>${report.flow === 'direct' ? '' : report.source === 'synthetic' ? '跨页进入使用另一站点的模拟来源页，点击真实链接。' : report.source ? '来源页为 ' + esc(report.source) + '。' : ''}${report.flow === 'direct' ? '' : '再次进入与上一次跨页点击共用浏览器配置。'}${report.profile === 'mobile' ? '手机模拟仅调整视口、触摸和像素比。' : ''}</p>
      ${state.mode === 'live' ? `<h2>上线对比</h2><p>本页对比的是模型分片压缩前后两次发布，不包含后续渐进贴图测试。旧版线上实测来自分片发布前的正式站。新版预估采用旧版实测和本机新旧两版的对照数据，始终使用三轮中位数。${hasAfter ? '新版上线后实测为核对过模型版本的正式站采集。' : '尚未收录新版上线后的正式站数据。'} 下方的轮次选择和曲线只展示实测记录。</p>` : ''}
      <h2>如何读图</h2>
      <p>各指标独立计算成功样本的中位数。曲线、构成和阶段图使用控件可用时间最接近中位数的真实轮次。切换轮次可以查看单次波动。箭头表示相对下方参照值的变化，增幅超过 100% 或参照值为零时显示增加的秒数或流量。</p>
      <p>模型响应全部结束后，浏览器还需要处理场景。控件可用记录操作界面出现的时刻，场景就绪还包括画面淡入。</p>
      <p>每个台阶表示一项必需资源响应结束，台阶高度按编码后的响应体大小计算。回放时长为 6 秒。模型传输量采用浏览器的传输估算，含响应头。缓存命中时，模型仍有体积，实际网络传输可能为零。</p>
      <h2>数据来源</h2>${sets.map((s) => `<p>${s.label}　${esc(s.report.url)}<br>${esc(s.report.createdAt)} · Chrome ${esc(s.report.browser)}${s.report.summaryOnly ? ' · 归档摘要' : ''}</p>`).join('')}`;
    } else {
      for (const element of document.querySelectorAll('[data-report]')) {
        const id = ids[Number(element.dataset.report)];
        const selected = sets.find((s) => s.id === id);
        element.hidden = !selected;
        if (selected)
          element.querySelector('h2').textContent =
            (pair || state.mode === 'live' ? selected.label + ' · ' : '') +
            selected.report.url +
            (selected.report.summaryOnly ? ' · 归档摘要' : '');
      }
    }
    $('#inspector').showModal();
    $('#inspector').scrollTop = 0;
  }

  function download() {
    const selected =
      state.mode === 'history'
        ? { versions }
        : Object.fromEntries(getView().sets.map((s) => [s.id, s.report]));
    if (state.mode === 'live') {
      selected.estimates = estimates;
      selected['home-after'] ??= null;
    }
    const blob = new Blob(
      [JSON.stringify(portfolio ? selected : reports.single, null, 2)],
      { type: 'application/json' },
    );
    const anchor = document.createElement('a');
    anchor.download = 'network-' + state.mode + '.json';
    anchor.href = URL.createObjectURL(blob);
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(anchor.href), 1000);
  }
  function highlight(slice) {
    const panel = $('#composition');
    const active = panel.dataset.selected === slice ? '' : slice;
    panel.dataset.selected = active;
    for (const part of panel.querySelectorAll('[data-slice]')) {
      const matches = part.dataset.slice === active;
      part.classList.toggle('muted', !!active && !matches);
      if (part.tagName === 'BUTTON')
        part.setAttribute('aria-pressed', String(matches));
    }
    const center = panel.querySelector('.center');
    center.dataset.initial ??= center.innerHTML;
    const row = panel.querySelector('.breakdown button[aria-pressed="true"]');
    center.innerHTML = row
      ? `<b>${unit(esc(row.querySelector('b').textContent))}</b><span>${esc(row.querySelector('span').textContent)}</span>`
      : center.dataset.initial;
  }
  $('#dashboard').addEventListener('click', (e) => {
    const phase = e.target.closest('[data-phase]');
    if (phase && $('#phase-summary')) {
      const index = Number(phase.dataset.phase);
      for (const button of document.querySelectorAll(
        '.timeline .legend button',
      ))
        button.setAttribute(
          'aria-pressed',
          String(
            button === phase || button.dataset.phase === phase.dataset.phase,
          ),
        );
      $('#phase-summary').innerHTML = phaseSummary(getView().sets, index);
      return;
    }
    const part = e.target.closest('[data-slice]');
    if (part) return highlight(part.dataset.slice);
    const target = e.target.closest('[data-action]');
    if (!target) return;
    const { action, value } = target.dataset;
    if (action === 'play') return play();
    if (action === 'export') return download();
    if (action === 'notes' || action === 'records')
      return openDialog(action === 'notes');
    if (action === 'version') {
      state.version = Number(value);
      $('#composition').innerHTML = ring(getView().sets);
    } else {
      if (action === 'history-scenario' || action === 'history-pair') {
        updateHistory(action, value);
      } else if (action === 'mode') {
        state.mode = value;
        state.scenario = 'link';
        state.round = 0;
      } else if (action === 'scenario') {
        state.scenario = value;
        if (state.mode === 'live') state.round = 0;
      }
      state.version = 0;
      render();
    }
    $(`[data-action="${action}"][aria-pressed="true"]`)?.focus({
      preventScroll: true,
    });
  });
  $('#dashboard').addEventListener('change', (e) => {
    const { field } = e.target.dataset;
    if (field?.startsWith('history-')) {
      updateHistory(field, e.target.value);
    } else if (field === 'extra') {
      state.extra = e.target.value;
      state.round = 0;
    } else state.round = Number(e.target.value);
    state.version = 0;
    render();
    $(`[data-field="${field}"]`)?.focus({ preventScroll: true });
  });
  window.addEventListener('resize', () => {
    if (state.mode !== 'history') plot(getView().sets);
  });
  render();
})(/* HISTORY_VIEW */);
