# DEVELOPMENT.md — LiveGen Demo 开发文档（交接手册）

> 本文档是本仓库的**开发交接文档**：第三方 AI（或新接手的开发者）拿着这一份，应能立刻理解系统全貌、改任何一个功能、并按规矩发版。
> **铁律（2026-12-06 负责人定，长期有效）：每发布一版，代码与本文档同批更新、同批同步仓库，不许只改代码不写文档。** 改了功能逻辑 → 更新 §3；改了规格/数据格式 → 更新 §4；踩了新坑 → 记 §6；发版 → 在 §7 追加一条（改了什么、为什么、验证结果、commit）。
> 面向使用者的介绍在 `README.md`；本文档面向开发者，两者不要混写。

---

## 1. 系统全貌

**定位**：把单词芽（DanciYa，ciyaa.cc）「图片说 / 实况」的生成能力抽成的**独立开源 Demo**，供其他软件借鉴接入。输入一张图片（或一段视频）+ 一段声音，**纯浏览器本地**生成：

- **JPG 实况照片**（安卓 Motion Photo）：一个 `.jpg` 文件，普通看图是 1080×1440 高清静态图，内嵌一段带声 MP4，支持实况的安卓相册/平台点开会动会出声；
- 或一条**独立短视频**（MP4/WebM）。

**硬性边界（负责人定版，不许突破）**：

- 成品只要 JPG 实况照片，**不要 GIF**（GIF 编码器已删除，不要加回来）；
- 生成**纯本地**（Canvas + WebAudio + MediaRecorder），**不依赖任何服务器**——尤其不许依赖上海服务器或其他后端；服务器兜底只是 README 里记录的生产版协议说明，本仓**不含**任何服务端代码；
- 实况打包必须用生产版打包器（§4.2），**绝不许简化**。

**功能清单**：

| 功能 | 入口 |
|---|---|
| 场景渲染（背景 cover-crop + Ken Burns 推近 + 暗罩 + 标题/正文 + 波形揭示 + 进度线） | `createScene()` |
| 短视频导出（混音 + 分档码率 + 成品自检） | `exportVideo()` |
| JPG 实况照片导出（全分辨率封面 + 生产版打包） | `exportLivePhoto()` |
| 实况照片拆解（读回内嵌 MP4，供预览/校验） | `parseLivePhoto()` |
| 打包器本体（已有 JPEG+MP4 时单独用） | `buildMotionPhoto()`（`src/motion-photo.js`） |
| 素材辅助（图片/视频文件加载、音频解码、麦克风录音、示例音合成） | `loadImageFile` / `loadVideoFile` / `decodeAudioFile` / `recordMic` / `synthDemoVoice` |
| 演示页（选素材→生成→预览→下载→拆出内嵌视频播放） | `index.html` |

**运行形态**：纯静态站点，零依赖、零构建、无框架、无后端。ES Module 直接由浏览器加载。托管在 GitHub Pages：https://core-cz.github.io/livegen-demo/ 。仓库：https://github.com/core-cz/livegen-demo （公开，MIT）。

**来源**：核心两文件逐行对应单词芽生产代码——`src/livegen.js` 是生产「图片说」生成管线的最小抽取；`src/motion-photo.js` 是单词芽 **web-76** 生产打包器的逐行移植（生产原版在单词芽主仓 `app.js`，注释 + 全部 `mp*` 函数 + `buildMotionPhoto`，移植有疑问时回读原版比对）。

---

## 2. 架构与文件地图

```
index.html                  演示页（UI + 全部按钮逻辑 + e2e 钩子 window.__livegen）
src/livegen.js     (420 行) 核心库：场景帧函数 / 混音 / 视频导出 / 实况组装与拆解 / 自检 / 素材辅助
src/motion-photo.js(402 行) 实况打包器：纯字节操作（无 DOM、无依赖，浏览器与 Node 均可跑）
test/e2e.py         (90 行) 无头 Chrome 端到端断言（见 §5.3）
test/sample-livephoto.jpg   e2e 产出的实况样本（入库，供离线 ffprobe/PIL 复核与人工下载验证）
README.md                   使用者文档（原理、接入示例、最佳实践清单）
DEVELOPMENT.md              本文档
LICENSE                     MIT
```

### 2.1 `src/livegen.js` 模块地图（按源码顺序）

| 区块 | 导出/函数 | 干什么 |
|---|---|---|
| 常量 | `SIZES` / `BITRATE` / `DESIGN` / `MIME_CANDIDATES` | 三档尺寸与码率、设计画布 1080×1440、MIME 协商顺序（§4.1） |
| 能力探测 | `pickMime()` / `canRecordLocally()` | 按序试 `MediaRecorder.isTypeSupported`；检查 MediaRecorder/captureStream/AudioContext 是否齐备 |
| 波形 | `computePeaks(buffer, n=34)` | 从 AudioBuffer 一次性算 34 根峰值柱（每柱步进采样取最大、×1.15 钳到 1）；帧函数只揭示不重算 |
| 场景 | `createScene({media,title,text,brand,glyph})` → `{paint, design}` | 返回纯函数 `paint(ctx,t01,peaks)`；内部 `drawBackground`（cover-crop + Ken Burns 1.04→1.11 推近；无素材时绿渐变+装饰圆+glyph 大字）、`wrap`（按像素宽折行、限行数） |
| 视频导出 | `exportVideo({...})` | 整条录制管线 + 自检，见 §3.3 |
| 实况 | `buildMotionPhoto`（转出自 motion-photo.js）、`parseLivePhoto(blob)`、`exportLivePhoto({...})` | 见 §3.4 / §3.5 |
| 辅助 | `loadImageFile` / `loadVideoFile` / `decodeAudioFile` / `recordMic` / `synthDemoVoice` | 文件→元素/ AudioBuffer；录麦（MediaRecorder 录后 decode）；离线合成三音铃（C5/E5/G5、2.4s）供免授权体验 |

### 2.2 `src/motion-photo.js` 模块地图（按源码顺序，全部内部函数前缀 `mp`）

| 区块 | 函数 | 干什么 |
|---|---|---|
| 字节工具 | `mpConcat` / `mpFourcc` / `mpU32` / `mpReadBoxes` / `mpWalkBoxes` / `mpShiftChunks` | 拼接、fourcc、MP4 box 遍历（处理 64 位 largesize 与 size=0）、注入后修正 stco/co64 块偏移 |
| ftyp 规范化 | `mpSampleEntryTag` / `mpWriteFtyp` / `mpCanonicalFtyp` | 从 stsd 读真实编码 tag（avc1/hvc1/vp09…）；把 ftyp 重建为 32 字节 `isom` 主品牌 + minor 0x200 + 兼容品牌 `isom/iso2/<编码>/mp41`；变长时平移后续数据并修 chunk 偏移；已合规（32B 且含 isom+mp41/mp42）则原样返回 |
| udta/meta 注入 | `MP_UDTA_KEYS` / `mpBuildMeta` / `mpInjectUdta` | 在 moov 内建/替换 `udta>meta(mdta)`：hdlr + keys（7 个键：DreaminaMetaInfo/Hw/LvMetaInfo/bitrate/maxrate/te_is_reencode/encoder）+ ilst（值依次 `{}`,`1`,**oplus JSON**,`6000000`,`30000000`,`1`,`Lavf59.37.100`）；已有自家 meta 则跳过；moov 变长且 mdat 在其后时修 chunk 偏移 |
| oplus JSON | `mpOplusVideoId`（随机 UUID 形态）/ `mpOplusMetaJson(videoId)` | 厂商元数据 JSON（`capabilityName:"live_photo_export"`、`oplustag:8388608` 等，字段全表照抄生产版，**不要增删字段**）；同一份 JSON 同时进 EXIF 与视频 LvMetaInfo，两处必须一致 |
| EXIF 构建 | `mpPackIfd` / `mpBuildAndroidExif(w,h,metaJson)` | 大端 TIFF：IFD0 只放宽(0x0100)/高(0x0101)/方向(0x0112=1)/ExifIFD 指针(0x8769)——**不写 Make/Model**；ExifIFD 放 LightSource(0x9208=0) 与 UserComment(0x9286，`ASCII\0\0\0` 前缀 + oplus JSON) |
| JPEG 段手术 | `mpJpegSize`（扫 SOF 取宽高）/ `mpSegments` / `mpIsExifApp1`·`mpIsXmpApp1`·`mpIsMpfApp2` / `mpStripMeta` / `mpAppSegment` / `mpJpegForAndroid` / `mpInsertAppAfterExif` / `mpLastAppAnyEnd` / `mpInsertApp2` / `mpBuildMpf` | 剥掉原图已有的 Exif/XMP/MPF/COM 段后重组；插入顺序见 §4.2；MPF 为单个 Primary 条目（MPF 版本 `0100`、条目数 1、数据含主图总长） |
| XMP 包 | `MP_XMP_HEADER` / `mpXmpPacket(tsUs, videoLen)` | 标准 XMP 头 + RDF：GCamera:MotionPhoto=1、时间戳（调用方传 1500000）、OpCamera:MotionPhotoOwner="VESDK"、OLivePhotoVersion="2"、VideoLength、Container 目录（Primary + MotionPhoto 两条，MotionPhoto 带 Item:Length=视频字节数） |
| 总装 | `buildMotionPhoto(jpegBuf, mp4Buf)` → `{bytes, videoLen, primaryLen}` | 顺序：生成 videoId 与 JSON → `mpInjectUdta` → `mpCanonicalFtyp` → JPEG 换 EXIF → EXIF 后插 XMP → 末尾 APP 区插 MPF（长度需先算：`jpegLen = 当前长 + 4 + 70`）→ 文件尾紧贴拼视频（EOI 后**零填充**即视频从 EOI 次字节开始，无额外 padding 字节） |

### 2.3 `index.html` 结构

单文件演示页：三张卡片（1·背景 / 2·声音 / 3·生成）+ 状态行 `#status` + 结果区 `#result` + 元信息 `#meta`；底部 `<script type="module">` import 核心库并绑全部控件；末尾挂 `window.__livegen` 自动化钩子（§3.6）。样式为内联 CSS，无外部资源。

### 2.4 `test/e2e.py` 结构（两层，见 §5.3）

起本地 `http.server`（端口 18233）+ 无头 Chrome（CDP，随机端口 9700–9950、临时 profile 在 `/tmp/rig/`，带 fake 媒体设备参数供麦克风点测）→ 打开演示页等 `window.__livegen` 出现 → **第一层**对演示页控件逐个真实点击实测（§5.3 清单）→ **第二层**调 `sample('livephoto')` 与 `sample('video')` 做字节级断言 → 把页面里生成的实况照片回取落盘 `test/sample-livephoto.jpg` → 打印 `E2E-OK`。

---

## 3. 功能逻辑（按钮级）

### 3.1 演示页控件逐个说明

| 控件（id） | 点下去发生什么 | 校验 / 异常分支 |
|---|---|---|
| 文件框 `#bgfile`（accept image/*,video/*） | 按 MIME 分流：video→`loadVideoFile`（建 video 元素，muted/loop/playsInline/preload=auto，等 loadedmetadata）；否则 `loadImageFile`（Image onload）。结果存全局 `media={kind,el,url}`，`#bg-name` 显示「文件名（kind）」 | 未选文件直接返回；加载失败 Promise reject（页面未兜底，控制台报错——已知小缺口，见 §6） |
| 「用示例图」`#sample-bg` | `makeSampleImage()`：离线 Canvas 1080×1440 画橙渐变 + 🍎 大字 → toBlob(PNG) → Image，存为 media；`#bg-name` 显示「示例图（画布绘制）」 | 无需任何授权 |
| 标题 `#title` / 正文 `#text`（文本框） | 不单独生效；每次生成时 `scene()` 现读两框值传 `createScene`（brand 固定 `'LiveGen'`） | 无长度校验；paint 内 `wrap` 按 952px 宽折行（标题最多 2 行、正文最多 3 行，超出行被截断） |
| 「🎙 开始录音」`#mic`（切换钮） | 首点：`recordMic(ac).start()` 申请麦克风（getUserMedia audio）→ MediaRecorder 录制，钮变「⏹ 停止录音」；再点：`stop()` 停轨、拼 blob、decode 成 AudioBuffer 存 `voice`，`#voice-name` 显示时长 | 拒绝授权时 start() 抛错、钮文案已切换但 recorder 已建——需再点一次才停（已知小缺口，见 §6） |
| 文件框 `#voicefile`（accept audio/*） | `decodeAudioFile(ac,file)` 解码存 `voice`，`#voice-name` 显示文件名与时长 | 解码失败抛错未兜底（同上） |
| 「用示例音调」`#sample-voice` | `synthDemoVoice()` 离线合成 2.4 秒三音铃存 `voice`，免授权 | — |
| 混音下拉 `#bedmode`（voice/mix/bed） | 仅当背景是视频时生效，生成时以 `{el, mode}` 传给导出函数；三模式增益见 §4.3 | 背景是图片/无背景时该下拉被忽略（bed 传 null） |
| 档位下拉 `#size`（live/hd/uhd） | 生成时传 `size`；只影响内嵌/导出视频的尺寸与码率，**不影响封面** | 非法值在库内回落 live 档（`SIZES[size] \|\| SIZES.live`） |
| 「📸 生成 JPG 实况照片」`#gen-live` | 走 §3.4 全流程；状态行实时显示进度 %；成功后 `showResult` 展示封面图 + 「▶ 播放内嵌的实况视频」钮 + 下载链接（文件名 `livegen-livephoto.jpg`），`#meta` 显示总大小=封面+视频的字节分解 | 无 voice → 状态行提示「先选一段声音」并返回，不抛错；失败 → 状态行显示 `❌ …（reason=…）`，异常被按钮处理器吞掉（`.catch(()=>{})`）防未处理 rejection |
| 「🎬 生成视频」`#gen-video` | 走 §3.3；成功展示可播放 video 元素 + 下载链接（`livegen.mp4`；blob 为 webm 时改名 `livegen.webm`），`#meta` 显示类型/大小/时长/档位 | 同上；失败提示额外带「生产环境此时会走服务器兜底」字样（仅文案，本仓无兜底实现） |
| 「▶ 播放内嵌的实况视频」（结果区动态生成） | `parseLivePhoto(blob)` 按 XMP 长度从文件尾切出 MP4 → 生成 video 元素替换按钮本身，自动播放循环 | 切不出（mp4 为 null）→ 状态行提示「这个文件里没有解析出内嵌视频」 |
| 「⬇ 下载成品」（结果区动态生成） | 浏览器下载当前 blob（object URL） | object URL 未做 revoke（页面级小泄漏，已知，见 §6） |

页面级状态：全局只有一个共享 `AudioContext`（`ac`，页面加载即建）；`media`/`voice`/`recorder` 为模块级变量，无持久化，刷新即清。

### 3.2 场景帧函数 `paint(ctx, t01, peaks)` 绘制顺序（设计坐标 1080×1440）

1. 背景：有素材按 cover-crop 居中裁切 + Ken Burns 缩放 `1.04+0.07·t`；无素材绿渐变（#0b3d2e→#1a7a4a）+ 三个半透明装饰圆 + glyph（默认 🎙，300px）居中；
2. 暗罩：顶部 300px 黑渐变（.42→0）、底部 680px 黑渐变（0→.62），保文字可读；
3. 页眉：左 brand（700 54px），右「图片说 · LIVE」胶囊（黑 .38 底圆角，白字 36px）；
4. 文案：标题 800 76px、阴影，基线 y=880 起行距 94、最多 2 行；正文 500 42px，y=1080 起行距 58、最多 3 行；均左距 64、宽限 952；
5. 波形：基线 y=1300、34 柱、柱宽占格 56%、最高 120px；进度内亮黄 #ffd84d、未到半透白；
6. 进度线：底部 8px 半透白打底 + #ffd84d 按 t 填充。

**纯函数约定**：画面只取决于 `t01∈[0,1]` 与 peaks；封面 = `paint(0)`，视频 = 逐帧 `paint(t)`。改视觉只许改这里一处，封面与视频自动一致。

### 3.3 视频导出 `exportVideo` 流程与异常分支

签名：`exportVideo({scene, voice, bed, size='live', onProgress, audioCtx})` → `{blob, type, duration, peaks}`。

1. 前置校验：`canRecordLocally()` 假 → 抛 `reason:'unsupported'`；voice 为空/时长 0 → `'voice-empty'`；
2. 建链：canvas（档位尺寸）→ `captureStream(30)`；WebAudio：人声 BufferSource → vGain（bed 模式为 0、余 1）→ bus(Gain 1) → Analyser(fftSize 512) → MediaStreamDestination；人声同时直连 `ac.destination`（本机可听见，属设计行为）；
3. 背景原声（bed 且 mode≠voice）：`createMediaElementSource` 接管元素（缓存在 `el.__lgSrc`，按 ac 复用，重复接管会抛错故必须缓存）→ bedGain（mix=0.55 / bed=1）→ bus；元素解除静音、音量 1、currentTime=0、play()。mode=voice 时元素静音播放只供画面；
4. 录制：`MediaRecorder`（协商 MIME + 档位码率）start(250ms 分片）；`requestAnimationFrame` 循环：双时钟（`ac.currentTime` 为主、墙钟兜底）算 t01 → paintFrame（setTransform 缩放到档位尺寸）→ Analyser 采 RMS 峰值 → onProgress(%)；人声 `onended` 或 `时长+4s` 超时先到者结束 → 补画 paint(1) 定格 350ms → stop；
5. 收尾（finally 必走）：停 RAF/音源/录制器、断开 bedGain、背景元素 pause 并恢复 muted——防 SPA 内反复生成时泄漏隐藏播放元素；
6. **自检三道线（任一不过抛错、绝不假成功）**：峰值 RMS < 0.015 → `'silent'`；实录墙钟时长 < 期望 70% → `'short'`；blob < 8000 字节 → `'tiny'`。

### 3.4 实况照片导出 `exportLivePhoto` 流程

签名：`exportLivePhoto({scene, voice, bed, size='hd', onProgress, audioCtx})` → `{blob, type:'image/jpeg', duration, jpegSize, mp4Size}`（默认档 hd，与视频导出的默认 live 不同，注意）。

1. 先走 `exportVideo` 出片（自检同 §3.3）；
2. **容器校验**：成品 type 不含 `mp4` → 抛 `reason:'need-mp4'` 诚实失败，**不组装假文件**（调用方应改走视频导出或服务器兜底）；
3. 封面：新建 1080×1440 canvas，`paint(0, peaks)` 全分辨率绘制 → `toBlob('image/jpeg', 0.92)`；toBlob 返回 null → 抛 `reason:'cover'`；
4. `buildMotionPhoto(jpeg, mp4)` 打包（§4.2）→ 返回 blob 与两段字节数。

### 3.5 拆解 `parseLivePhoto(blob)`

读文件头 128KB latin1 文本，正则先找 Container 的 `Item:Semantic="MotionPhoto" Item:Length="N"`，次找 `OpCamera:VideoLength="N"`；offset=N 即视频字节数，从文件尾切 N 字节为 mp4、其余为 jpeg。找不到标记 → `{jpeg: 原 blob, mp4: null, offset: 0}`（按普通照片处理，不抛错）。

### 3.6 自动化钩子 `window.__livegen.sample(kind)`

`kind='livephoto'|'video'`：自动备好示例图+示例音 → 调对应生成流程 → 返回 `{ok, kind, size, type, headHex, hasXmp, jpegSize, mp4Size, parsedOffset, mp4Ftyp, duration}` 供 e2e 断言。**改生成流程时必须保这个钩子的返回字段不被删**，e2e 依赖它。注意：钩子只供 e2e **第二层**字节断言；第一层面板点测走真实按钮点击（§5.3），不许图省事全走钩子——那等于绕过面板。

---

## 4. 配置与数据

### 4.1 规格常量（`src/livegen.js` 顶部，改规格改这里并同步 §7）

| 项 | 值 |
|---|---|
| 设计画布 `DESIGN` | 1080×1440（3:4） |
| 封面 | 恒 1080×1440、JPEG 质量 **0.92**，与档位无关 |
| 档位 `SIZES`/`BITRATE` | live 480×640 @ 视频 700k；hd 720×960 @ 1.6M；uhd 1080×1440 @ 3M；音频恒 64k |
| MIME 协商序 `MIME_CANDIDATES` | `video/mp4;codecs=avc1.42E01E,mp4a.40.2` → `video/mp4` → `video/webm;codecs=vp9,opus` → `video/webm` |
| 波形柱数 | 34（`computePeaks` 默认 n） |
| 录制帧率 | canvas.captureStream(30)；MediaRecorder 分片 250ms；尾帧定格 350ms；人声结束等待超时 = 时长+4s |
| 自检线 | 峰值 RMS ≥ 0.015；实录时长 ≥ 期望 70%；blob ≥ 8000 字节 |
| 错误 reason 全集 | `unsupported` / `voice-empty` / `silent` / `short` / `tiny` / `need-mp4` / `cover` |

### 4.2 实况照片字节布局（**定版口径，逐项不许动**）

```
SOI
├─ APP1 Exif（大端 TIFF；IFD0 只有宽/高/方向/ExifIFD 指针，无 Make/Model；
│            ExifIFD 的 UserComment = "ASCII\0\0\0" + oplus JSON）
├─ APP1 XMP（头 http://ns.adobe.com/xap/1.0/\0；GCamera:MotionPhoto="1"、
│            MotionPhotoPresentationTimestampUs = 1500000（正数，负数有相册不认）、
│            OpCamera: Owner="VESDK"、OLivePhotoVersion="2"、VideoLength=N、
│            Container 目录：Primary(image/jpeg) + MotionPhoto(video/mp4, Length=N)）
├─ APP0 JFIF（原样保留自封面图）
├─ APP2 ICC（原样保留）
├─ APP2 MPF（"MPF\0" + TIFF 头；3 个标签：版本 0100 / 条目数 1 / 条目数组偏移；
│            单条目：属性 0x00030000、长度 = JPEG 主体总长、偏移 0）
├─ 图像数据 … EOI(FFD9)
└─ MP4 紧贴 EOI（零填充 = 无间隔字节），且已规范化：
   ftyp = 32B、isom / minor 0x200 / 兼容 isom,iso2,<stsd 实读编码>,mp41；
   moov 含 udta>meta(mdta)，LvMetaInfo = 与 EXIF 里同一份 oplus JSON
```

关键数值：XMP 时间戳恒 **1500000**；MPF 段总长按 70 字节预算计入主图长度（`mpBuildMpf` 实际产出与之一致，改 MPF 结构必须同步改这个预算）；oplus JSON 中 `oplustag=8388608`、`appVersion:"21.8.0"`、did/uid 为生产版固定串，照抄不改。

### 4.3 混音模式（bed.mode）

| 模式 | 人声增益 | 背景原声增益 | 背景元素状态 |
|---|---|---|---|
| `voice` 仅人声 | 1 | —（不接链） | 静音播放（只供画面） |
| `mix` 混合（演示页默认） | 1 | 0.55 | 接链播放 |
| `bed` 视频原声 | 0 | 1 | 接链播放 |

### 4.4 数据与隐私

无任何网络请求、无存储（不写 localStorage/cookie）、无用户数据落盘；素材只在页面内存中流转。仓库内唯一二进制样本 `test/sample-livephoto.jpg` 是 e2e 用合成图+合成音生成的，无真实用户素材。

---

## 5. 部署与运维

### 5.1 本地运行

```bash
python3 -m http.server 8000   # 仓库根目录执行
# 打开 http://127.0.0.1:8000/
```

不要用 `file://` 直接打开（浏览器会限制 MediaRecorder/模块加载等能力）。

### 5.2 发布（GitHub Pages）

- 仓库 Settings → Pages 已设为从 `main` 分支根目录发布；**推上 main 即自动部署**，无构建步骤。推送走保险库 GitHub 助手：`ghp.py push core-cz/livegen-demo <本地目录> "<说明>" <变更文件...>`，推送前先 `ghp.py latest` 查 head、逐文件比对底本（多 AI 并行改仓纪律：底本落后先取回 head 再改，422 非快进重拉比对、绝不强推）。
- 推送后验证：在线打开 https://core-cz.github.io/livegen-demo/ 确认新版生效（Pages 有短暂缓存延迟）；涉及 `src/*` 的改动还要验对应文件 URL 返回 200 且内容为新版。
- **发版流程固定为**：改代码 → 本地 e2e 跑通（§5.3）→ 更新本文档 §3/§4/§6/§7 → 同一 commit 一起推 → 线上复核。四步缺一不可。

### 5.3 测试（两层：先面板、后字节）

```bash
python3 test/e2e.py   # 期望末行 E2E-OK
```

**长期规矩（2026-12-06 负责人定）：测试先测面板。** 本项目的「面板」就是演示页 `index.html` 本身——负责人/用户只能操作它。面板上的控件点了不生效、设置改了行为不变，一律定性为 Bug 必修，不许用绕过界面的方式（直调库函数、改底层）代替面板验收。故 e2e 分两层，**第一层不过不许看第二层**：

- **第一层 · 面板点测**（真实 DOM 点击，逐项）：① 无声音时点「生成 JPG 实况照片」→ 状态行必须提示先选声音（守卫）；② 「用示例图」→ 背景名更新；标题框改值读回；③ 「用示例音调」→ 声音名更新为成功形态；④ 混音下拉改值读回；⑤ **档位下拉改到 live → 点「生成视频」→ 结果 meta 必须显示「档位 live」**（设置改值→行为随之变的实证）、结果区出现 video、下载名为 livegen.mp4；⑥ 档位改 hd → 点「生成 JPG 实况照片」→ meta 显示封面/内嵌分解、结果区出现 img、下载名为 livegen-livephoto.jpg；⑦ 点结果区「▶ 播放内嵌的实况视频」→ 必须切出 video 元素；⑧ 麦克风钮（fake 媒体设备）：点开变「停止录音」、再点后声音名变「我的录音（…）」；
- **第二层 · 字节级断言**（经 §3.6 钩子）：成品头 `ffd8`、type=image/jpeg、XMP 含 GCamera:MotionPhoto、`parsedOffset == mp4Size`（Container 长度与文件尾一致）、切出 MP4 头为 `ftyp`、jpegSize>20000 且 mp4Size>8000、视频导出 size>8000 且时长 2.0–3.0s；
- 依赖（仅测试脚本，库本身零依赖）：本机 Chrome（脚本内写死路径 `~/workspace/chrome-cft/chrome-linux64/chrome`，换环境改此路径）、Python 包 `websocket-client`（本机系统 python3 没有此包，用 `~/workspace/tools-venv/bin/python test/e2e.py` 跑，2026-12-06 实测 E2E-OK）；
- e2e 会**覆盖写** `test/sample-livephoto.jpg`（oplus videoId 随机，每跑字节都不同）——推仓时若样本无实质变化可 `git checkout` 还原它，避免无意义的大文件变更；
- 离线复核样本：PIL 当 JPEG 打开应为 1080×1440；按 XMP 长度切尾段用 ffprobe 应见音视频双流。

### 5.4 真机验证（格式类改动的必备一步）

凡动 `motion-photo.js` 或封面/视频规格：e2e 之外，必须把新样本发给负责人存进**安卓手机相册**确认能认出实况（2026-11-29 v2 样本已实证可认，见 §7）。注意本机 Linux Chrome 直出的是 **VP9-in-MP4**（协商写 MP4 容器但编码是 VP9+Opus），部分手机不播——给真机的人工样本需先把内嵌视频转 H.264/AAC 再打包；桌面 Chrome/Safari 直出即标准 MP4 无此问题。这不影响打包格式本身的验证，但汇报时要说清样本视频的编码来源。

---

## 6. 坑与教训（不许再犯）

1. **简化版 Motion Photo 是最大的坑**：只写 XMP MicroVideo 标记（无 EXIF/MPF、视频不规范化）的文件，微博认、**安卓相册不认**。单词芽 web-60 犯过、本 Demo 第一版又犯过（见 §7 的 93e85a6→56bb634）。打包器任何一段都不要以「看起来没用」为由删减；要改先拿剪映真实导出文件逐字节比对。
2. **MIME 协商成功 ≠ 编码如愿**：Chrome 接受 `video/mp4` 协商后可能实际写 VP9+Opus 进 MP4 容器；严格播放器（老 Safari、部分安卓相册）解不了。实况照片只认容器是否为 mp4（need-mp4 校验），编码兼容性靠真机验证与兜底解决，不要误以为协商到 avc1 就万事大吉。
3. **MediaElementSource 只能接管一次**：同一元素对同一 AudioContext 重复 `createMediaElementSource` 抛错且元素自此无声；代码用 `el.__lgSrc` 按 ac 缓存，改混音逻辑时保留这个缓存。接管后元素声音只存在于 WebAudio 图内，靠图外放音量控制不到它。
4. **假成功比失败更糟**：录制链任何自检不过必须抛带 reason 的错。历史上「录出静音片/半截片还报成功」类问题都靠 §4.1 三道线拦下；新增导出路径必须同样接自检。
5. **等待结束必须有超时**：个别环境 `src.onended` 不触发会把生成挂死，故有「时长+4s」兜底超时；新增任何 await 媒体事件都要配超时。
6. **封面与视频规格分离**：曾有思路按档位缩小封面省体积——错。封面是用户第一眼，恒全分辨率；档位只管视频。
7. **演示页已知小缺口**（不影响库本身，修时注意别扩大）：① 文件/解码加载失败未做页面级兜底提示；② 录音钮在授权被拒时文案状态可能不一致；③ 结果区 object URL 未 revoke。修这三处要同步更新 §3.1 对应行。
8. **本地底本纪律**：本仓曾出现本地目录停在旧 HEAD + 未提交改动、与远端脱节的情况。动手前先 `git fetch` 对齐 `origin/main` 再改（§5.2）。
9. **e2e 环境坑**：Chrome profile 在 `/tmp/rig/`，连续跑多套测试套件会撑满 /tmp（512MB tmpfs），症状是下载 0 字节、比对全 DIFF 的假象；跑前清理旧 profile。
10. **点测轮询的假阳性坑（2026-12-06 实证）**：面板点测里等某个状态文本出现时，等待串绝不能是控件**初始提示文案里就有的词**——e2e 第一版等声音名出现「示例音调」，而初始提示「尚未选择（点「用示例音调」…）」里就有这个词，轮询瞬间假通过、抢在异步合成完成前点了生成钮，撞上无声音守卫、误报成面板故障。等成功形态的完整串（如「示例音调（」）才对。推广：任何「等状态变化」的断言都要先确认初始状态不含目标串。

---

## 7. 逐版变更记录

> 格式：日期 · commit · 改了什么 / 为什么 / 验证结果。新版追加在最上方。

- **2026-12-06 · （测试版，随本次推送）**：按负责人 2026-12-06「测试先测面板」总规矩给 `test/e2e.py` 加**第一层面板点测**（真实 DOM 点击：无声音守卫、示例图/示例音按钮、标题与两下拉改值读回、档位 live 生成视频并验 meta 显示「档位 live」、档位 hd 生成实况并点结果区播放钮切出内嵌视频、麦克风钮 fake 设备起停），原字节级断言降为第二层；本文档 §2.4/§5.3 同步改两层口径、§6 增第 10 条（轮询假阳性坑）。库代码与演示页未改。验证：e2e 全绿 `E2E-OK`——面板层 PANEL guard/inputs/video/livephoto/mic 五项全过（视频 meta「档位 live · 146 KB · 2.4 秒」；实况 meta「358 KB = 封面 92 KB + 内嵌 MP4 266 KB」），第二层字节断言全过；样本文件按 §5.3 约定还原未随本次提交变更。
- **2026-12-06 · 18dd3e89（文档版）**：按负责人 2026-12-06「每项目必有开发文档、每版同批更新」总规矩补建本 `DEVELOPMENT.md`（此前只有 README，缺按钮级逻辑与运维/变更记录）；README 文件结构补一行指向本文档。顺带把本地目录从旧 HEAD 对齐到远端 c41d366（此前本地底本脱节，见 §6.8）。无代码改动，库行为不变。验证：推送前本地 e2e 复跑 `E2E-OK`（实况 252,384 字节 = JPEG 92,527 + MP4 159,857，jpegSize 与定版数字一致；样本文件按 §5.3 约定还原未随本次提交变更）。
- **2026-11-29 · c41d366**：把 README/样本的验证数字与已提交样本对齐（341,472 字节 = JPEG 92,527 + MP4 248,945）。验证：段顺序/偏移/双流复核一致；Pages 已生效。
- **2026-11-29 · 56bb634**：**打包器换成单词芽生产版 web-76 逐行移植**（新增 `src/motion-photo.js`：EXIF oplus JSON + GCamera/OpCamera/Container XMP + MPF + ftyp 规范化 + moov 注入 udta/meta），修第一版简化打包「安卓相册不认」的定版错误。验证：e2e 全过（见上条数字）；**负责人真机实证：v2 样本（生产版打包 + 内嵌视频转 H.264/AAC）存入其安卓手机相册已能认出实况——格式定案闭环**（2026-11-29 12:00 确认）。
- **2026-11-29 · 766650d**：页面标题改为 JPG 实况照片口径（去掉 GIF 表述残留）。
- **2026-11-29 · f07c054**：删除 GIF 编码器及其测试（`src/gif-encoder.js`、`test/gif-test.mjs`、`test/exact-test.mjs`、`test/sample.mp4`）——负责人定版只要 JPG 实况照片，GIF 路线整体废弃。
- **2026-11-29 · 93e85a6**：成品从 GIF 切到 JPG 实况照片（初版打包：JPEG + XMP MicroVideo + 尾拼 MP4）；新增 live/hd/uhd 三档清晰度；`livegen.js` 新增 `exportLivePhoto`/`assembleMotionPhoto`/`parseLivePhoto`、去掉 `exportGif`。（注：此版打包后被证明是简化版、相册不认，当日即被 56bb634 取代——保留此条为教训记录，见 §6.1。）
- **2026-11-29 · b1230ae**：仓库初版：图片+声音 → GIF/短视频的纯浏览器实现与演示页、GitHub Pages 上线。（GIF 成品口径当日即被负责人否决，见 f07c054/93e85a6。）

---

## 8. 接手检查单（新接手者先过一遍）

1. 读完本文档 + README 最佳实践清单；
2. `git fetch` 对齐远端 head，在最新底本上工作；
3. 本地起服务点一遍演示页三张卡（示例图+示例音全流程）；
4. 跑 `python3 test/e2e.py` 见 `E2E-OK`；
5. 要动打包器：先回读单词芽生产原版 `mp*` 函数逐行比对，改完除 e2e 外还要真机样本验证（§5.4）；
6. 发版按 §5.2 四步走，文档与代码同批推。
