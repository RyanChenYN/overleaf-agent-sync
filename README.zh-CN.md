<p align="center"><img src="assets/banner.svg" width="760" alt="overleaf-agent-sync"></p>

<p align="center"><b>让 Agent 直接读写、编译你的 Overleaf 论文。<br>实时中英对照显示论文和 Agent 的改动，方便你逐条审批。<br>无需 Overleaf 付费会员。</b></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT 许可证"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022.5-339933?logo=nodedotjs&logoColor=white" alt="Node.js 22.5 或更新">
  <a href="README.md"><img src="https://img.shields.io/badge/English-README-blue" alt="English README"></a>
</p>

## 更新

- **2027-01-01** oas Desk：直接在正文里审阅 Agent 的改动，生成干净的中文 PDF；安装不再需要 Git。
- **2026-12-31** 阅读页：英文、中文或中英对照，实时跟随合作者修改，逐条审阅改动。浏览器一键登录；新增 `rm`。
- **2026-12-29** 首次发布。

## 亮点

<p align="center"><img src="assets/demo.svg" width="760" alt="overleaf-agent-sync：AI 助手读取、实时修改、核对并编译 Overleaf 项目"></p>

1. **Agent 直接在真实项目上工作。** 读取、修改、编译都走 Overleaf 的实时协作通道，和在网页里打字一样：修改会进入项目历史，正在打开论文的合作者也能实时看到。
2. **实时中英对照阅读。** oas Desk 可以用英文、中文或中英对照阅读整篇论文，合作者一改，页面就跟着更新。
3. **逐条审批改动。** Agent 的改动直接标在它修改的句子上，点一下就能接受、拒绝或给出指导；只有你接受的改动才会写回 Overleaf。
4. **无需 Overleaf 付费会员。** Overleaf 的 Git 集成和 GitHub 同步都是付费功能，本工具在免费账号上就能用。
5. **写入可靠。** 别人改过的文件不会被悄悄覆盖，每次写入后都和项目逐字节核对，删除前先预览。

## 目录

- [交给你的 Agent](#交给你的-agent)
- [安装](#安装)
- [用法](#用法)
- [oas Desk](#oas-desk)
- [使用前请注意](#使用前请注意)
- [参考](#参考)
- [相关项目](#相关项目)
- [许可证](#许可证)

## 交给你的 Agent

把下面这句话复制给你的 AI 助手（Codex、Antigravity 等）：

```text
请按照 https://github.com/RyanChenYN/overleaf-agent-sync 的说明安装 overleaf-agent-sync，配置好其中的 SKILL.md，然后帮我连上我的 Overleaf 项目。
```

## 安装

第一次使用，可以按[从零开始的操作指南](docs/getting-started.zh-CN.md)一步步来。

**1. 环境要求**

- Node.js **22.5 或更新版本**。
- 一个 Chromium 内核的浏览器（Chrome、Edge、Brave 或 Chromium），登录时用一次。
- Git：只在用 `git clone` 下载代码时需要，也可以在 GitHub 页面下载 ZIP 压缩包。

**2. 安装**

```bash
git clone https://github.com/RyanChenYN/overleaf-agent-sync.git
cd overleaf-agent-sync
npm install
npm link             # 可选：让 overleaf-agent-sync 命令在任何目录都能用
```

不运行 `npm link` 时，用 `node bin/overleaf-agent-sync.js ...` 代替 `overleaf-agent-sync ...`。

**3. 登录一次**

```bash
overleaf-agent-sync login
```

它会打开一个浏览器窗口，显示 Overleaf 登录页；你登录之后，会话就保存下来，以后一直沿用。这个窗口有自己固定的浏览器配置：如果你让浏览器保存了密码，下次登录时它会自动填好；但仍由你自己点登录，所以可以换账号。如果你在用 VS Code 插件 [Overleaf Workshop](https://github.com/overleaf-workshop/overleaf-workshop) 并已登录，工具会自动借用它的登录，这一步可以跳过。

## 用法

`<project>` 可以是项目 ID，也可以是项目网址（`https://www.overleaf.com/project/<id>`）。

| 命令 | 作用 | 是否改动项目 |
| --- | --- | --- |
| `tree <project> [folder]` | 列出文件夹、文档和二进制文件，并标出主文档 | 否 |
| `pull <project> [folder] <localDir>` | 把某个文件夹（或整个项目）下载到本地 | 否 |
| `verify <project> manifest.json` | 把清单里的文件和项目逐字节比对 | 否 |
| `mkdir <project> <folder>...` | 新建文件夹，已存在的跳过 | 是 |
| `rm <project> <path>... [--yes]` | 删除文档、文件或文件夹；不加 `--yes` 时只列出将要删除的内容 | 仅加 `--yes` 时 |
| `push <project> manifest.json` | 以最小改动更新文档，上传新文件和图片 | 是 |
| `compile <project> <outDir> [--main <file>]` | 编译并保存 PDF 和日志；加 `--main` 可编译另一个主文件，编完自动切回 | 仅在用 `--main` 时，编译期间临时改动 |
| `copy <project> --name "test copy"` | 复制整个项目，例如用来做测试 | 新建一个项目 |
| `read <project> [--watch] [--zh-pdf]` | 打开 oas Desk：`http://localhost:8770` | 否；`--zh-pdf` 会加入中文版的文件 |

一次完整的流程：

```bash
overleaf-agent-sync pull    <project> paper backup/      # 1. 先下载快照，同时用作 base
# 2. 修改本地副本
overleaf-agent-sync push    <project> manifest.json      # 3. 写入
overleaf-agent-sync verify  <project> manifest.json      # 4. 每一行都应是 MATCH
overleaf-agent-sync compile <project> out/               # 5. 检查 PDF 和日志
```

## oas Desk

<p align="center"><img src="assets/desk-demo.svg" width="760" alt="oas Desk：英文、中文或中英对照阅读，实时跟随合作者修改，审阅助手的改动，生成中文 PDF"></p>

oas Desk 是论文的本地阅读页，`npm install` 时会一起装好。运行 `overleaf-agent-sync read <project>` 即可打开。

- **三种读法。** 英文、中文或中英对照；编号、引用和图片都来自 Overleaf 的编译结果，本机不需要安装 TeX。
- **实时更新。** 加 `--watch` 后，页面会自己跟上合作者的修改。
- **在正文里审阅。** Agent 的改动带固定编号，标在它修改的句子上。可以接受、拒绝，或告诉 Agent 怎么改；也可以在正文里划选任意一段，点出现的“指导”按钮让 Agent 改这里，或者点“改写”自己改；写回之前，任何决定都可以撤回。点眼睛按钮可以隐藏标记，干净地阅读。
- **中文 PDF。** `--zh-pdf` 在 Overleaf 上用论文自己的模板编译整篇中文版。编译时长上限取决于项目所有者的套餐，免费账号编译长论文可能超时。

给 Agent 和用户的详细说明：[desk/README.md](desk/README.md)（英文）。

## 使用前请注意

- **这不是 Overleaf 的官方接口。** 它用的是网页编辑器的内部协议，Overleaf 随时可能修改。
- **Overleaf 的[可接受使用政策](https://www.overleaf.com/legal#Use)** 要求使用方式与"正常的人工操作"一致，不能把 Overleaf 当作外部系统的处理引擎或 API。请只在自己的项目上、以接近人工的频率使用；不要循环调用、批量操作大量项目，或把它当作某个服务的后端。使用后果由使用者自负。
- **登录信息只留在你的电脑上。** `login` 在一个独立于你日常浏览器的专用配置里进行，只读取 Overleaf 自己的 Cookie，读完后再从这个配置里清除。Cookie 和 CSRF 令牌只发给 Overleaf 服务器，从不打印；磁盘上唯一的一份是 `~/.overleaf-agent-sync/session.json`，只有你本人可以读取。
- 不支持修订模式、批注、重命名和项目共享设置。

## 参考

<details>
<summary><b>清单（manifest）</b>：<code>push</code> 和 <code>verify</code> 读取的文件列表</summary>

相对路径以清单文件所在目录为准。

```json
[
  { "path": "paper/sections/intro.tex", "local": "sections/intro.tex", "base": "backup/intro.tex" },
  { "path": "paper/figs/overview.pdf",  "local": "figs/overview.pdf" }
]
```

- `path`：Overleaf 项目里的文件路径，所在文件夹必须已存在（可用 `mkdir` 创建）。
- `local`：本地的新版本。
- `base`（可选，只对文档有效）：这次修改所依据的版本。如果项目里的内容已经不等于 `base`，说明期间有人改过，`push` 会在写入这个文件之前停下。

</details>

<details>
<summary><b>安全措施</b></summary>

- **不会悄悄覆盖：** 见上面的 `base`。
- **修改先自检。** 先用文本差异算法算出修改，在本地重放一遍，结果和新文本完全一致才发送。
- **遇到第一个失败就停止**，并报告已完成的部分。
- **删除很谨慎。** `rm` 默认只预览，加 `--yes` 才真正删除。它会先核对所有路径，有一个不存在就什么都不删；也不会删除主文档、包含主文档的文件夹或项目根目录。

</details>

<details>
<summary><b>选项和退出码</b></summary>

- `--server <url>`：自建的 Overleaf（默认 `https://www.overleaf.com`）。
- `--browser <path>`：`login` 用哪个浏览器（否则自动查找，也可用环境变量 `OAS_BROWSER`）。
- `--vscdb <path>`：自动找不到 Overleaf Workshop 登录时，指定它的位置。
- `compile --clear`：先清除 Overleaf 缓存的编译结果。

退出码：`0` 成功；`1` 有文件不一致、推送中途停止或编译失败；`2` 其他错误；`3` 登录已过期（重新运行 `overleaf-agent-sync login`）。

</details>

<details>
<summary><b>实现原理</b></summary>

1. `login` 用一个专用配置（`~/.overleaf-agent-sync/browser-profile`，保留下来以便记住密码，每次登录前后都清除 Overleaf 的 Cookie）启动 Chromium 内核的浏览器，打开 Overleaf 登录页，通过 Chrome DevTools Protocol（Chrome 开发者工具协议）等你登录完成，然后只读取 Overleaf 的 Cookie 和 CSRF 令牌并保存。没有这个文件时，工具退回到 Overleaf Workshop 的登录，以只读方式从 VS Code 的状态数据库里读取。
2. 通过 Socket.IO 连接（Overleaf 维护的 socket.io-client 0.9 分支）加入项目，服务器返回项目文件树。文档用 `joinDoc` 读取，用 `applyOtUpdate` 修改；修改内容是用 diff-match-patch 算出的 OT 操作（操作变换，即"在某个位置插入或删除一段文字"）。
3. 建文件夹、上传、删除、下载二进制文件、编译和设置主文档，用的是网页编辑器同样的 HTTP 接口。

</details>

## 相关项目

[olcli](https://github.com/aloth/olcli)（功能完整的命令行工具，支持 git 远程和 MCP 服务器）、[claudeleaf](https://github.com/lonetis/claudeleaf)（实时编辑的 SDK、命令行和 MCP 服务器）、[Overleaf Workshop](https://github.com/overleaf-workshop/overleaf-workshop)（VS Code 插件，本工具在缺少登录或代码库时可以借用它的）。

## 许可证

MIT。`overleaf-agent-sync` 不包含 Overleaf Workshop（AGPL-3.0）的任何代码。它可以读取插件保存的登录信息；如果没有运行 `npm install`，会加载插件自带的两个第三方库：socket.io-client（MIT）和 diff-match-patch（Apache-2.0）。
