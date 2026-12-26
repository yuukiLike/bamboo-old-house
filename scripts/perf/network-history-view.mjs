// This self-contained function also runs in the offline HTML report.
export function createHistoryView(
  versions,
  { esc, icon, button, select, time, size, unit, percent, scenarios },
  liveProfile = '',
) {
  const groups = [];
  const key = (c) =>
    [c.online, c.profile, c.mbps, c.latencyMs, c.gallery].join('/');
  for (const { captures } of versions)
    for (const capture of captures) {
      if (!groups.some((g) => key(g) === key(capture))) groups.push(capture);
    }
  groups.sort(
    (a, b) =>
      Number(a.online) - Number(b.online) ||
      a.profile.localeCompare(b.profile) ||
      a.mbps - b.mbps ||
      a.latencyMs - b.latencyMs,
  );
  const network = (c) =>
    [c.mbps ? c.mbps + ' Mbps' : '', c.latencyMs ? c.latencyMs + ' ms' : '']
      .filter(Boolean)
      .join(' / ') || '不限速';
  const groupName = (c) =>
    [
      c.online ? '线上' : '本机',
      c.profile === 'mobile' ? '手机模拟' : '桌面',
      c.gallery ? '画廊返回' : '',
      network(c),
    ]
      .filter(Boolean)
      .join(' · ');
  const date = (c) =>
    new Date(Date.parse(c.createdAt) + 8 * 3600000)
      .toISOString()
      .slice(0, 16)
      .replace('T', ' ');
  // Prefer a published, unthrottled click only when the latest version was
  // actually measured. Never default to an older release during deployment.
  const live = versions
    .at(-1)
    ?.captures.find(
      (c) =>
        c.online &&
        !c.gallery &&
        !c.mbps &&
        !c.latencyMs &&
        c.profile === liveProfile &&
        c.runs.some((r) => r.scenario === 'link'),
    );
  const initial =
    live ??
    groups.find(
      (c) =>
        !c.online &&
        c.profile === 'desktop' &&
        c.mbps === 20 &&
        c.latencyMs === 80,
    );
  // Keep every forward comparison selectable, even if a device or route
  // has no capture for one of the releases.
  const pairs = versions.flatMap((version, to) =>
    versions.slice(0, to).map((previous, from) => ({
      from,
      to,
      value: from + '-' + to,
      label: esc(previous.label) + ' → ' + esc(version.label),
    })),
  );
  const state = {
    group: Math.max(
      0,
      groups.findIndex((c) => initial && key(c) === key(initial)),
    ),
    scenario: 'link',
    pair: pairs.at(-1) ?? { from: 0, to: 0 },
    selected: {},
  };
  const median = (values) => {
    if (!values.length || !values.every(Number.isFinite)) return null;
    const sorted = values.sort((a, b) => a - b);
    return (
      (sorted[Math.floor(sorted.length / 2)] +
        sorted[Math.floor((sorted.length - 1) / 2)]) /
      2
    );
  };
  const recordKey = (i, group) => [i, key(group), state.scenario].join('/');
  function row(i, group) {
    const version = versions[i];
    const label = esc(version.label);
    if (!group) return { label, i };
    const choices = version.captures.filter(
      (c) =>
        key(c) === key(group) &&
        c.runs.some((r) => r.scenario === state.scenario),
    );
    const capture = choices[state.selected[recordKey(i, group)]] ?? choices[0];
    if (!capture) return { label, i };
    const runs = capture.runs.filter((r) => r.scenario === state.scenario);
    const measure = (k) => median(runs.map((r) => r[k]));
    return {
      label,
      i,
      choices,
      capture,
      runs,
      controls: measure('controlsMs'),
      full: measure('fullMs'),
      base: measure('modelTransferBytes'),
      total: median(
        runs.map((r) => r.modelTransferBytes + r.detailTransferBytes),
      ),
      house: capture.houseBytes,
    };
  }
  function model() {
    const group = groups[state.group];
    const { from, to } = state.pair;
    const routes = Object.keys(scenarios).filter((s) =>
      versions.some((v) =>
        v.captures.some(
          (c) => key(c) === key(group) && c.runs.some((r) => r.scenario === s),
        ),
      ),
    );
    if (!routes.includes(state.scenario)) state.scenario = routes[0];
    const rows = versions.map((_, i) => row(i, group));
    const measured = rows.filter((r) => r.capture);
    const baseline = rows[from],
      current = rows[to];
    // Match device, source and navigation. Prefer a network profile measured
    // at both endpoints, then a target-only result. Never splice profiles.
    const other = groups
      .filter(
        (c) =>
          c.online !== group.online &&
          c.profile === group.profile &&
          c.gallery === group.gallery,
      )
      .map((c) => [row(from, c), row(to, c)]);
    const counterpart = other.find(([a, b]) => a.capture && b.capture) ??
      other.find(([, b]) => b.capture) ??
      other.find(([a]) => a.capture) ?? [row(from), row(to)];
    const [before, after] = group.online ? [baseline, current] : counterpart;
    const [localBefore, local] = group.online
      ? counterpart
      : [baseline, current];
    return {
      rows,
      routes,
      group,
      current,
      baseline,
      measured,
      pairs,
      before,
      after,
      localBefore,
      local,
    };
  }
  function chooser() {
    const choices = Object.fromEntries(pairs.map((p) => [p.value, p.label]));
    return `<div class="pair-chooser" role="group" aria-label="版本对比">
      <h2>版本对比</h2>
      ${
        pairs.length <= 3
          ? `<div class="pair-options">${pairs
              .map((p) =>
                button('history-pair', p.value, p.label, p === state.pair),
              )
              .join('')}</div>`
          : ''
      }
      ${select('history-pair', '选择优化前和优化后的版本', choices, state.pair.value)}
    </div>`;
  }
  function stage(kind, title, result, reference) {
    const { label, capture, runs, controls, base } = result;
    const info = capture
      ? [
          network(capture),
          runs.length > 1 ? runs.length + ' 轮中位数' : '单轮观察',
          date(capture).slice(5),
        ].join(' · ')
      : '当前测试条件下没有记录';
    const prior = reference?.capture
      ? `<span>${kind === 'local' ? '本地' : '线上'}对照 <b>${time(reference.controls)}</b></span>`
      : '';
    return `<article class="history-stage ${kind}" data-stage="${kind}">
      <h3>${icon(kind === 'local' ? 'desktop' : 'globe', 16)}${title}<span>${label}</span></h3>
      ${
        capture
          ? `<div class="stage-result"><strong>${unit(time(controls))}</strong><span>控件可用</span></div>
        <div class="stage-details"><span>首屏模型 <b>${size(base)}</b></span>${prior}</div>`
          : '<strong class="stage-empty">暂无实测</strong>'
      }
      <p>${info}</p>
    </article>`;
  }
  function change(field, latest, first, title, symbol, format) {
    const value = latest[field],
      ref = first[field],
      delta = value - ref;
    const diff =
      ref > 0
        ? percent((100 * Math.abs(delta)) / ref)
        : format(Math.abs(delta));
    const badge =
      delta === 0
        ? ''
        : `<span class="delta ${delta > 0 ? 'rise' : ''}">${icon(delta > 0 ? 'up' : 'down', 13)}${diff}</span>`;
    return `<article class="metric"><h3>${icon(symbol, 17)}${title}</h3><div class="big">${unit(format(value))}${badge}</div>
      <span class="previous">${latest === first ? '仅此版本有记录' : first.label + ' <b>' + format(ref) + '</b> · ' + (delta === 0 ? '持平' : '<span>' + (delta < 0 ? '减少 ' : '增加 ') + format(Math.abs(delta)) + '</span>')}</span></article>`;
  }
  function bars(rows, traffic) {
    const first = traffic ? 'base' : 'controls',
      second = traffic ? 'total' : 'full',
      format = traffic ? size : time;
    const limit = Math.max(
      1,
      ...rows.flatMap((r) => [r[first] ?? 0, r[second] ?? 0]),
    );
    const width = (v) => (100 * v) / limit + '%';
    return `<section class="panel history-chart">
      <h2>${traffic ? '模型传输量' : '从进入到可操作'}</h2>
      <div class="legend"><span><i></i>${traffic ? '首屏模型' : '控件可用'}</span><span><i></i>${traffic ? '补齐高清的额外传输' : '可操作后等待原图'}</span></div>
      <div class="history-bars">${rows
        .map((r) => {
          const role =
            r.i === state.pair.from
              ? '优化前'
              : r.i === state.pair.to
                ? '优化后'
                : '';
          const name = `<b>${r.label}${pairs.length && role ? `<small>${role}</small>` : ''}</b>`;
          if (!r.capture)
            return `<div class="history-bar empty">${name}<span>该条件下暂无实测</span></div>`;
          const a = r[first],
            b = r[second],
            extra = Math.max(0, (b ?? 0) - a);
          const note = traffic
            ? b === a
              ? b === 0
                ? '无模型传输'
                : '无额外传输'
              : '合计 ' + size(b)
            : b === null
              ? '原图随首屏加载'
              : '原图就绪 ' + time(b);
          return `<div class="history-bar${role ? '' : ' other'}">${name}<span>${note}</span><strong>${format(a)}</strong>
          <div class="history-track"><i style="width:${width(a)}"></i><i style="width:${width(extra)}"></i></div></div>`;
        })
        .join('')}</div></section>`;
  }

  function render() {
    const {
      rows,
      group,
      routes,
      current,
      baseline,
      measured,
      before,
      localBefore,
      local,
      after,
    } = model();
    const counts = new Set(measured.map((r) => r.runs.length));
    const rounds =
      counts.size > 1
        ? '各版轮数见下方'
        : measured[0].runs.length > 1
          ? measured[0].runs.length + ' 轮中位数'
          : '单轮观察';
    const browsers = new Set(measured.map((r) => r.capture.browser));
    const chips = routes
      .map((s) =>
        button('history-scenario', s, scenarios[s], s === state.scenario),
      )
      .join('');
    const source = group.online ? '线上实测 · yuuki.fans' : '本机生产构建';
    const noData = [baseline, current]
      .filter((r) => !r.capture)
      .map((r) => r.label);
    const selectGroup = select(
      'history-group',
      '测试条件',
      groups.map(groupName),
      state.group,
    );
    const detailRows = measured
      .map(({ label, i, capture, runs, choices }) => {
        const version = versions[i];
        const dates = choices.map(
          (c) =>
            date(c) +
            ' · ' +
            c.runs.filter((r) => r.scenario === state.scenario).length +
            ' 轮',
        );
        const datesControl =
          dates.length > 1
            ? select(
                'history-date-' + i,
                '选择' + label + '复测记录',
                dates,
                choices.indexOf(capture),
              )
            : dates[0];
        return `<div class="history-record"><div><h3>${label} <code>${esc(version.revision)}</code></h3><p class="caption">${esc(version.change)}</p></div>
        <div class="history-date">${datesControl}<small>Chrome ${esc(capture.browser)}</small></div>
        <div class="history-samples">${runs.map((r) => `<span title="第 ${r.iteration} 轮">${time(r.controlsMs)}</span>`).join('')}</div></div>`;
      })
      .join('');
    return `<div class="wrap content history">
      <div class="intro"><div><h1>3D 场景优化历程</h1><div class="meta"><span>${icon(group.online ? 'globe' : group.profile === 'mobile' ? 'mobile' : 'desktop', 15)}${source}</span>
      <span>${icon('layers', 15)}${measured.length} 个版本有实测</span><span>${icon('bars', 15)}${rounds}</span></div></div>
      <div class="filters">${selectGroup}${routes.length > 1 ? '<div class="switch">' + chips + '</div>' : ''}</div></div>
      ${
        pairs.length
          ? chooser() +
            `<section class="history-stages" aria-label="优化历程" aria-live="polite">
        ${stage('before', '优化前 · 线上实测', before)}
        ${stage('local', '本地优化 · 实测', local, localBefore)}
        ${stage('after', '优化后 · 线上实测', after, before)}
      </section>`
          : ''
      }
      <div class="history-focus"><h2>同条件对比 <span>${groupName(group)} · ${scenarios[state.scenario]}</span></h2><div>${state.pair.label ?? current.label}</div></div>
      ${browsers.size > 1 ? '<p class="history-notice">采集使用了不同版本的 Chrome，结果仅供参考。</p>' : ''}
      ${
        noData.length
          ? `<p class="history-notice">${noData.join('、')}在此条件下暂无实测，无法计算差值。</p>`
          : `<div class="metrics" aria-live="polite">
        ${change('controls', current, baseline, '控件可用', 'timer', time)}
        ${change('base', current, baseline, '首屏模型传输', 'data', size)}
        ${change('total', current, baseline, '完整模型传输', 'layers', size)}
      </div>`
      }
      <div class="charts">${bars(rows, false)}${bars(rows, true)}</div>
      <section class="panel history-house"><div class="panel-title"><h2>老屋建筑 · 首屏文件体积</h2><span class="caption">仅 architecture.glb · 不含响应头</span></div>
        <div class="history-sizes"><div><span>2026-09 · 线上</span><b>25.46 MB</b></div>
        ${measured.map((r) => `${icon('arrow', 18)}<div><span>${r.label}</span><b>${size(r.house)}</b></div>`).join('')}</div>
        <p class="caption">9 月的 25.46 MB 只计老屋，当时六组模型原文件合计 29.36 MB。加入库湾后，老屋变为 25.87 MB，七组首屏传输合计 38.27 MB。</p>
      </section>
      <section class="panel history-evidence"><div class="panel-title"><h2>实测记录</h2><span class="caption">北京时间 · 每轮控件可用时间</span></div>${detailRows}</section>
      <footer><span>同一版本默认使用最近一组实测，保留此前记录。预估不参与统计。</span><button class="link" data-action="notes">${icon('info', 15)}测量说明</button></footer></div>`;
  }
  function update(field, value) {
    if (field === 'history-group') state.group = Number(value);
    else if (field === 'history-scenario') state.scenario = value;
    else if (field === 'history-pair') {
      state.pair = pairs.find((p) => p.value === value) ?? state.pair;
      return;
    } else if (field.startsWith('history-date-')) {
      const i = Number(field.slice(13));
      state.selected[recordKey(i, groups[state.group])] = Number(value);
    }
  }
  const notes = `<h2>版本与复测</h2><p>选择任意两个版本，左侧为优化前版本，右侧为目标版本。三个阶段分别显示旧版线上、目标版本地和目标版线上实测。默认取最近一次记录，按优化阶段排列，复测日期可能晚于上线日期。可在实测记录中切换选中条件下的测量时间，均为北京时间。</p>
    <p>本地和线上分别计算差值。另一环境按相同设备、来源和进入方式匹配，优先选择两版都测过的网络条件。缺测不补值。手机为桌面 Chrome 模拟，不限速测试仍受网络波动影响。</p>
    <h2>时间与传输量</h2><p>时间从目标页导航开始计算。控件可用取界面提交时刻，原图就绪取贴图全部替换后当前视角首次提交绘制的时刻。早期版本没有单独的原图时间戳。各指标独立取中位数，总量先逐轮相加再取中位数。</p>
    <p>传输量使用浏览器估算，包含响应头。完整模型包含首屏与后续高清包，不含可选远景索引。老屋单项按编码后的文件体积统计。9 月老屋体积来自 2026-09-21 的缓存检查，当时模型数量不同，该记录不计入全场景的降幅。</p>
    <p>跨页使用模拟跨站来源或标注的画廊入口，再次进入复用同一浏览器配置。上线对比页单独保留分片压缩那次的预测和正式站复测。</p>`;
  return { render, update, model, notes };
}
