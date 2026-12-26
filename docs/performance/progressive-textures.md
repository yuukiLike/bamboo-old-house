# 竹屋渐进式贴图

本轮从已做分片压缩的 `c43ad8d` 开始。[性能看板](https://yuuki.fans/perf) 在「优化历程」展示逐次测量，在「上线对比」保留上次分片压缩的实测与预估。

## 发布前预估

2026-12-27 发布前用 Chrome for Testing 158.0.8127.18 对正式站跨站点击复测。手机模拟未设限速，三轮旧分片版分别耗时 17.94、27.07 和 29.01 秒，控件可用中位数 27.07 秒，复访 4.42 秒。模型请求跨度从 13.53 秒到 24.39 秒，链路波动明显。旧版桌面基准沿用上次正式站三轮中位数 17.90 秒。

预估各轮的可操作时间时，假定有效吞吐不变，将首屏模型请求跨度按 15,552,483 / 27,418,543 缩放，其余时间不变。逐轮推算后取中位数，手机模拟约 **17.3 秒**（三轮推算范围 12.1 至 18.5 秒），桌面约 **12.1 秒**。两组基准采自不同时段。这个估算未模拟连接竞争和设备变化，不能用来推断手机硬件性能。首屏模型传输预期 15.56 MB，补齐原图后约 28.45 MB，缓存正常时复访模型传输预期为 0 B。

## 2026-12-27 正式站复测

确认 [`426ec90`](https://github.com/yuukiLike/bamboo-old-house/commit/426ec90) 的首页模型清单、四个高清包与看板快照已在正式域名生效后，使用同一台 Mac 和同一版 Chrome，串行运行以下测试。每组使用新浏览器配置，三轮独立首访，每次跨页首访后再用原配置复访一次。没有施加带宽或延迟限制。手机模拟只调整视口、像素比和触摸，未测量手机芯片、WebKit 或真实蜂窝网络。

| 正式站路径 | 分片版首访可操作 | 渐进版发布前预估 | 渐进版首访可操作 | 原图就绪 | 渐进版复访可操作 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 手机模拟跨站点击 | 27.07 s | 17.3 s | 12.05 s | 15.93 s | 4.01 s |
| 桌面跨站点击 | 17.90 s | 12.1 s | 11.62 s | 15.26 s | 3.99 s |
| 手机模拟从库湾画廊返回 | 17.89 s（单轮） | — | 11.54 s | 15.23 s | 3.83 s |
| 桌面直接打开 | 17.92 s | — | 11.54 s | 15.24 s | — |

各项独立取三轮中位数，旧版画廊返回只有一次记录。手机模拟的跨站首访分别为 12.10、11.87 和 12.05 秒。旧版模型窗口的平均有效吞吐约为 16.2、9.7、9.0 Mbps，新版为 15.9、16.6、15.5 Mbps，按首屏模型传输量除以请求跨度计算，含请求调度和等待。两次采集的链路条件不同，不能把中位数差额全部归因于代码。旧版首轮 17.94 秒与新版吞吐接近，按照同一方法推算约 12.1 秒，与实测接近。

桌面跨站前后有效吞吐均接近 16 Mbps，控件可用提前约 6.28 秒，缩短 35.1%。首屏模型传输由 27.42 MB 降至 15.56 MB，减少 43.3%。全程模型传输为 28.45 MB，增加 1.03 MB。以上数值包含浏览器估算的响应头，不含可选远景索引。新版 21 次导航均成功，均加载四个高清包，没有缺失和重试。9 次复访的基础模型和高清包均传输 0 B。

在正式站中文页分别以桌面和手机模拟加载原始建筑与渐进版，两个设备配置均恢复了全部 47 个图像索引。步道、庭院、夜景、堂屋共 8 组最终画面对照通过下述阈值。RGB 平均绝对误差最高约 0.0490 / 255，任一通道差值大于 8 的像素占比最高约 0.00062%。

复测命令如下。使用不同目录保留既有采集，只有通过资源指纹和完整性校验的报告才导入[历史摘要](./optimizations/evidence/network-history.json)。

```sh
pnpm perf:network --url https://yuuki.fans/ --profile mobile --flow link --iterations 3 --out outputs/performance/release-after-mobile
pnpm perf:network --url https://yuuki.fans/ --profile desktop --flow all --iterations 3 --out outputs/performance/release-after-desktop
pnpm perf:network --url https://yuuki.fans/ --profile mobile --flow link --from 'https://yuuki.fans/kuwan/?lang=en' --iterations 3 --out outputs/performance/release-after-gallery
pnpm perf:record --id progressive --report outputs/performance/release-after-mobile/network.json --report outputs/performance/release-after-desktop/network.json --report outputs/performance/release-after-gallery/network.json
pnpm perf:progressive --url https://yuuki.fans/cn --cases visual --out outputs/performance/release-quality
```

## 2026-12-27 本机结果

使用 Chrome for Testing 158.0.8127.18 和两个独立的生产构建，同一设备、相同限速，从临时跨站页面点击进入。桌面和手机模拟均取三轮中位数，未在移动 Safari 或手机真机验证。首次手机单轮观察另存于[多版本看板](./network-entry.md#多版本优化历程)。

| 跨页路径 | 旧分片版可操作 | 渐进版可操作 | 渐进版原图提交绘制 |
| --- | ---: | ---: | ---: |
| 桌面首访，20 Mbps、80 ms | 15.35 s | 10.45 s | 13.88 s |
| 桌面复访 | 4.04 s | 4.35 s | 4.93 s |
| 手机模拟首访，8 Mbps、130 ms | 32.58 s | 20.48 s | 31.25 s |
| 手机模拟复访 | 4.05 s | 3.82 s | 4.80 s |

另将手机模拟的网络条件与桌面统一到 20 Mbps、80 ms。渐进版手机模拟首访三轮中位数为 10.45 秒，和桌面相同。8 Mbps 用于慢网压力测试。

桌面首访提前约 4.90 秒。桌面复访慢约 0.31 秒，两版复访模型传输均为 0 B，小样本无法确定是设备波动还是解码等额外开销。旧版没有同口径的原图提交时间戳。桌面与手机模拟的 14 组浏览器场景通过，18 次最终画面对照中，各截图的 RGB 平均绝对误差最高约 0.0494 / 255，任一通道差值大于 8 的像素占比最高约 0.00193%。不能据此断言所有设备上的每个像素都相同。

## 加载路径

1. [构建脚本](../../scripts/pack-textures.mjs) 只改导出的老屋 GLB。保留全部几何、材质索引和场景节点，缩小占用较大的内嵌图片。重定位时逐一校验 bufferView 和 meshopt 数据，完整 PNG 和 JPEG 按原始字节独立打包。原始 GLB 仍保留。
2. 首批 7 组模型共 13 片，合计 **15,552,483 B**。旧版 17 片为 27,418,543 B。另有不阻塞首屏的远景索引 594,640 B，两版相同。首屏继续使用原有的光照、遮雨、室内预热和距离分级。
3. 必需模型解析完成后，低优先级并行下载至多两个原图包，与场景预热重叠。高清解码在初始场景绘制后开始，按帧分摊，先外墙再室内。最终 4 包共 **12,894,628 B**。35 份图像对应 47 个索引，相同字节共用解码结果，材质继续使用原有的色彩空间、UV 和采样方式。
4. [场景运行时](../../src/components/scene/progressive-textures.ts) 为每个纹理新建对象，切换共享材质和远景引用后释放旧纹理。减弱动态效果下也会触发重绘。`fullMs` 记录自导航开始至原图全部挂载后，当前视角首次提交绘制的时间。该指标不测量显示器呈现，也不保证所有离屏纹理都已上传显存。
5. 全流程共 **28,447,111 B**，相对旧分片版多 1,028,568 B，约 3.75%。这是缩略图的代价。上述数字按构建产物计，浏览器报告的传输量另含估算响应头。`pnpm perf:assets` 分别检查 16 MB 首屏和 29 MB 合计预算。

[Unreal Engine](https://dev.epicgames.com/documentation/unreal-engine/texture-streaming-overview-for-unreal-engine?lang=en-US) 和 [Unity](https://docs.unity3d.com/6000.0/Documentation/Manual/TextureStreaming.html) 都按需加载纹理细节。这里用两档资源实现相同的先后顺序，每次进入都会补齐原图，不按视距动态驱逐 mip 层级。复用于其他页面时，先确认其模型包含可独立替换的嵌入式图像，单独测试光照、透明边缘、移动设备内存和最终视角。当前处理范围只有 `architecture.glb`。

## 故障与回退

- 先进入时，木纹和墙面可能暂时偏软。高清图上传时，低端 GPU 可能短暂卡顿。总传输量略有增加，原图驻留时仍需足够显存。
- 接收数据连续停顿 45 秒、HTTP 失败、包长不符、校验或解码失败会自动重试一次。支持 Web Crypto 的安全上下文还会核对地址中的 SHA-256 摘要前缀。再次失败仍可操作，点击「重试加载高清纹理」只补失败的包。没有可替换的材质绑定时，重试会改用原始建筑模型重新加载页面。
- `?progressive=0` 直接用原始建筑 GLB 做画质对照。该开关不复现历史版压缩传输路径，计时对照必须用上个版本的独立构建。浏览器无法使用 DecompressionStream 时沿用完整 GLB。普通开发服务器未注入构建清单，也不会触发渐进加载。
- 页面销毁时取消请求并释放贴图。后续原图加载失败会记为降级，统计时不把失败轮次算作成功样本。

## 复测

先在仓库根目录运行 `pnpm check`、`pnpm build` 和 `pnpm perf:assets`。启动 `pnpm preview --host 127.0.0.1 --port 4175 --strictPort`，然后在另一终端执行以下命令。网络测试独立运行，不与截图或其他压测并行。

```sh
pnpm perf:network --url http://127.0.0.1:4175/ --flow link --iterations 3 --mbps 20 --latency-ms 80
pnpm perf:network --url http://127.0.0.1:4175/ --flow link --profile mobile --iterations 3 --mbps 8 --latency-ms 130
pnpm perf:progressive --url http://127.0.0.1:4175/cn
```

截图脚本使用独立的 Chrome 上下文，比较原始 GLB 和渐进版的步道、庭院、夜景、堂屋。还会拦住所有高清包后快速切换视角、模拟 503、持续失败后手动恢复、同长度字节损坏和无浏览器解压支持。验收条件为 RGB 平均绝对误差不超过 0.1（0 到 255），任一通道差值大于 8 的像素不超过 0.1%。原图字节校验、绑定数量和屏幕截图分别检查数据、替换过程及最终可见效果。

正式发布后使用 `pnpm perf:network --url https://yuuki.fans/ --iterations 3`，检查每轮 `textureStatus`、`fullMs`、`detailMissing`、`detailRetries` 和模型总传输量。再次运行 `pnpm perf:progressive --url https://yuuki.fans/cn` 确认 CDN 实际返回的原图与最终渲染。旧版 `perf:dashboard --measure-after` 仍只识别首次分片压缩发布的固定指纹。
