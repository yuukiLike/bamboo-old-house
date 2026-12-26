# 从其他页面进入 3D 场景

## 打开可视化看板

直接访问 [yuuki.fans/perf](https://yuuki.fans/perf) 查看已发布的测试快照。看板只读取归档的测量摘要，打开时不会下载场景模型。右上角的「实时面板」前往 [当前设备的场景诊断](https://yuuki.fans/cn?perf=1&perfUI=1)。原有的 `?perf=1` 只开启计时，添加 `&perfUI=1` 显示界面。

在本机查看完整请求瀑布或复测时，使用以下命令。

```sh
pnpm perf:dashboard
python3 -m http.server 4177 --bind 127.0.0.1 --directory outputs/performance/results
```

打开[本机看板](http://127.0.0.1:4177/)。若预览服务已在运行，重新生成后刷新即可。`pnpm perf:dashboard` 默认离线读取十组历史测试，若有更新且通过校验的本机正式站采集则优先使用。本地复测不会自动改写线上快照，公开更新须同步两份归档并重新构建发布。「上线对比」分开展示旧版线上实测、新版预估和新版上线后实测。「本机对比」使用同条件的本机新旧两版。「专项测试」单独查看画廊返回、手机模拟与无痕缓存。

点「回放」重看模型完成的先后顺序，移动指针或使用左右方向键查看某个时刻。曲线仅在必需响应结束时累加编码体积，无法推断单个响应内部的实时吞吐。点环图看模型组成，切到复访看缓存来源。点加载阶段图例看每段耗时。顶部数字取各指标的中位数，图表选用控件可用时间最接近中位数的实际轮次，也可指定单轮。

看板优先使用时间戳匹配的完整 `network.json`。缺少原始记录时，使用[导航归档](./optimizations/evidence/network-entry.json)和[模型归档](./optimizations/evidence/network-models.json)重建，时间精确到毫秒，无法展示逐请求瀑布和响应头。新采集的 `pnpm perf:network` 在各自输出目录生成单次任务的独立可视化 `report.html`，不会改写历史对照。

## 多版本优化历程

本机看板和发布构建的 `/perf` 默认打开「优化历程」。三版的[结果与口径](./optimization-log.md)涵盖首屏模型、完整模型、老屋单项及可操作时间。「上线对比」保留分片压缩发布前的预估和发布后的实测。「本机对比」保留当时的原始 A/B 曲线。两者的首次测量不随新归档变化。

在「版本对比」选择任意一对版本，默认选最近两版。桌面上直接点版本组合，窄屏或组合超过三组时使用下拉列表。切换版本时，线上看板地址中的 `from` 和 `to` 会随之更新。以下链接指定桌面视口的测试记录，方便在手机上查看完整三阶段。

- [原始版 → 分片压缩](https://yuuki.fans/perf?from=original&to=gzip&profile=desktop)
- [分片压缩 → 渐进贴图](https://yuuki.fans/perf?from=gzip&to=progressive&profile=desktop)
- [原始版 → 渐进贴图](https://yuuki.fans/perf?from=original&to=progressive&profile=desktop)

三个阶段依次展示起点版本的线上实测、目标版本的本地实测和目标版本的上线后实测。本地卡片同时标出相同限速下的起点版本耗时。阶段按版本关系排列，时间显示各自的采集日期。下方「同条件对比」只计算所选环境内两版的差值。图表保留其他版本作参考。

「优化历程」按本机或正式站、桌面或手机模拟、带宽、延迟、来源页和进入方式区分实测。发布看板默认选择线上不限速跨页测量，窄屏优先选择手机模拟，宽屏选择桌面。缺少该组实测时默认显示本机桌面 20 Mbps 的对照。另一环境优先匹配两版测过的相同网络条件。缺少同设备、同来源、同进入方式的记录时显示「暂无实测」。例如原始版的线上手机模拟仅测过画廊返回。每版默认取最近一次采集，可在「实测记录」切换日期。导出包含所有版本的脱敏逐轮记录。

### 向历史追加数据

每次采集使用新目录。以下示例对已构建的本机渐进版复测。正式发布后将采集命令替换为 `pnpm perf:network --url https://yuuki.fans/ --iterations 3 --out outputs/performance/progressive-live`，相应调整导入路径，仍然用 `--id progressive`。

```sh
pnpm perf:network --url http://127.0.0.1:4175/ --flow link --iterations 3 \
  --mbps 20 --latency-ms 80 --out outputs/performance/progressive-recheck
pnpm perf:record --id progressive --report outputs/performance/progressive-recheck/network.json
pnpm perf:dashboard
```

新优化阶段首次导入使用独立的 `--id`，同时传入 `--label`、`--change`、`--revision`（实测提交或构建的十六进制摘要）。例如在新版本采集完成后运行以下命令，将示例内容换为本次版本的信息。可以重复传入 `--report`，一次导入同一版本的多份记录。

```sh
pnpm perf:record --id next-release --label "版本名称" --change "改动说明" \
  --revision "$(git rev-parse --short HEAD)" --report outputs/performance/next-release/network.json
```

[归档脚本](../../scripts/perf/network-history.mjs)从原始报告提取白名单字段，写入[历史摘要](./optimizations/evidence/network-history.json)。前两版的旧记录直接引用既有归档。每条 samples 数组依次记录轮次、进入方式、控件可用毫秒、淡入结束毫秒、原图提交毫秒、基础传输字节、高清传输字节。没有单独原图时间戳时保留 null。样本按测试时间去重，校验模型和高清包的路径与编码体积指纹。相同资产的不同程序版本需要自行指定新的版本 ID，模型指纹不能区分仅脚本变更。每次导入只接受完整、无错误、无高清重试的正式测试，异常测试另存原报告。未收录的测量不覆盖历史。执行 `pnpm perf:dashboard` 生成本机报告，`pnpm build` 将归档嵌入发布产物。两条命令均不会部署网站。

## 渐进式贴图

[本轮验收和复现步骤](./progressive-textures.md)分开记录控件可用、原图替换完成后的首帧和下载总量。`/perf` 的「上线对比」属于上次分片压缩发布。渐进版线上复测已收录至「优化历程」，可切换桌面、手机模拟、画廊返回和本机限速测试。

## 分片压缩版的估算和复测

三组卡片都以从导航开始到控件可用为准，固定使用三轮中位数。逐轮切换只影响下方实测详情。预估不生成请求曲线，不参与实测统计，正式站复测后仍保留发布前的预测作为参照。

跨页首访按旧版线上 25.05 秒为基线，仅将本机 20 Mbps、80 ms 下模型加载跨度的降幅（15.763 秒降至 11.640 秒）用于线上原来的 18.865 秒模型加载阶段。其他耗时保持不变。由此估计上线后约 **20.1 秒**，约提前 **4.9 秒**。直达缺少单独的本机对照，沿用跨页首访降幅，估计约 20.0 秒。复访假设 17 片均可复用，以旧版线上复访时间减去本机复访节省的 207 毫秒，估计约 4.2 秒。以上推算基于同一组归档，真实结果受网络、设备和缓存状态影响。

以下命令只适用于上次分片压缩发布的 17 片固定指纹。它会拒绝其他版本的资产组合。

```sh
pnpm perf:dashboard --measure-after
```

这会启动 Chrome 对 `https://yuuki.fans/` 做三轮不限速桌面测试，覆盖直接打开、跨页点击、同一浏览器复访，共九次导航。尽量保持与旧版相同的设备和网络。也可用 `pnpm perf:dashboard --after <network.json>` 导入已按相同条件采集的原始报告。校验包括来源、正式域名、浏览器配置、计时完整性和本次构建的 17 个分片指纹及体积。通过后保存到 `outputs/performance/home-after/network.json`，重建看板并填入第三组。失败不会覆盖上一份已验证的结果。若后续更新模型改变了指纹，需要为下一次发布建立新对照。

## 旧版线上实测

2026-12-26，从一台 Mac 用 Chrome for Testing 158.0.8127.18 实测 [yuuki.fans 首页](https://yuuki.fans/)。桌面视口 1440×900，未节流，页面默认画质，不加业务诊断参数。每组 3 轮，表中是各列的中位数，时间从目标页导航开始。

| 路径 | 文档首字节 | 首次内容绘制 | 模型请求跨度 | 控件可用 | 淡入完成 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 新浏览器直接打开 | 0.57 s | 0.98 s | 18.81 s | 24.94 s | 25.96 s |
| 新浏览器从另一站点击 | 0.54 s | 1.90 s | 18.87 s | 25.05 s | 26.07 s |
| 同一浏览器再次点击 | 0.30 s | 0.35 s | 0.29 s | 4.38 s | 5.39 s |

跨站首访与直接首访耗时接近。两个首访路径都要下载并解析 7 个 GLB，共 38,265,124 B，均未观测到 HTTP 压缩。最大的建筑和库湾模型占 89.8%。普通复访时 7 个模型全部通过 304 重新验证。另一次无痕复访，5 个模型收到 304，另两个大模型重新传输了约 34.37 MB。这个现象只能说明该次浏览器没有复用这两份响应，不能据此断言所有设备的缓存上限。该无痕首访另有一次约 10.24 s 的 TLS 握手，未混入上表。

从[真实画廊](https://yuuki.fans/kuwan/?lang=en)点击返回首页，Chrome 手机视口模拟单轮控件可用 23.86 s，复访 4.27 s。画廊返回会新建文档。页面内的普通语言切换复用场景，属于另一条路径。

独立 curl 连接 3 次，根页面没有重定向，首字节中位数 549 ms，均看到 Cloudflare LAX 节点。GLB 响应有 `CF-Cache-Status: DYNAMIC` 和 `max-age=0, must-revalidate`。这不足以推断每次都回源。[Workers 静态资源](https://developers.cloudflare.com/workers/static-assets/)已经有边缘分发，[Pages 的内建缓存与域名层缓存](https://developers.cloudflare.com/pages/configuration/serving-pages/)也有不同的作用范围。现阶段保留同域 Cloudflare，先减少传输和重新验证。没有修改线上配置或发布流量。

## 怎样复测

在仓库根目录使用 Node ≥22.13 和 pnpm。HTTP 探测用 curl ≥7.83。浏览器使用开发依赖 playwright-core，优先采用 `PERF_CHROME` 指定的可执行文件，再找对应的 Chrome for Testing，最后使用安装的 Chrome 稳定版。缺少匹配浏览器时可执行 `pnpm exec playwright-core install chromium --no-shell`。本机稳定版和 Canary 在独立空白页也会约 30 秒后自动退出，主表统一使用 Chrome for Testing。

```sh
# 默认只测页面。显式 --asset 才会完整下载该资源，按线上实际路径填写
pnpm perf:http --url https://yuuki.fans/ --iterations 3
pnpm perf:http --url https://yuuki.fans/ --asset /models/understory.glb --revalidate

# 直达、真实跨站点击和同会话复访
pnpm perf:network --url https://yuuki.fans/ --iterations 3

# 从实际页面进入，来源页须有精确指向目标 URL、在本标签打开的普通链接
pnpm perf:network --url https://yuuki.fans/ --flow link \
  --from 'https://yuuki.fans/kuwan/?lang=en' --profile mobile

# 构建、离线检查、预览。另开终端执行浏览器测量
pnpm build && pnpm perf:assets && pnpm preview
pnpm perf:network --url http://127.0.0.1:4175/ --flow link \
  --mbps 20 --latency-ms 80 --iterations 3
pnpm perf:network --url http://127.0.0.1:4175/ --flow link --cache memory
```

- `perf:http` 每次 GET 启动独立 curl。分开看 DNS、TCP、TLS、请求等待、首字节、下载、状态码、重定向和边缘响应。重定向链无法可靠拆分的阶段为空。可重复传 `--asset`，仅接受同源绝对路径。加 `--revalidate` 时只对有可用 ETag 且没有重定向的成功响应追加条件请求。默认每次 30 秒，可用 `--timeout` 设置秒数。
- `perf:network` 默认 1 轮，`--flow all` 包含直达和两次点击。每轮轮换直达与点击的先后次序，使用不同的临时磁盘配置。复访与第一次点击共用浏览器配置，重新打开来源和场景，不刷新、不禁用缓存。默认来源为另一站点的临时回环页，使用真实链接和浏览器 Referrer 策略。不会复现社交应用内置浏览器或链接短址在目标页导航之前的等待。显式 `--from` 可测受控真实来源，来源页本身可能预热连接。选择 `--cache memory` 单独测无痕窗口。
- `--profile mobile` 模拟 402×874、DPR 2 和触摸，不模拟手机 CPU、GPU、运营商或 WebKit。限速只施加于目标导航及后续请求。浏览器等待默认每阶段 180 秒，慢网可调至 `--timeout 600`。新浏览器不保证系统 DNS 或边缘缓存冷态。
- 输出默认在 `outputs/performance/` 下，`--out` 指定未存在的目录。HTTP 提供 `network-http.json`，浏览器提供 `network.json` 和自包含的 `report.html`。失败保留已有轮次和可见资源，退出码非零。失败样本不计入中位数。报告剔除 URL 查询串、片段和未授权第三方路径，不记录 Cookie、令牌或全量响应头。使用公开路径，不要将敏感信息写入路径。
- 模型请求跨度取首个必需请求到最后一个必需响应结束。分片按编号检查缺失和重复，远景索引不阻塞。传输量来自 Resource Timing，含估算头部。正常 304 也可见约 300 B。CDP 记录实际状态，边缘命中仅取本轮网络证据，详见[缓存口径](./http-cache.md)。
- 控件可用取 DOM 提交，场景就绪沿用原适配器并含约 1 秒淡入和 100 ms 轮询误差。封面只有成为 LCP 候选才有绘制时间。模型下载后还包括解压、解析、纹理、编译和预热。需要细分时继续用 [pnpm perf](./pipeline.md)。原业务 `model.download` 包括应用解压，网络报告中的 `responseEnd` 才是 HTTP 响应结束。

## 首次分片压缩改动与验收

仓库基线 `31ea985`。源 GLB、纹理、阴影、分辨率与渲染设置保持原样。构建在静态导出后读取 Vite manifest，提前发现场景模块。封面使用高优先级，支持 DecompressionStream 且未启用省流量时以低优先级预加载建筑第一片。按最多 3 MiB 的原始大小先分片再逐片 gzip，构建逐字节核对。各片按内容哈希命名，组装使用清单顺序。保留原始模型供开发和不支持原生解压的浏览器使用，因此发布目录增大。7 组模型共 17 个请求，合计 **27,418,543 B，减少 28.35%**，另有 594,640 B 的低优先级 LOD。

[静态响应头规则](https://developers.cloudflare.com/workers/static-assets/headers/)仅对带指纹的模型、JS 和 CSS 设一年 immutable。HTML、原始资源及无版本路径不套用长期缓存。CI 的 `perf:assets` 执行离线复核，包含四个语言入口、清单、分片内容、响应头和 28 MB 必需模型预算。这是首次压缩版的预算。渐进版分别检查 16 MB 首屏和 29 MB 整体预算。资源有意扩充时在 [打包脚本](../../scripts/pack-models.mjs)中重新评估。

| 本机 Vite 生产预览，20 Mbps、80 ms | 原版 | 新版 |
| --- | ---: | ---: |
| 首个模型请求 | 706 ms | 193 ms |
| 最后一个必需响应结束 | 16.47 s | 11.83 s |
| 控件可用 | 20.05 s | 15.28 s |
| 淡入完成 | 21.07 s | 16.30 s |
| 复访模型 | 7 次 304 | 17 片本地复用，0 B |

同一浏览器、桌面默认画质，每组 3 轮跨站点击中位数。原版第一轮控件可用 30.58 s，其余两轮约 20 s，未剔除。新版本地 Wrangler 模拟器另验证 `application/gzip` 客户端解压、无痕复访和手机画廊返回。Vite 自动处理 HTTP gzip，不能只测 Vite。[逐轮摘要](./optimizations/evidence/network-entry.json)记录每组条件。这些结果不代表新版本线上收益。

## 发布后与下一站点

1. 先对候选版本跑同一浏览器矩阵。核对 HTML 可重新验证，模型是带指纹的新路径，首访无缺片或重复，复访没有重复下载。发布后再对正式域名重复。Cloudflare 模拟器的 HIT 不作为生产证据。回退需同时恢复 HTML、JS、模型和响应头。
2. 在主要访客所在地区分别重复采集。若文档连接明显慢，检查 DNS、TLS、跳转和运营商路径。若同一模型在多个地区反复出现边缘未命中且首字节高，再按不可变目录检查自定义缓存规则。不要全站缓存 HTML。分片版即使边缘命中仍要传输 27.42 MB。渐进版优先下载 15.56 MB，原图补齐后共 28.45 MB，后续需同时观察首屏等待和完整传输量。避免牺牲原有清晰度。
3. 其他 3D 页面从本仓库运行 `pnpm perf:network --url https://example.org/ --adapter ./my-scene.mjs`。传入可信本地模块，参考[竹屋适配器](../../scripts/perf/adapters/bamboo-network.mjs)。自定义 `isReady` 在页面中独立执行，不能引用外层变量。正则第一组捕获逻辑文件名，分片可用命名组 `part` 和 `total`。独立资源域名显式加入 `assetOrigins`，并在 CDN 开启适当的 CORS 和 Timing-Allow-Origin。缺失时序时保留未知值。

```js
const adapter = {
  id: 'street',
  assets: {
    requiredModels: ['street.glb', 'car.glb'],
    lodName: null,
    modelPath: /^\/world\/([^/]+\.glb)$/,
    assetOrigins: ['https://assets.example.org'],
  },
  controlsSelector: '.enter:not(:disabled)',
  posterSelector: '.cover',
  isReady: () => !!document.querySelector('canvas.ready'),
};
export default adapter;
```
