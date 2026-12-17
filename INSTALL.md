# 安装 FigLoop

需要三样东西，多数人的电脑上已经有了：

- **Python 3.9 以上**。不用装任何 Python 包。
- **Chrome 或 Edge**。用来生成预览图。
- **Claude Code 或 Codex**。画图和改图由它来做。

## 拿到 FigLoop

两种拿法选一种，放到一个以后不会挪动的位置：

- **压缩包**：先**完整解压**，再用解压出来的 `FigLoop` 文件夹。不要在压缩包里直接双击。
- **GitHub**：`git clone https://github.com/wjz114/figloop.git`；也可以在[仓库页面](https://github.com/wjz114/figloop)点 Code → Download ZIP，按压缩包处理。以后更新，用 git 的更方便。

## 让 AI 替你装

在 AI 工具里说：

> FigLoop 在（文件夹的完整路径）。按里面的 INSTALL.md 帮我装好并打开画板。

## 自己装

| 系统 | 怎么做 |
|---|---|
| Windows | 双击 `bin\start-figboard.cmd` |
| macOS | 打开“终端”，运行 `sh 文件夹路径/bin/start-figboard.command` |
| Linux | 运行 `sh 文件夹路径/bin/figboard setup`，再运行 `sh 文件夹路径/bin/figboard serve --open` |

它会检查 Python 和浏览器，把使用说明装进找到的 AI 工具，然后在浏览器里打开画板（<http://127.0.0.1:8471/>）。那个窗口开着，画板就开着；关掉窗口，画板就停了。**以后每次用也是运行它。**

装完后，**把已经开着的 AI 会话关掉重开**，它才会读到使用说明。

## 装好后，走一轮

1. 在你的**论文文件夹**里打开 AI 工具，说：“把这篇论文的图放进 FigLoop。”还没有图就说：“用 FigLoop 给我的论文画一张方法图。”
2. AI 会列出论文里的图，并问数据放在哪。不确定就选论文文件夹里的 `figboard`。
3. 在画板里打开一张图，圈出要改的地方，写一句意见，点图上方的“提交”。
4. 回到 AI 工具，说：“处理 FigLoop 批注。”
5. 回到画板，看改前改后，点通过或退回。

不想来回切窗口，可以在画板右栏点“AI 对话”，让画板直接启动 Codex 或 Claude Code。这一项需要它们的**命令行版本**（终端里能运行 `codex` 或 `claude`，并且登录过）；只装了桌面应用的要另外装。

## 更新和挪动

- **更新**：对 AI 说“把 FigLoop 更新到最新版”。自己来的话：先关掉画板的窗口；用 git 克隆的运行 `git pull`，下载压缩包的用新文件夹替换旧的；再运行上面的启动文件，它会顺便更新 AI 工具里的使用说明。更新后刷新画板页面，把开着的 AI 会话重开。
- **挪动文件夹**：挪完重新运行一次启动文件。
- 你的图、批注和 Skills 不在 FigLoop 文件夹里，更新和挪动都不影响它们。

## 卸载

删掉这些就干净了：

- FigLoop 文件夹
- `~/.claude/skills/figboard` 和 `~/.codex/skills/figboard`（使用说明）
- `~/.figboard`（项目列表、你的个人 Skills 和界面改动、在画板里和 AI 说过的话）

每篇论文的 `figboard` 数据文件夹是你的图和批注，要不要删自己决定。`~` 是用户文件夹，Windows 上是 `C:\Users\你的用户名`。

## 遇到问题

| 看到什么 | 怎么办 |
|---|---|
| Windows 弹出“Windows 已保护你的电脑”或“无法验证发布者” | 从网上下载的启动文件都会这样。确认是从认识的人或原仓库拿到的，再点“更多信息”→“仍要运行” |
| `FigLoop needs Python 3.9 or newer` | 装一个 Python：<https://www.python.org/downloads/>，Windows 安装时勾选 “Add python.exe to PATH”。已经装了但找不到，就把环境变量 `FIGBOARD_PYTHON` 设成它的完整路径 |
| 没找到 Chrome 或 Edge | 画板照样能用，打开图时会补上缩略图。浏览器装在别处，就把环境变量 `FIGBOARD_BROWSER` 设成它的完整路径 |
| 端口 8471 被占用 | 运行 `bin\figboard.cmd serve --port 8472 --open`（macOS / Linux 用 `bin/figboard`） |
| AI 不知道 FigLoop 是什么 | 重开 AI 会话；还不行，重新运行一次启动文件，看它有没有找到你的 AI 工具 |
| macOS 双击 `start-figboard.command` 被拦住 | 按上表在“终端”里用 `sh` 运行 |
| “AI 对话”里说没找到 Codex 或 Claude Code | 装它的命令行版本，在终端里运行一次 `codex` 或 `claude` 并登录，然后重新启动画板 |
| 用的是别的 AI 工具 | 运行 `figboard install-skill --dir 它的技能文件夹`；没有技能文件夹的，让它直接读 `agents/figboard/SKILL.md` |

## 给 AI 的说明

用户让你安装时：

1. Windows 运行 `bin\figboard.cmd setup`，其他系统运行 `sh bin/figboard setup`。把输出里的问题用一句话告诉用户。不要替用户安装 Python 或浏览器，除非用户同意。
2. 在后台启动 `serve --open`，用你工具里“后台运行”的方式；做不到就请用户双击启动文件。
3. 告诉用户重开 AI 会话，并照着“装好后，走一轮”说清下一步。不要在这一步替用户建项目。

用户让你更新时：

1. 先看用户有没有改过 FigLoop 文件夹里的文件。改过就先告诉用户，不要覆盖。
2. 有 `.git` 的运行 `git pull --ff-only`。没有的，从 <https://github.com/wjz114/figloop> 下载最新版，把旧文件夹备份到旁边，再在原来的位置换成新的；文件夹的位置不要变。
3. 重新运行 `setup`。它说画板是“更新前的程序”时，只停掉这个画板的进程，再在后台运行 `serve`；停不了就请用户关掉画板窗口、再双击启动文件。
4. 告诉用户刷新画板页面、重开 AI 会话，并用一两句话说有什么新功能。
