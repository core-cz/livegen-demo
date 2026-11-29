# LiveGen Demo — 图片 + 声音 → 动图 / 短视频（纯浏览器本地生成）

把一张**图片**（或一段视频）加上一段**声音**，在浏览器里**本地**生成「能动、能出声」的实况短片，或一张动图 GIF。素材不上传服务器，生成不依赖任何后端。

这是单词芽（DanciYa，[ciyaa.cc](https://ciyaa.cc)）「图片说 / 实况」功能的开源 Demo 版：同一套技术已在生产环境跑了一年多，每天被真实用户在手机上使用。本仓库把它抽成零依赖、可直接抄进任何 Web 软件的最小实现，供其他项目借鉴。

## 需求分析

原始需求拆开是四件事：

| # | 需求 | 本 Demo 的解法 |
|---|------|----------------|
| 1 | 一张静态图要「动起来」 | Canvas 帧动画：Ken Burns 缓慢推近 + 波形揭示 + 进度线，画面是进度 `t01` 的纯函数 |
| 2 | 动的同时要「出声」 | WebAudio 把人声（录音/音频文件/TTS 结果）混进录制流，视频时长 = 人声时长 |
| 3 | 两种成品：动图与视频 | 同一帧函数两个导出器：GIF 编码器（无声、兼容最好）/ MediaRecorder（带声、体积小） |
| 4 | 其他软件能借鉴复用 | 核心抽成单个 ES Module `src/livegen.js`（+ 一个 GIF 编码器），无框架、无构建、无依赖 |

顺带回答一个常见疑问：**网页生成不了苹果相册那种原生实况照片文件**（那是相机系统的专有格式）。但在分享场景里，用户要的其实是「图会动、能出声」——短视频就是它的等价物，而且是标准文件、哪里都能播。本 Demo 的视频导出即按此思路。

## 快速开始

```bash
git clone https://github.com/core-cz/livegen-demo.git
cd livegen-demo
python3 -m http.server 8000
# 打开 http://127.0.0.1:8000/
```

点「用示例图」+「用示例音调」即可免授权体验全流程（示例图是画布画的、示例音是 WebAudio 合成的三音铃）。也可以选自己的图片/视频、录一段音或选一个音频文件。

> 注意：`file://` 直接打开时浏览器会限制部分能力，请用任意静态服务器打开。部署到 GitHub Pages / Cloudflare Pages 等静态托管即可在线使用。

## 架构：一条管线，两个导出器

```
                 ┌────────────────────────────────────────────┐
  图片/视频 ────► │  createScene()  帧函数 paint(ctx, t01, peaks) │
  标题/正文 ────► │  背景 cover-crop + Ken Burns 推近            │
                 │  暗罩保文字可读 · 标题/正文 · 波形揭示 · 进度线 │
                 └──────┬──────────────────────┬──────────────┘
                        │ 逐帧采样              │ 实时绘制
                        ▼                      ▼
                 GIF 编码器              canvas.captureStream(30)
                 (src/gif-encoder.js)          ＋
                 256 色全局调色板         WebAudio 混音总线
                 GIF89a + LZW            (人声 / 背景原声 / BGM)
                        │                      ▼
                        ▼                 MediaRecorder
                   动图 .gif            (700k 视频 / 64k 音频)
                        │                      ▼
                        └──────► 成品自检（音量 RMS / 时长 / 体积）
                                   不合格 = 抛错，绝不假成功
```

### 核心设计：帧函数纯函数化

整个画面只由归一化进度 `t01 ∈ [0,1]` 决定（设计画布 1080×1440，导出时缩放）：

- **静态封面** = `paint(0)`；**视频** = 录制时逐帧 `paint(t)`；**GIF** = 离线采样 `paint(t)`。
- 一次设计、三处复用，预览和成品天然一致。
- 生成/选图的当刻就调 `paint(0)` 拍下**封面帧**存好，列表预览直接用它，不等视频元素加载首帧。

### 混音：三种声音模式

背景是视频时，它自带的声音经 `createMediaElementSource` 接进 WebAudio 图（接管后声音只存在于图内，原元素放开静音也不会外放）：

| 模式 | 人声增益 | 背景原声增益 | 典型场景 |
|------|---------|-------------|----------|
| `voice` 仅人声 | 1 | 0（元素静音播放） | 背景视频只是画面 |
| `mix` 混合 | 1 | **0.55** 垫底 | 环境声烘托氛围 |
| `bed` 视频原声 | 0 | 1 | 纯风景/现场声 |

人声是解码后的 `AudioBuffer`，与录制器同一时刻启动（`t0 = ctx.currentTime + 0.06`），录到人声播完为止，再多留 350ms 尾帧定格。

### 码率档：700k / 64k 是实测出来的

这类画面近乎静态，1.4 Mbps 纯属浪费：3 秒成品约 470 KB，在微信里扫码打开明显发卡。统一降到 **视频 700 kbps / 音频 64 kbps** 后，3 秒约 30–140 KB，扫码秒开，画质无可感损失。本仓库 `test/sample.mp4` 即为实测样本（2.4 秒人声，480×640，实际平均约 394 kbps——编码器对静态画面不会硬凑满额定码率）。

## 接入你的软件

复制 `src/` 两个文件即可（ES Module，无依赖）：

```js
import { createScene, exportVideo, exportGif, computePeaks } from './src/livegen.js';

const scene = createScene({
  media: { kind: 'image', el: imgElement },   // 或 { kind:'video', el: videoElement }，或 null
  title: 'apple',
  text: 'a round fruit — 苹果',
  brand: '你的品牌',
});

// 带声音的短视频：voice 是 decodeAudioData 得到的 AudioBuffer
const { blob, type, duration } = await exportVideo({
  scene, voice,
  bed: { el: videoElement, mode: 'mix' },     // 可选：背景视频原声的混法
  size: 'live',                               // 'live' 480×640 | 'hd' 720×960
  onProgress: (p) => console.log(p + '%'),
});

// 无声动图：时长与波形可借用人声，让 GIF 与视频版节奏一致
const gifBlob = await exportGif({
  scene, duration: voice.duration, peaks: computePeaks(voice), fps: 12,
});
```

API 一览（详见源码注释）：

- `createScene({ media, title, text, brand, glyph })` → `{ paint(ctx, t01, peaks), design }`
- `exportVideo({ scene, voice, bed, size, onProgress, audioCtx })` → `{ blob, type, duration, peaks }`；自检失败抛 `Error`，`err.reason` 为 `silent` / `short` / `tiny` / `unsupported` / `voice-empty`
- `exportGif({ scene, duration, fps, size, peaks, onProgress })` → `Blob(image/gif)`
- `computePeaks(audioBuffer, n=34)` → 波形峰值数组
- `pickMime()` / `canRecordLocally()` → 能力探测
- 辅助：`loadImageFile` / `loadVideoFile` / `decodeAudioFile` / `recordMic` / `synthDemoVoice`

## 最佳实践清单（生产经验）

1. **本地优先，服务器只兜底。** 本地能录就本地录：零上传、零等待、隐私好。兜底只留给本地真录不了的环境（典型：微信内置浏览器没有 MediaRecorder）。兜底协议（生产版在用）：客户端把场景拆成三层图传给服务器 ffmpeg 合成——卡面 JPG（paint(0) 全图）、透明 overlay PNG（不含背景层的同款绘制）、波形 PNG，再加原始媒体文件二进制打包（自定义长度前缀帧格式，避免 base64 膨胀 33%），服务器按同样码率档输出 H.264/AAC MP4。
2. **MIME 要协商，不要写死。** 顺序：`video/mp4;codecs=avc1…,mp4a…` → `video/mp4` → `video/webm;codecs=vp9,opus` → `video/webm`，逐个 `MediaRecorder.isTypeSupported` 试。注意协商成功不等于编码真用了它：本机 Chrome 接受 MP4 协商后实际写入的是 VP9+Opus 的 MP4 容器——严格播放器（老 Safari/微信）未必能解，这正是兜底要输出标准 H.264/AAC 的原因。
3. **成品必须自检，杜绝假成功。** 三道线：Analyser 实测峰值 RMS ≥ 0.015（防静音片）、实际录制时长 ≥ 期望 70%（防录一半）、blob ≥ 8 KB（防空文件）。任一不过就抛错走兜底/报错，绝不把坏文件当成功交付。
4. **实况档用短边 480。** 480×640 是真实世界实况照片导出的常见尺寸；更大的视频会让部分安卓相册警告甚至丢音轨。高清需求再开 720×960。
5. **GIF 只适合小而短。** 本 Demo 的示例 GIF（2.4 秒、12fps、480×640、照片级内容）约 1.2 MB，是同内容视频的近 9 倍。GIF 的定位是「无声、到处能贴」的兼容兜底；正片请用视频。GIF 编码器用一张跨帧全局 256 色调色板（5-bit 直方图人气法），全彩渐变这类超 256 色的内容会有可见量化，属 GIF 格式固有限制。
6. **波形先算后画。** 峰值从音频数据一次性算好（34 根柱），帧函数只负责按进度揭示——绘制保持纯函数，录制时不再碰音频分析（Analyser 只用于自检）。
7. **录制时钟双保险。** 主时钟用 `AudioContext.currentTime`，同时用墙钟兜底推进画面；等待人声结束也要有超时（时长 + 4 秒），避免个别环境下 `onended` 不触发把生成挂死。
8. **资源收尾要干净。** 无论成功失败：停录制器、停音源、断开临时增益节点、背景视频暂停并恢复静音——这类生成往往在 SPA 里反复触发，漏一次就多一个在播的隐藏元素。

## 文件结构

```
index.html            演示页（选图/选声/生成/预览/下载）
src/livegen.js        核心库：场景帧函数 + 视频/GIF 导出 + 混音 + 自检
src/gif-encoder.js    零依赖 GIF89a 编码器（全局调色板 + LZW）
test/gif-test.mjs     编码器结构自检（魔数/尾标记/循环扩展）
test/exact-test.mjs   编码器像素级往返验证（≤256 色随机图，含字典溢出清表路径）
test/e2e.py           无头 Chrome 端到端：示例图+示例音 → GIF 魔数与视频出片断言
test/sample.mp4       e2e 实测样本（VP9+Opus in MP4，480×640，2.7s）
```

## 验证状态（2026-11-29 实测）

- GIF 编码器：20,736 像素逐像素往返一致（含 LZW 字典 4096 溢出清表路径）。
- 端到端（无头 Chrome）：GIF 头 `GIF89a`、1,189,827 字节；视频 MP4 480×640、134,482 字节、时长 2.73s（2.4s 人声 + 尾帧），ffprobe 确认音视频双流，音量 mean −20.8 dB / max −5.9 dB（有声、不爆音）。
- 复跑：`python3 test/e2e.py`（需本机 Chrome + websocket-client，仅为测试脚本依赖，库本身零依赖）。

## License

MIT
