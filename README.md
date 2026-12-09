# eazy_story_editor_for_arknights · 明日方舟剧情还原编辑器

> 项目 / 仓库名：`eazy_story_editor_for_arknights`（程序窗口与界面标题沿用短名 **ArkStory**，仅作显示用；与其它同名插件无关）

本地运行的《明日方舟》PC 版**剧情演出编辑 / 还原 / 导出**工具。


## 提供简单的还原游戏内剧情效果的制作功能，同时可以直接把https://github.com/TonyDG233/ST_Ark_StoryPlayer 插件所生成的位于SillyTavern-1.19.0\data\default-user\user\files的ark_stage(+编号).json文件直接导入本编辑器中进行编辑，轻轻松松把你的酒馆聊天记录变成游戏剧情二创！

它只读取本机游戏目录，把剧情立绘、背景、CG、BGM、SE 解包到本机缓存，用 Canvas2D 按游戏原生布局（1280×720 基准、`portrait_layouts` 站位、对话框与地点报幕原生样式）还原演出；支持逐步搭建剧情、直接编辑对白与地点报幕、导入 [ST_Ark_StoryPlayer](https://github.com/TonyDG233/ST_Ark_StoryPlayer) 的 AI 剧情标注，并导出 MP4。

> **本项目不包含任何游戏素材或剧情原文。** 素材由你本机的《明日方舟》PC 客户端解包得到，工程与缓存都只保存在本机。

---

## 来源与致谢（重要）

本项目的**演出语义、资源约定与多个渲染实现**大量参考并移植自
**[TonyDG233 / ST_Ark_StoryPlayer](https://github.com/TonyDG233/ST_Ark_StoryPlayer)** ——
一个运行在 SillyTavern 里的零侵入《明日方舟》剧情播放器（AI 把纯文本编排成舞台 IR）。
没有它就不存在本编辑器，特此致谢。

从该仓库参考 / 移植的内容包括：

| 本项目的部分 | 对应上游实现 |
| --- | --- |
| 插件工程导入格式与转换规则（`StageScript` / `ExportBundle` / 侧挂归档 `ark_stage_*.json`） | `src/core/ir/schema.ts`、`src/core/compile/from-annotations.ts`、`src/adapters/chat-sidecar-storage.ts` |
| 演出预设语义（转场、立绘动作、镜头、音频包络、通讯窗等 50 项） | `src/core/compile/staging-presets.ts` |
| 地点 / 时间报幕（四层菱形徽记、中心白点 → 风车 → 罗盘指针、入场/停留/错峰退场时间轴） | `src/ui/location-banner.ts` 及其 `style.css` |
| 环境粒子与战斗/屏幕特效（雨雪、余烬、烟雾、浮尘、星光、斩击、火花、源石技艺、信号干扰等原型与分图层规则） | `src/ui/effects.ts` |
| 立绘站位、槽位与四人（左/中/右/特写）布局约定、`focus` 压暗规则 | `src/ui/stage-layout.ts`、`src/ui/sprites.ts` |
| 远程通讯画中画、单侧特写条、字幕/浮字的参数与动画节奏 | `src/ui/stage-extras.ts` |
| 插件导入用的公开元数据映射表（`data/plugin_*.json`，不含素材本体） | 上游公开数据与文档 |

> 上游为 **GPL-3.0-only**，因此本项目整体同样以 **[GPL-3.0](LICENSE)** 发布；
> `data/` 下的映射表沿用上游元数据的 **CC BY-NC-SA 4.0**（非商业使用）。
> 本项目的播放器/编辑器实现是独立的 Canvas2D 代码，并非直接运行上游脚本。

上游仓库：**<https://github.com/TonyDG233/ST_Ark_StoryPlayer>**
（SillyTavern 插件下载与使用说明见其 README；本编辑器只是它的「离线编辑 + 导出」配套工具，两者可同时使用，数据互不影响。）

---

## 目录

- [来源与致谢（重要）](#来源与致谢重要)
- [功能概览](#功能概览)
- [环境要求](#环境要求)
- [安装](#安装)
- [首次运行与游戏目录](#首次运行与游戏目录)
- [基本使用](#基本使用)
- [画布内编辑（对白 / 人名 / 地点报幕）](#画布内编辑对白--人名--地点报幕)
- [演出预设与远程通讯](#演出预设与远程通讯)
- [导入 ST_Ark_StoryPlayer 工程](#导入-st_ark_storyplayer-工程)
- [导出 MP4](#导出-mp4)
- [快捷键](#快捷键)
- [目录结构](#目录结构)
- [数据与隐私](#数据与隐私)
- [已知限制](#已知限制)
- [常见问题](#常见问题)
- [致谢](#致谢)
- [版权与许可](#版权与许可)
- [上传到 GitHub](#上传到-github)

---

## 功能概览

- **素材库（本机 4,000+ 项）**：背景、剧情立绘（角色 → 立绘包 → 姿态 × 表情差分）、剧情 CG、BGM（带活动中文名）、SE/语音、特效素材。
- **立绘合成**：按游戏 prefab 的 `facePos/faceSize` 锚点叠加表情差分；兼容新包（`spriteGroups`）与旧包（整身 `sprites` 换姿态）；非焦点立绘按游戏规则压暗。
- **步进时间轴**：1 步 = 游戏里 1 次点击；新增步骤自动继承上一步画面与音频；700+ 步大工程自动启用视口虚拟渲染。
- **画布内编辑**：人名、对白、地点报幕都可以直接在画面上点击输入，所见即播放/导出效果。
- **演出预设 50 项**（普通 / 高级双模式）：转场、立绘动作（淡入淡出/滑入/走位/全息/剪影）、瞬时反应、冲击与战斗特效、独白暗幕/浮字、镜头推近/横移/虚化/持续震动/速度线/遮幅、单侧特写、环境染色/光束、通讯窗、音频包络。
- **粒子与屏幕特效**：雨、雪、暴风雪、火星余烬、烟雾、浮尘、星光、信号干扰、斩击刀光、冲击火花、源石技艺/雷电、眼睑与遮罩等，可按步叠加并点击跳过。
- **远程通讯画中画**：终端小窗横向细线纵向展开、左右分屏、压暗现场立绘，参数可调并计入导出时长。
- **地点 / 时间报幕**：1:1 复刻原版左下角四层菱形徽记 + 上下两行文字，可插入并直接编辑。
- **导入插件工程**：支持 `StageScript` / `ExportBundle` / 侧挂归档 `ark_stage_*.json` / 裸 `ops`。
- **导出 MP4**：逐帧离线渲染，1080p / 1440p / 2160p × 30 / 45 / 60 / 90 fps；WebCodecs H.264 + 后端 ffmpeg 混音。
- **批量编辑**：按步骤区间批量替换背景 / CG、BGM / SE；立绘页可列出某说话者出现的连续区段，支持勾选多个区段后统一批量替换（表情按原后缀自动匹配，缺失时用默认表情并列出清单）/ 删除 / 改名（撤销可回退）
- **自定义素材**：素材库新增「自定义」页签，可导入背景 / CG / 剧情立绘 / BGM / SE（本地文件，不进游戏索引），点击即可放到当前步
- **工程管理**：启动时选择/新建工程，每一步自动保存；支持撤销/恢复（`Ctrl+Z` / `Ctrl+Y`）、批量删除步骤、复制步骤。

---

## 环境要求

| 项目 | 要求 |
| --- | --- |
| 操作系统 | Windows 10 / 11（64 位） |
| 游戏 | 《明日方舟》PC 客户端（鹰角启动器安装，并完成资源下载） |
| Python | 3.10 或更新（3.12 已验证） |
| 浏览器内核 | Edge / Chrome（WebCodecs H.264 用于导出，Win10 自带 Edge 即可） |
| ffmpeg | 可选，仅在导出 MP4 混音时需要 |

---

## 安装

**方式 A：Git 克隆**

```bat
git clone <仓库地址> eazy_story_editor_for_arknights
cd eazy_story_editor_for_arknights
py -3 -m pip install -r requirements.txt
```

**方式 B：下载 ZIP**

在仓库页面点 `Code → Download ZIP`，解压后在目录里打开终端：

```bat
py -3 -m pip install -r requirements.txt
```

> 没有 `py` 启动器时，把 `py -3` 换成 `python` 或 `python3`。
> 依赖只有 4 个：`UnityPy`、`Pillow`、`lz4`，以及可选的 `pywebview`（无边框窗口）。
> 解释器不在 PATH 上时，可在项目根目录新建 `python_path.txt`，写入 `python.exe` 的完整路径（该文件已被 `.gitignore` 忽略）。

---

## 首次运行与游戏目录

1. 双击 **`启动窗口版.bat`**（推荐，无地址栏的 WebView2 窗口）或 **`启动编辑器.bat`**（默认浏览器）。
2. 服务地址：<http://127.0.0.1:8737/>；停止服务：双击 `停止编辑器.bat`。
3. 首次进入会自动弹出「设置」，选择游戏目录 —— 需要指向包含
   `Arknights_Data\StreamingAssets\AB\Windows` 的那一层（通常是 `...\games\Arknights`）。
   也可以设置环境变量 `ARKNIGHTS_DIR` 让程序自动识别。
4. 点「重新索引」。首次索引约 1~3 秒，生成 `cache/catalog.json`；缩略图与立绘按需解包并缓存。

> 索引结果、缩略图、解包贴图、导出的视频都在 `cache/`；工程在 `projects/`。两者都不属于仓库内容。

---

## 基本使用

1. **新建/选择工程**：启动时会弹出工程选择框；新建工程会自动落盘并开启自动保存。
2. **放素材**：左侧素材库选分类 → 点击条目即可放到当前步（背景 / 立绘 / CG / BGM / SE）。
3. **写字**：直接在画面底部的人名与正文区域点击输入（见下一节）。
4. **加演出**：右侧「演出 / 镜头」里选择预设、粒子、地点报幕、远程通讯等。
5. **预览**：顶部「▶ 预览」从头播放；「边预览边编辑」模式下用「▶ 播放下一步 / ↻ 重播本步」逐步检查。
6. **精修**：时间轴点击任意卡片跳转；支持复制本步、删除本步、批量删除区间。
7. **导出**：顶部「导出 MP4」。

---

## 画布内编辑（对白 / 人名 / 地点报幕）

编辑态由画布绘制最终排版，上面的可编辑层是**透明的命中/光标层**，所以播放结束回到编辑时文字不会跳位。

- **人名**：对话框左上方区域，右对齐；留空则显示为旁白。
- **正文**：对话框右侧；支持多行与富文本（在左侧「富文本」里框选文字后应用）。
- **地点报幕**：「演出 / 镜头 → 地点报幕 → ＋ 地点报幕」插入到当前步，随后在画面上直接编辑**上下两行**：
  - 上行 = 地点标题（如「罗德岛」），下行 = 副标题（如「本舰·临时隔音室」）；
  - `Enter` / `↓` 从上行跳到下行，`↑` 回到上行，`Enter`（在下行）或 `Esc` 结束输入；
  - 只填上行时自动切换为单行居中样式；留空则本步不显示报幕；
  - 播放时按原版时间轴播放（入场 → 停留 → 错峰退场），点击画面会跳过报幕并继续推进。

---

## 演出预设与远程通讯

- **普通 / 高级双模式**：普通模式只显示常用项；高级模式提供复杂走位、独白、特写、SE 参数、自定义演出参数与逐目标关键帧动画器。
- **演出状态**：当前步已生效的遮幅、染色、镜头、震动、特写、字幕、地点、粒子等会列在「当前演出状态」，可逐项移除或一键清空本步演出。
- **远程通讯**：横向细线纵向展开的终端小窗（默认 260×440），可设画面、方向、尺寸、展开时长；展开动画会锁定点击并计入导出时长。

---

## 导入 ST_Ark_StoryPlayer 工程

上游 [TonyDG233/ST_Ark_StoryPlayer](https://github.com/TonyDG233/ST_Ark_StoryPlayer) 是 SillyTavern 里的零侵入方舟剧情播放器，AI 把纯文本编排成舞台 IR；本程序提供反向转换。

**支持的格式**

- `StageScript`：`{"ops":[...]}`
- `ExportBundle`：含 `records` 的完整导出包
- 侧挂归档：`ark_stage_<chatHash>_<seq>_<ts>.json`（`floors.*.expandedJsonl`，自动按楼层最新 `swipeId` 去重）
- 裸 `ops` 数组

**操作**：顶部「导入工程」→ 选择文件或粘贴 JSON → 转换并保存为普通工程 → 在时间轴/属性面板精修。

**转换规则**

- 文本指令拆成步骤；`stage.interlude` → 远程通讯；转场/震动/闪白/粒子 → 对应步级演出；
- `{{user}}` / `{{char}}` 宏会替换为「你」/ 空；仅玩家指代的不在舞台发言标记为第一人称，场外 NPC 保留原名；
- 背景/CG 会按包内纹理名匹配；BGM/SE 会按容器映射匹配，即使本地是 AB 包分组索引也能命中；
- 恢复 `state.cutin_show` / `stage.cutin`、多角色 `focus` / `dimOthers`、`<color>` / `<b>` / `<i>` 富文本、`portraitOverrides` 立绘锁与玩家立绘等；
- 表情差分按 13 核心情绪匹配，并带近似回退链（如没有「担忧」时回退到「悲伤 / 无奈 / 沉思 / 严肃」），单图无差分角色静默按默认表情显示。

仓库自带 `samples/plugin-ir-sample.json` 可直接试导入。

**仍未还原的部分**（导入时会列在警告里）：剧情选项分支（`decision`）只保留为提示、不生成交互；多图拼接滚动大背景（`stage.largeBg`）暂不还原；个别未识别的指令会被跳过。

---

## 导出 MP4

1. 顶部「导出 MP4」→ 选择分辨率与帧率（界面会显示预计时长与帧数）。
2. 浏览器逐帧离线渲染 → WebCodecs H.264 编码 → 后端 ffmpeg 混入 BGM/SE 音轨。
3. 完成后可直接下载；文件同时保存在 `cache/exports/<id>/output.mp4`。

导出节奏按游戏 1× 自动播放：打字速度、读完停顿、转场、关键帧动画、报幕、全屏特效都会计入每步时长。

**ffmpeg 位置**（按顺序查找）：

1. `<项目上一级>/tools/ffmpeg-*/bin/ffmpeg.exe`
2. 系统 `PATH` 中的 `ffmpeg`

> 没有 ffmpeg 时只有「导出 MP4」不可用，其余编辑/预览功能不受影响。

---

## 快捷键

| 快捷键 | 作用 |
| --- | --- |
| `空格` | 播放中推进（打字中：显示全文；打字完：下一步） |
| `Esc` | 停止预览 |
| `Ctrl+Z` | 撤销上一步操作 |
| `Ctrl+Y` / `Ctrl+Shift+Z` | 恢复下一步操作 |
| `Enter` / `↓` / `↑` | 地点报幕上下行切换 |

---

## 目录结构

```
arkstory/               后端 Python 包
  bundle.py             AssetBundle 解析（UnityPy + LZ4AK）
  catalog.py            素材索引
  extract.py            缩略图 / 立绘部件 / 全图 / 音频提取
  importer.py           插件 IR → 工程转换
  project.py            工程读写（projects/*.akscene.json）
  exporter.py           ffmpeg 混流
  ui_assets.py          原生 UI 贴图
server.py               HTTP 服务入口（默认 8737）
app.py                  桌面窗口启动器（pywebview，失败回退 Edge 应用窗口）
web/                    前端（原生 ES Module + Canvas 2D）
  js/stage.js           舞台渲染（背景 / CG / 立绘 / 特效 / 对白 / 报幕）
  js/location.js        原版地点报幕时间轴与绘制
  js/particles.js       粒子与战斗特效
  js/locinline.js       报幕文字的画布内编辑
  js/importer UI、时间轴、属性面板、导出等
  css/app.css           界面与画笔样式
  fonts/                思源黑体 CN（SIL OFL）
data/                   插件导入用的公开元数据映射表（CC BY-NC-SA 4.0）
samples/                可直接试导入的示例 IR
docs/                   文档（含 GitHub 上传教程）
cache/                  本机索引/缩略图/解包缓存/导出（git 忽略）
projects/               你的工程文件（git 忽略）
config.json             本机配置（git 忽略）
config.example.json     配置示例
```

---

## 数据与隐私

- **只读游戏目录**：程序不会修改任何游戏文件，也不会写回 SillyTavern。
- **素材留在本机**：所有解包结果都在 `cache/`，不会打包进仓库。
- **工程留在本机**：`projects/*.akscene.json` 含你自己导入/编写的剧情内容。
- `.gitignore` 已默认排除 `cache/`、`projects/`、`config.json`、`python_path.txt`，因此即使直接 `git add -A` 也不会把这些本机数据传上去。
- 仓库内 `data/` 只是资源**名称/ID/情绪标签**这类元数据映射，不含图片、音频与剧情正文。

---

## 已知限制

- Canvas2D 复刻游戏演出，不是原生 Unity 渲染；需要像素级一致只能改 Unity 内核方案（当前不做）。
- 仅支持 Windows（依赖 PC 客户端资源与路径结构）。
- 动态立绘（Spine / Timeline）属于资料页资源，剧情演出不使用，未纳入。
- 背景 / CG 没有官方中文名，默认显示英文逻辑名，可在属性面板「改名」录入中文名（写入 `cache/namemap.json`）。
- 首次浏览某张素材会即时解包，约 0.2~1 秒；之后走缓存。
- 4K / 90fps 导出对 CPU 与显存有一定要求。

---

## 常见问题

**Q：提示「游戏目录未设置或无效」？**
选择包含 `Arknights_Data\StreamingAssets\AB\Windows` 的那一层目录；或设置环境变量 `ARKNIGHTS_DIR` 后重启。

**Q：素材库是空的 / 找不到角色？**
点「设置 → 重新索引」。若游戏刚更新，需先启动一次游戏让资源下载完整。

**Q：导入后很多「素材未找到」警告？**
通常是本机游戏版本与上游标注使用的资源名不一致，或该素材未下载。警告只影响那一步，其余可正常编辑。

**Q：导出提示 WebCodecs 不支持？**
用 Edge / Chrome 打开；Windows 10 自带 Edge 一般可用，过旧版本需更新。

**Q：导出有画面没声音？**
检查 ffmpeg 是否可用（放进 `tools/ffmpeg-*/bin/` 或加进 `PATH`）。

**Q：端口 8737 被占用？**
双击 `停止编辑器.bat` 结束占用进程，或先关掉其它实例。

**Q：我的工程在哪？**
`projects/*.akscene.json`，可自行备份/拷贝；同名即覆盖。

**Q：窗口版启动没反应？**
先运行 `启动编辑器.bat` 看控制台报错；多为未安装依赖，执行 `py -3 -m pip install -r requirements.txt`。

---

## 致谢

- **[TonyDG233/ST_Ark_StoryPlayer](https://github.com/TonyDG233/ST_Ark_StoryPlayer)（GPL-3.0-only）**：本项目的直接来源 —— 导入格式与语义、演出预设体系、地点报幕、粒子/战斗特效、立绘布局等均参考/移植自该仓库，详见上方 [来源与致谢](#来源与致谢重要)。
- [isHarryh/Ark-Unpacker](https://github.com/isHarryh/Ark-Unpacker)（BSD-3-Clause）：LZ4AK 解压算法。
- [UnityPy](https://github.com/K0lb3/UnityPy)（MIT）：Unity 资源解析。
- [mp4-muxer](https://github.com/Vanilagy/mp4-muxer)（MIT）：浏览器端 MP4 封装。
- 思源黑体 Source Han Sans SC（SIL OFL 1.1）：界面字体。
- 社区维护的国服数据表：干员 / 活动等中文名称。

---

## 版权与许可

- **代码**：[GPL-3.0](LICENSE)。因移植/参考了 GPL-3.0 的上游实现（见致谢），本项目整体按 GPL-3.0 发布。
- **`data/` 映射表**：CC BY-NC-SA 4.0（派生自上游公开元数据），仅供非商业使用。
- **字体**：SIL OFL 1.1。
- **《明日方舟》** 及其全部美术、音频、剧情文本版权归 **鹰角网络（Hypergryph）** 所有。本项目为非官方同人工具，与鹰角无任何关联，**不附带**任何游戏素材；使用时请自备正版客户端，并遵守游戏用户协议，不要传播解包素材。

---

## 上传到 GitHub

仓库名：`eazy_story_editor_for_arknights`。首次上传、更新、发布 Release 的逐步操作见：

**[docs/上传到GitHub教程.md](docs/上传到GitHub教程.md)**
