# LiveGen Demo — 图片 + 声音 → JPG 实况照片 / 短视频（纯浏览器本地生成）

把一张**图片**（或一段视频）加上一段**声音**，在浏览器里**本地**生成一张 **JPG 实况照片**：文件就是一个 `.jpg`，普通看图打开是张高清静态图，内嵌了一段带声 MP4——在支持实况照片的相册和平台里点开会动、会出声。也可以只生成独立的短视频。素材不上传服务器，生成不依赖任何后端。

这是单词芽（DanciYa，[ciyaa.cc](https://ciyaa.cc)）「图片说 / 实况」功能的开源 Demo 版：同一套生成技术已在生产环境跑了一年多。本仓库把它抽成零依赖、可直接抄进任何 Web 软件的最小实现，供其他项目借鉴。

## 先说清：什么是「JPG 实况照片」

它**不是 GIF**（无声、256 色、体积大），也**不是**苹果相册那种 HEIC+MOV 双文件。它是安卓生态的 **Motion Photo** 格式（Google/三星/小米等手机拍照的「动态照片」就是它）：

```
┌──────────────────────────────────────────────────────────┐
│  FFD8 … 一张完整的 JPEG（封面，1080×1440，质量 0.92）        │
│    ├─ APP1 段：XMP 元数据                                   │
│    │    GCamera:MicroVideo="1"                             │
│    │    GCamera:MicroVideoOffset="<MP4 字节数>"             │
│    │    Container 目录：Primary=image/jpeg                  │
│    │                     MotionPhoto=video/mp4             │
│  … FFD9（JPEG 到此结束，普通看图软件只读到这里）               │
│  MP4 数据（带声短片，与封面同一画面在动）                     │
└──────────────────────────────────────────────────────────┘
```

- 普通软件（微信发图、看图器、浏览器 `<img>`）把它当一张 JPG 显示——**天然就是「原创图片」**，不是搬运别人的图。
- Google 相册、主流安卓相册、以及支持安卓实况照片上传的平台，能识别 XMP 标记并播放内嵌的 MP4。
- 因为本质是 JPG，**发帖附图时可以像普通图片一样上传**；平台支持实况就动起来，不支持就是一张高清图，不会失败。

## 需求分析

| # | 需求 | 本 Demo 的解法 |
|---|------|----------------|
| 1 | 一张静态图要「动起来、能出声」 | Canvas 帧动画（Ken Burns 缓慢推近 + 波形揭示）录成带声 MP4，时长 = 人声时长 |
| 2 | 成品要是 JPG 实况照片，不是 GIF | Motion Photo 组装：全分辨率 JPEG 封面 + XMP 标记 + MP4 拼到文件尾（`assembleMotionPhoto`） |
| 3 | 静态图必须清晰 | 封面**始终**按设计分辨率 1080×1440、JPEG 质量 0.92 出图，与内嵌视频的档位无关 |
| 4 | 也能单独发视频 | 同一管线直接导出 MP4/WebM（`exportVideo`），调用方用选项决定发实况还是发视频 |
| 5 | 其他软件能借鉴复用 | 核心抽成单个 ES Module `src/livegen.js`，无框架、无构建、无依赖 |

## 快速开始

```bash
git clone https://github.com/core-cz/livegen-demo.git
cd livegen-demo
python3 -m http.server 8000
# 打开 http://127.0.0.1:8000/
```

点「用示例图」+「用示例音调」即可免授权体验全流程（示例图是画布画的、示例音是 WebAudio 合成的三音铃）。也可以选自己的图片/视频、录一段音或选一个音频文件。生成实况照片后，页面里有「▶ 播放内嵌的实况视频」——它把 MP4 从 JPG 里拆出来播放，证明视频真的在文件里面。

> `file://` 直接打开时浏览器会限制部分能力，请用任意静态服务器打开。部署到 GitHub Pages / Cloudflare Pages 等静态托管即可在线使用。本仓库的在线版：<https://core-cz.github.io/livegen-demo/>

## 架构：一条管线，两种成品

```
                 ┌────────────────────────────────────────────┐
  图片/视频 ────► │  createScene()  帧函数 paint(ctx, t01, peaks) │
  标题/正文 ────► │  背景 cover-crop + Ken Burns 推近            │
                 │  暗罩保文字可读 · 标题/正文 · 波形揭示 · 进度线 │
                 └──────┬──────────────────────┬──────────────┘
                        │ paint(0) 全分辨率      │ 实时绘制
                        ▼                      ▼
                 JPEG 封面 1080×1440     canvas.captureStream(30)
                 (质量 0.92)                    ＋
                        │                 WebAudio 混音总线
                        │                 (人声 / 背景原声 / BGM)
                        │                      ▼
                        │                 MediaRecorder
                        │                 (分档码率，见下)
                        ▼                      ▼
                 assembleMotionPhoto ◄── MP4 ──┘
                 (插 XMP APP1 段 + 文件尾拼 MP4)
                        ▼
                 成品自检（音量 RMS / 时长 / 体积）
                 不合格 = 抛错，绝不假成功
                        ▼
              📸 xxx.jpg 实况照片   或   🎬 xxx.mp4 视频
```

### 核心设计：帧函数纯函数化

整个画面只由归一化进度 `t01 ∈ [0,1]` 决定（设计画布 1080×1440，导出时缩放）：

- **封面** = `paint(0)` 全分辨率出图；**视频** = 录制时逐帧 `paint(t)`。
- 一次设计、两处复用，封面和视频第一帧天然一致。
- 选图的当刻就拍下封面帧存好，列表预览直接用它，不等视频元素加载首帧。

### 混音：三种声音模式

背景是视频时，它自带的声音经 `createMediaElementSource` 接进 WebAudio 图（接管后声音只存在于图内，原元素放开静音也不会外放）：

| 模式 | 人声增益 | 背景原声增益 | 典型场景 |
|------|---------|-------------|----------|
| `voice` 仅人声 | 1 | 0（元素静音播放） | 背景视频只是画面 |
| `mix` 混合 | 1 | **0.55** 垫底 | 环境声烘托氛围 |
| `bed` 视频原声 | 0 | 1 | 纯风景/现场声 |

人声是解码后的 `AudioBuffer`，与录制器同一时刻启动，录到人声播完为止，再多留 350ms 尾帧定格。

### 清晰度与码率：分三档

| 档位 | 内嵌视频尺寸 | 视频码率 | 音频码率 | 用途 |
|------|------------|---------|---------|------|
| `live` | 480×640 | 700k | 64k | 聊天/扫码秒开（单词芽生产档） |
| `hd`（默认） | 720×960 | 1.6M | 64k | 发帖附图，清晰与体积平衡 |
| `uhd` | 1080×1440 | 3M | 64k | 对画质敏感的场景 |

这类画面近乎静态，码率再高大多是浪费——单词芽生产环境实测：1.4M 时 3 秒成品约 470 KB 在微信里扫码发卡，降到 700k 后约 30–140 KB 秒开、画质无可感损失。**注意封面不受档位影响，永远 1080×1440**——用户第一眼看到的静态图始终是高清的。

## 接入你的软件

复制 `src/livegen.js` 即可（ES Module，零依赖）：

```js
import { createScene, exportLivePhoto, exportVideo } from './src/livegen.js';

const scene = createScene({
  media: { kind: 'image', el: imgElement },   // 或 { kind:'video', el: videoElement }，或 null
  title: 'apple',
  text: 'a round fruit — 苹果',
  brand: '你的品牌',
});

// 📸 JPG 实况照片：voice 是 decodeAudioData 得到的 AudioBuffer
const photo = await exportLivePhoto({
  scene, voice,
  bed: { el: videoElement, mode: 'mix' },     // 可选：背景视频原声的混法
  size: 'hd',
  onProgress: (p) => console.log(p + '%'),
});
// photo.blob 就是 .jpg 文件（type image/jpeg），直接当图片上传即可
// photo.jpegSize / photo.mp4Size 是封面与内嵌视频各自的字节数

// 🎬 或者只要视频：
const video = await exportVideo({ scene, voice, size: 'hd' });

// 拆解一个实况照片（预览/校验/二次处理）：
import { parseLivePhoto } from './src/livegen.js';
const { jpeg, mp4, offset } = await parseLivePhoto(photo.blob);
```

API 一览（详见源码注释）：

- `createScene({ media, title, text, brand, glyph })` → `{ paint(ctx, t01, peaks), design }`
- `exportLivePhoto({ scene, voice, bed, size, onProgress, audioCtx })` → `{ blob, type:'image/jpeg', duration, jpegSize, mp4Size }`；浏览器只能录 WebM 时抛 `reason:'need-mp4'`
- `exportVideo({ scene, voice, bed, size, onProgress, audioCtx })` → `{ blob, type, duration, peaks }`；自检失败抛 `Error`，`err.reason` 为 `silent` / `short` / `tiny` / `unsupported` / `voice-empty`
- `assembleMotionPhoto(jpegBlob, mp4Blob)` / `parseLivePhoto(blob)` → Motion Photo 的组装与拆解
- `computePeaks(audioBuffer, n=34)` → 波形峰值数组
- `pickMime()` / `canRecordLocally()` → 能力探测
- 辅助：`loadImageFile` / `loadVideoFile` / `decodeAudioFile` / `recordMic` / `synthDemoVoice`

## 最佳实践清单（生产经验）

1. **本地优先，服务器只兜底。** 本地能录就本地录：零上传、零等待、隐私好。兜底只留给本地真录不了的环境（典型：微信内置浏览器没有 MediaRecorder；只能录 WebM 的浏览器录不出实况照片要的 MP4）。兜底做法（生产版在用）：客户端把场景拆成三层图传给服务器 ffmpeg 合成——卡面 JPG（paint(0) 全图）、透明 overlay PNG（不含背景层）、波形 PNG，再加原始媒体文件二进制打包（自定义长度前缀帧格式，避免 base64 膨胀 33%），服务器按同样码率档输出 H.264/AAC MP4，再走同一套 Motion Photo 组装。
2. **MIME 要协商，不要写死。** 顺序：`video/mp4;codecs=avc1…,mp4a…` → `video/mp4` → `video/webm;codecs=vp9,opus` → `video/webm`，逐个 `MediaRecorder.isTypeSupported` 试。注意协商成功不等于编码真用了它：本机 Chrome 接受 MP4 协商后实际写入的是 VP9+Opus 的 MP4 容器——严格播放器（老 Safari）未必能解，这也是兜底要输出标准 H.264/AAC 的原因。
3. **成品必须自检，杜绝假成功。** 三道线：Analyser 实测峰值 RMS ≥ 0.015（防静音片）、实际录制时长 ≥ 期望 70%（防录一半）、blob ≥ 8 KB（防空文件）。任一不过就抛错走兜底/报错。实况照片组装后再验一次：文件头是 FFD8、XMP 里能读回偏移、偏移处是 MP4 的 ftyp——本仓库 e2e 就是这么验的。
4. **封面与视频分开定规格。** 封面是用户第一眼看到的图，永远全分辨率高质量（1080×1440 / q0.92）；视频只是「点开之后动起来的部分」，按场景选档。小图档（480 宽）是真实世界实况照片的常见视频尺寸，更大的视频会让部分安卓相册警告甚至丢音轨。
5. **波形先算后画。** 峰值从音频数据一次性算好（34 根柱），帧函数只负责按进度揭示——绘制保持纯函数，录制时不再碰音频分析（Analyser 只用于自检）。
6. **录制时钟双保险。** 主时钟用 `AudioContext.currentTime`，同时用墙钟兜底推进画面；等待人声结束也要有超时（时长 + 4 秒），避免个别环境下 `onended` 不触发把生成挂死。
7. **资源收尾要干净。** 无论成功失败：停录制器、停音源、断开临时增益节点、背景视频暂停并恢复静音——这类生成往往在 SPA 里反复触发，漏一次就多一个在播的隐藏元素。
8. **实况照片当「原创图」用时的小心机。** 每张图的画面由你的场景实时绘制（标题、正文、波形都不同），封面与视频都是本机原创渲染，不存在搬运图源；同一素材多次生成也会因文案/排版不同而不同。

## 文件结构

```
index.html               演示页（选图/选声/生成/预览/下载，可拆出内嵌视频播放）
src/livegen.js           核心库：场景帧函数 + 视频导出 + 实况照片组装/拆解 + 混音 + 自检
test/e2e.py              无头 Chrome 端到端：示例图+示例音 → 实况照片字节级断言 + 视频出片断言
test/sample-livephoto.jpg  e2e 实测样本（可直接下载验证：看图软件打开是 JPG，
                         按 XMP 偏移切出的后半段是可播放的 MP4）
```

## 验证状态（2026-11-29 实测）

- 端到端（无头 Chrome）：实况照片 289,812 字节 = 封面 JPG 90,436（1080×1440）+ XMP 段 + 内嵌 MP4 198,294（720×960）；文件头 `FFD8`、XMP 可读回 `MicroVideoOffset=198294`、偏移处为 MP4 `ftyp`。
- 离线复核（与生成代码无关的第三方工具）：PIL 把整个文件当 JPEG 正常打开（1080×1440）；按偏移切出的 MP4 经 ffprobe 确认音视频双流，音量 mean −20.8 dB / max −5.9 dB（有声、不爆音）。
- 独立视频导出同轮通过：MP4、248,228 字节、时长 2.4 秒（hd 档）。
- 复跑：`python3 test/e2e.py`（需本机 Chrome + websocket-client，仅为测试脚本依赖，库本身零依赖）。

## License

MIT
