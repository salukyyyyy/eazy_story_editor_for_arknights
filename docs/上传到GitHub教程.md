# 把 eazy_story_editor_for_arknights 上传到 GitHub：零基础逐步教程

本教程面向**第一次用 GitHub** 的情况，按顺序照做即可完成：上传代码 → 验证 → 以后更新 → 发布 Release。

文中命令都在 **PowerShell** 或 **cmd** 里执行；`<尖括号>` 表示需要替换成你自己的内容。

---

## 0. 上传前必读（最重要）

### 0.1 这些文件绝对不能上传

| 路径 | 内容 | 原因 |
| --- | --- | --- |
| `cache/` | 解包出的背景、立绘、CG、音频，缩略图，`catalog.json`（含本机绝对路径），导出视频 | 游戏素材有版权；含本机路径 |
| `projects/` | 你的 `.akscene.json` 工程 | 里面是导入/编写的剧情正文 |
| `config.json` | 本机配置 | 含 `game_dir` 等本机绝对路径 |
| `python_path.txt` | 本机 Python 解释器路径 | 含本机路径 |
| `__pycache__/`、`*.pyc` | Python 字节码 | 无意义且跨平台无效 |

项目里已经放好 **`.gitignore`**，以上路径默认被忽略；但**每次提交前仍要检查一次**（见 0.2）。

### 0.2 每次提交前的检查命令

```bat
cd /d "C:\你的路径\eazy_story_editor_for_arknights"
git status --porcelain
```

输出里**不应该**出现 `cache/`、`projects/`、`config.json`、`python_path.txt`。
如果出现了，说明 `.gitignore` 被改动或文件被强制添加过，先执行：

```bat
git rm -r --cached cache projects config.json python_path.txt
```

再重新检查。若某个文件已被提交进历史，最简单是**在 GitHub 上删掉整个仓库重新建**（新仓库还没有 star/fork，代价最小）。

### 0.3 其它注意事项

- **仓库可见性**：代码可以公开；不想让人看到就先建 **Private**（后续可随时在 Settings → 最下方 Danger Zone 改成 Public）。
- **不要上传游戏本体、解包工具产物、他人角色卡**。
- **不要写死本机路径**：仓库里的 `启动窗口版.bat` / `启动编辑器.bat` 已经是通用版本，会自动找 `py` / `python`，本机路径请写在被忽略的 `python_path.txt` 里。
- **字体已随仓库提供**（思源黑体 SC，SIL OFL，允许再分发），单个文件约 17MB；用命令行 push 没问题，但**不要**用网页拖拽上传（网页单文件上限 25MB、单次 100 个文件）。
- **许可证**：仓库里已放 `LICENSE`（GPL-3.0）。原因见 README「版权与许可」：部分演出/报幕/粒子实现移植自同为 GPL-3.0 的上游项目，保留 GPL 才合规。

---

## 1. 安装 Git

1. 打开 <https://git-scm.com/download/win>，下载 **64-bit Git for Windows Setup**。
2. 一路默认「Next」安装（保持 “Git from the command line and also from 3rd-party software”）。
3. 装完**新开**一个 PowerShell 窗口，验证：

```bat
git --version
```

出现 `git version 2.x.x` 即成功。

---

## 2. 注册 GitHub 并新建仓库

1. 打开 <https://github.com>，点 **Sign up** 注册（邮箱 → 密码 → 用户名 → 验证邮件）。
2. 登录后点右上角 **＋ → New repository**。
3. 填写：
   - **Repository name**：`eazy_story_editor_for_arknights`
   - **Description**：`《明日方舟》剧情演出编辑 / 还原 / 导出工具（本地运行，不含游戏素材）`
   - **Public / Private**：按需选择
   - **Add a README file / .gitignore / license**：**全部不要勾选**（本地已经有这些文件，勾选会造成冲突）
4. 点 **Create repository**，页面会显示一串命令，先放着备用。

---

## 3. 配置 Git 身份

只需配置一次（`--global` 对本机所有仓库生效）：

```bat
git config --global user.name "你的名字或昵称"
git config --global user.email "你的邮箱"
```

**保护隐私**：在 GitHub → Settings → Emails 勾选 *Keep my email addresses private*，页面会给出一个
`12345678+用户名@users.noreply.github.com` 形式的地址，把它填进 `user.email` 即可。

检查：

```bat
git config --global --list
```

---

## 4. 初始化本地仓库并提交

```bat
cd /d "C:\你的路径\eazy_story_editor_for_arknights"

git init -b main

REM 先看一眼将要提交的文件（重点确认没有 cache / projects / config.json）
git add -A
git status --porcelain
```

确认清单里只有源码、`web/`、`data/`、`samples/`、`docs/`、README、LICENSE、`.gitignore` 等之后：

```bat
git commit -m "初始提交：eazy_story_editor_for_arknights 明日方舟剧情还原编辑器"
```

> 提交信息用中文、写清楚「改了什么、为什么」即可；以后每次提交同样处理。

---

## 5. 关联远程仓库并推送

### 5.1 关联

把 `<你的用户名>` 换成 GitHub 用户名：

```bat
git remote add origin https://github.com/<你的用户名>/eazy_story_editor_for_arknights.git
git remote -v
```

### 5.2 推送

```bat
git push -u origin main
```

第一次推送会弹出登录：

- **方式 A（推荐）**：Windows 会弹出 **Git Credential Manager** 窗口 → 选 *Sign in with your browser* → 浏览器里点授权即可，之后自动记住。
- **方式 B（用令牌）**：GitHub → 右上头像 → **Settings** → 左侧最下 **Developer settings** → **Personal access tokens** → **Tokens (classic)** → **Generate new token (classic)** → 勾选 `repo` → 生成后**立刻复制**；在弹出的 git 密码框里粘贴这串令牌（用户名填 GitHub 用户名）。

> 注意：GitHub 已不支持用账号密码推送，`Password` 一律填**令牌**。

### 5.3 没有命令行也行：GitHub Desktop

1. 下载安装 <https://desktop.github.com>，登录 GitHub。
2. 菜单 **File → Add local repository…** → 选择 `eazy_story_editor_for_arknights` 文件夹。
3. 左下角填提交信息 → **Commit to main** → 右上 **Publish repository**（取消勾选 “Keep this code private” 即公开）。

---

## 6. 验证上传结果

浏览器打开 `https://github.com/<你的用户名>/eazy_story_editor_for_arknights`，逐项检查：

- [ ] 能看到 `README.md`（中文渲染正常）与 `LICENSE`
- [ ] 能看到 `arkstory/`、`web/`、`data/`、`samples/`、`docs/`
- [ ] **没有** `cache/`、`projects/`、`config.json`
- [ ] 仓库首页显示 *GPL-3.0 license*
- [ ] 在本地验证克隆是否干净：

```bat
cd /d "%TEMP%"
git clone https://github.com/<你的用户名>/eazy_story_editor_for_arknights.git eazy_story_editor_for_arknights-check
dir eazy_story_editor_for_arknights-check
```

克隆结果里同样不应出现 `cache/`、`projects/`、`config.json`。

---

## 7. 以后的日常更新

改完代码后：

```bat
cd /d "C:\你的路径\eazy_story_editor_for_arknights"
git status --porcelain
git add -A
git commit -m "修复：地点报幕文字编辑后位置偏移"
git push
```

- 只想提交某几个文件：`git add web/js/stage.js web/css/app.css`
- 撤销未提交的修改：`git restore <文件>`；撤销已 `add`：`git restore --staged <文件>`
- 查看历史：`git log --oneline`；查看某次改动：`git show <提交哈希>`
- 拉取别人（或自己在别处）的改动：`git pull`

---

## 8. 发布 Release（可选，但推荐）

Release 是「可下载的版本」，普通访客不必装 Git 也能用。

1. 先确认最新代码已推送。
2. 在项目根目录打标签并推送：

```bat
git tag -a v0.1.0 -m "首个公开版本"
git push origin v0.1.0
```

3. 打一个**不含本机数据**的压缩包（PowerShell）：

```powershell
$src = "C:\你的路径\eazy_story_editor_for_arknights"
$tmp = Join-Path $env:TEMP "eazy-story-release"
$zip = Join-Path ([Environment]::GetFolderPath("Desktop")) "eazy_story_editor_for_arknights-v0.1.0.zip"

Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
robocopy $src $tmp /E /XD cache projects __pycache__ .git /XF config.json python_path.txt | Out-Null
Compress-Archive -Path "$tmp\*" -DestinationPath $zip -Force
```

> `robocopy` 返回码 1 表示「复制成功」，属正常现象。

4. GitHub 仓库页 → 右侧 **Releases → Draft a new release** → 选择标签 `v0.1.0` →
   标题与说明写清楚更新内容 → 把上面的 zip 拖进 **Attach binaries** → **Publish release**。

---

## 9. 常见报错与处理

| 报错 | 原因 | 处理 |
| --- | --- | --- |
| `could not read Username for 'https://github.com'` | 未登录或令牌失效 | 重新 `git push`，按 5.2 用浏览器登录或粘贴新的令牌 |
| `remote origin already exists` | 已经加过远程 | `git remote set-url origin https://github.com/<用户名>/eazy_story_editor_for_arknights.git` |
| `rejected ... non-fast-forward` | 远程有你本地没有的提交（常见于网页上改过 README） | `git pull --rebase origin main` 后再 `git push` |
| `Support for password authentication was removed` | 用了账号密码 | 改用令牌（5.2 方式 B） |
| `GH001: Large files detected` / 超过 100MB | 误把大文件提交了 | `git rm --cached <文件>`，`.gitignore` 加上该文件，重新提交；若已进历史，用 `git filter-repo` 清理或删库重建 |
| `warning: LF will be replaced by CRLF` | 换行符差异 | 仓库已有 `.gitattributes`，警告可忽略 |
| 推上去中文文件名乱码 | 编码不一致 | 执行 `git config --global core.quotepath false` 后再 `git status` 查看 |
| `fatal: not a git repository` | 目录不对 | `cd` 到包含 `.git` 的 `eazy_story_editor_for_arknights` 目录再执行 |
| 仓库里出现了 `cache/` | `.gitignore` 被覆盖或文件被强制添加 | 见 0.2 的 `git rm -r --cached` |

### 误传了敏感/侵权文件怎么办

1. 立刻从工作区与索引移除：

```bat
git rm -r --cached cache projects config.json
git commit -m "移除本地缓存与工程文件"
git push
```

2. 注意：**历史提交里仍然存在**。若仓库刚建、没有价值历史，最干净的做法是
   GitHub → Settings → 最下方 **Delete this repository** 后重新按本教程上传。
3. 若其中含密钥/令牌，除了删除还必须**立即在对应平台作废并重新生成**。

---

## 10. 上传前最终检查清单

```
[ ] 已安装 Git，git --version 正常
[ ] 已在 GitHub 建好空仓库（没有勾选 README / .gitignore / license）
[ ] git config user.name / user.email 已设置
[ ] 项目根目录有 .gitignore，且 git status 中没有 cache/、projects/、config.json、python_path.txt
[ ] README.md 与 LICENSE 在根目录
[ ] 没有把 include 游戏素材、剧情正文、他人角色卡的文件提交进去
[ ] git commit 成功
[ ] git push -u origin main 成功
[ ] 浏览器打开仓库，文件列表与本地一致
[ ] 在临时目录 git clone 一次，确认克隆结果同样干净
[ ] （可选）已打 tag 并发布 Release
```

---

## 附：仓库建议设置

- **About**（仓库首页右侧齿轮）：Description 填一句介绍；Topics 可加 `arknights`、`visual-novel`、`story-editor`、`canvas2d`、`python`。
- **Issues**：默认开启，方便收集反馈；不需要可在 Settings → Features 关掉。
- **Actions**：本项目不需要 CI，可保持默认。
- **.gitignore 追加**：以后若新增本机数据目录（例如 `exports/`、`logs/`），记得同步写进 `.gitignore`。
