# 从零开始：让 AI 助手操作你的 Overleaf 项目

本指南从安装开始，一步步做到让 Claude Code 或 Codex 读取、修改和编译你的 Overleaf 项目。整个过程大约需要 10 分钟。

你需要准备：

- 一个 Overleaf 账号；
- 本机装有一个 Chromium 内核的浏览器（Chrome、Edge、Brave 或 Chromium，用于登录）；
- Git（用 `git clone` 下载代码时要用，Windows 从 <https://git-scm.com> 安装；不装的话，也可以在 GitHub 页面下载 ZIP 压缩包，解压后从第 2 步的第 2 条开始）；
- Claude Code 或 Codex，其中任意一个即可。

按本指南操作**不需要 VS Code**。工具原本要借用 VS Code 插件 Overleaf Workshop 的两样东西：登录和两个代码库。第 2 步的 `npm install` 装好代码库（连同阅读页 oas Desk 要用的库），第 3 步的 `login` 完成登录，这样两样都不用再借。

## 第 1 步：安装 Node.js

`overleaf-agent-sync` 需要 Node.js **22.5 或更新版本**。

1. 打开 <https://nodejs.org>，下载 LTS（长期支持）版本并安装。
2. 打开一个新的终端（Windows 上用 PowerShell），检查版本：

   ```bash
   node --version
   ```

   显示 `v22.5.0` 或更高即可。

## 第 2 步：安装 overleaf-agent-sync

1. 下载代码：

   ```bash
   git clone https://github.com/RyanChenYN/overleaf-agent-sync.git
   ```

2. 进入代码文件夹，安装依赖（`npm install` 这一步不能省），并注册成全局命令：

   ```bash
   cd overleaf-agent-sync
   npm install
   npm link
   ```

3. 检查是否安装成功：

   ```bash
   overleaf-agent-sync -h
   ```

   能看到用法说明就说明装好了。

## 第 3 步：登录 Overleaf（一条命令）

运行：

```bash
overleaf-agent-sync login
```

会发生这些事：

1. 自动弹出一个浏览器窗口，停在 Overleaf 登录页。
2. 你在这个窗口里正常登录自己的 Overleaf 账号。
3. 登录完成后，命令会自动读取登录凭证并保存，窗口随即关闭，终端显示 `Logged in to ...`。

这样就登录好了，之后的命令都会自动使用这个会话，**不需要每次都登录**。

关于这一步的几点说明：

- 这个窗口用的是一个**专用的浏览器配置**（`~/.overleaf-agent-sync/browser-profile`），和你平时用的浏览器完全分开，所以第一次打开是未登录状态，需要你自己登录。
- 登录时如果浏览器问要不要保存密码，可以选保存。这个配置会保留下来，下次运行 `login` 时浏览器会自动填好账号和密码，你只需点登录；想换账号时直接输入别的账号即可。工具每次都会先退出 Overleaf 再让你登录，不会替你自动登录。
- 它**只读取 Overleaf 这一个网站的 Cookie**，不碰你其他网站的登录。
- 凭证只保存在你自己电脑的 `~/.overleaf-agent-sync/session.json`，以仅限本人读写的权限存放，不会上传到任何地方。
- 如果本机装了多个浏览器、它选的那个不合你意，可以用 `overleaf-agent-sync login --browser <浏览器可执行文件路径>` 指定。

> 另一种登录方式：如果你本来就在 VS Code 里用 Overleaf Workshop 插件并登录了 Overleaf，那么可以跳过这一步，工具会自动借用插件里保存的登录。

## 第 4 步：试连你的项目

1. 在浏览器里打开要操作的 Overleaf 项目，复制地址栏里的网址，形如 `https://www.overleaf.com/project/<24 位项目 ID>`。
2. 运行（把 `<项目网址>` 换成刚才复制的）：

   ```bash
   overleaf-agent-sync tree <项目网址>
   ```

3. 看结果：
   - **正常：** 列出项目里的文件夹和文件，说明已经连通。这个命令只读取，不会改动项目。
   - **退出码 3（登录已过期）：** 重新运行第 3 步的 `login`。

## 第 5 步：把技能交给 AI 助手

仓库里的 `SKILL.md` 是一份技能（skill）说明文件，告诉助手怎么使用这个工具，以及哪些事情必须先问你。把它复制到助手读取技能的文件夹里即可。先在终端进入 overleaf-agent-sync 代码文件夹，再运行对应命令。

**Windows（PowerShell）：**

```powershell
# Claude Code
New-Item -ItemType Directory -Force "$HOME\.claude\skills\overleaf-agent-sync" | Out-Null
Copy-Item SKILL.md "$HOME\.claude\skills\overleaf-agent-sync\SKILL.md"
# Codex
New-Item -ItemType Directory -Force "$HOME\.codex\skills\overleaf-agent-sync" | Out-Null
Copy-Item SKILL.md "$HOME\.codex\skills\overleaf-agent-sync\SKILL.md"
```

**macOS / Linux：**

```bash
# Claude Code
mkdir -p ~/.claude/skills/overleaf-agent-sync && cp SKILL.md ~/.claude/skills/overleaf-agent-sync/
# Codex
mkdir -p ~/.codex/skills/overleaf-agent-sync && cp SKILL.md ~/.codex/skills/overleaf-agent-sync/
```

复制完成后，重新打开 Claude Code 或 Codex，新技能才会生效。

## 第 6 步：让助手开始工作

直接用自然语言告诉助手要做什么，并附上项目网址。例如：

> 用 overleaf-agent-sync 看一下这个 Overleaf 项目 `https://www.overleaf.com/project/...`，把引言第一段改得更简洁，改完编译检查一下。

助手会按下面的顺序工作：

1. 先用 `tree` 和 `pull` 读取项目，在本地修改。
2. **写入之前先征求你的同意**，并说明会改动哪些文件。
3. 你同意后，用 `push` 写入。如果你正在网页上打开这个项目，可以实时看到文字变化。
4. 用 `verify` 逐字节核对，每个文件都应显示 `MATCH`。
5. 用 `compile` 编译，并汇报编译结果。

助手不会替你登录（登录需要你本人在浏览器里操作）。如果它提示没有会话或登录过期，你自己运行一次第 3 步的 `login` 即可。

## 常见问题

| 现象 | 原因与处理 |
| --- | --- |
| `login` 说找不到浏览器 | 本机没有 Chromium 内核的浏览器，或装在了非默认位置。装一个 Chrome/Edge，或用 `login --browser <路径>` 指定。 |
| 退出码 3，或提示登录过期 | 会话失效了。重新运行 `overleaf-agent-sync login`。 |
| `STOP: the project copy differs from "base"` | 你读取之后，有人改过这个文件。让助手重新 `pull`，在最新内容上重做修改。 |
| 提示 `node:sqlite` 不存在 | Node.js 版本太低。升级到 22.5 或更新版本。 |
| 用的是自建的 Overleaf | 运行命令时加上 `--server <你的服务器地址>`，`login` 也一样。 |

## 使用须知

这个工具使用的是 Overleaf 网页编辑器的内部接口，不是官方 API。Overleaf 的使用政策要求，使用方式要与正常的人工操作一致。所以请：

- 只操作你自己的项目；
- 以接近人工的频率使用，不要循环调用或批量处理大量项目。
