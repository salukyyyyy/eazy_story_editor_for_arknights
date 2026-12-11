# data/：素材中文标签与映射表

本目录存放编辑器使用的**纯文本派生索引**，不含任何游戏图片/音频/剧情正文。

## 文件

| 文件 | 内容 |
| --- | --- |
| `plugin_asset_tags.json` | 背景 / CG / 立绘 / BGM / SE 的中文标签与检索串（标签显示在素材库文件名之前） |
| `plugin_portrait_emotions.json` | 立绘包 → 姿态组 → sprite 名 → 13 核心情绪中文标签 |
| `plugin_se_bundles.json` | SE 音效包级聚合（包内音效的类别/检索串，用于 `avg_se_*` 包的搜索） |
| `plugin_online_assets.json` | 本地未解包的背景/CG → PRTS 在线 URL；编辑器按需下载并缓存到 `cache/online/` |
| `plugin_portrait_names.json` | 立绘包 → 实装名 / 角色别名 / 剧本旁证 / charId（旧映射，搜索仍使用实装名） |
| `plugin_expr_map.json` | 表情 sprite → 姿态/表情下标与情绪（旧子集，现由 emotions 表为主） |
| `plugin_portrait_layouts.json` | 立绘包舞台几何（pos/size/bodySprite） |
| `plugin_bgm_map.json` / `plugin_sfx_map.json` | 音频 key → 候选 / 容器路径 |
| `bundle_texture_index.json` | 背景/CG 的 bundle 纹理索引 |

## 来源与许可

标签与映射派生自 **[TonyDG233/ST_Ark_StoryPlayer](https://github.com/TonyDG233/ST_Ark_StoryPlayer)** 的 `data/generated/` 与 `data/overrides/`：

- `character_catalog.json` / `character_states.json` → 立绘实装名、状态、角色类型、时期
- `face_emotions.json` → 13 核心情绪表情标签
- `background_catalog.json` / `background_semantics.json` → 背景地点、国家/地域、室内外、昼夜、时期
- `bgm_catalog.json` / `bgm_semantics.json` → BGM 曲名、活动、地域、氛围、强度
- `sfx_catalog.json` / `sfx_semantics.json` → SE 中文名、类别、强度、循环属性
- `cg_catalog.json` → CG 章节、近邻角色
- `generic_npc_semantics.json` → 通用 NPC 的种族、地域、身份、年龄

上游 `data/` 采用 **CC BY-NC-SA 4.0**（非商业使用），本项目沿用该许可；代码本身为 GPL-3.0。

## 重新生成

```powershell
python tools/build_upstream_tags.py --raw-dir <上游 data/generated 与 data/overrides 的目录> --out-dir data
```

生成脚本只读取上述 JSON，不包含任何素材本体或剧情文本。

> `plugin_online_assets.json` 只含在线 URL，不含图片；编辑器首次访问在线素材时下载到本机缓存，之后离线可用。


## 本地人工修正

- `avg_doc_1`：上游 `character_catalog.json` 误把它并到彩虹六号联动干员 `char_4125_rdoc`（医生 / Doc），实际是**博士**的剧情立绘。本项目在 `tools/build_upstream_tags.py` 的 `LOCAL_NAME_FIXES` 中改为「博士」，并移除错误的 `char_4125_rdoc` 检索关联；`plugin_portrait_names.json` 同步修正。
