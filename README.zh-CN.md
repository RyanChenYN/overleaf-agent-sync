# overleaf-agent-sync

[English](README.md)

<p align="center"><img src="assets/demo.svg" width="760" alt="overleaf-agent-sync：AI 助手读取、实时修改、核对并编译 Overleaf 项目"></p>

在终端里查看、修改和编译 Overleaf 项目，也可以交给 AI 编程助手（Antigravity、Codex 等）来做，**不需要输入密码，也不需要申请令牌**。只要运行一次 `overleaf-agent-sync login`：它会打开一个浏览器窗口，你在里面登录 Overleaf，会话就保存下来供以后使用。（如果你已经在用 VS Code 插件 [Overleaf Workshop](https://github.com/overleaf-workshop/overleaf-workshop)，工具会自动借用它的登录，这一步可以跳过。）

修改走的是 Overleaf 的实时协作通道，效果和在网页里打字一样：项目历史里能看到这次修改，正在打开项目的合作者也会实时看到。

## 功能

| 命令 | 作用 | 是否改动项目 |
| --- | --- | --- |
| `login`   | 打开一次浏览器，登录并保存会话 | 否 |
| `tree`    | 列出文件夹、文档和二进制文件，并标出主文档 | 否 |
| `pull`    | 把某个文件夹（或整个项目）下载到本地 | 否 |
| `verify`  | 把清单里的文件和项目逐字节比对 | 否 |
| `mkdir`   | 新建文件夹，已存在的跳过 | 是 |
| `rm`      | 删除文档、文件或文件夹；不加 `--yes` 时只列出将要删除的内容 | 仅加 `--yes` 时 |
| `push`    | 以最小改动更新已有文档，上传新文件和图片 | 是 |
| `compile` | 编译并保存 `output.pdf`、`output.log`、`output.blg`（以及 `.aux`、`.bbl`、`.synctex.gz`）；加 `--main` 可编译另一个主文件，编完自动切回 | 仅在用 `--main` 时临时改动 |
| `copy`    | 复制整个项目，例如用来做测试 | 新建一个项目 |
| `read`    | 打开本地阅读页：英文、中文或中英对照，并逐条审阅助手提出的改动；`--watch` 实时跟随合作者的修改，`--zh-pdf` 另外生成中文 PDF（见 [reader/README.md](reader/README.md)） | 否；`--zh-pdf` 会加入中文版的文件 |

内置的安全措施：

- **不会悄悄覆盖别人的修改。** 清单里每一项可以给一个 `base`（你这次修改所依据的版本）。如果项目里的内容已经不等于 `base`，说明期间有人改过，`push` 会在写入这个文件之前停下。
- **修改先自检。** 先用文本差异算法算出修改，在本地重放一遍，结果和新文本完全一致才发送。
- **遇到第一个失败就停止**，并报告已完成的部分。
- **删除很谨慎。** `rm` 默认只预览，加 `--yes` 才真正删除。它会先核对所有路径，有一个不存在就什么都不删；也不会删除主文档、包含主文档的文件夹或项目根目录。
- **凭据归你所有。** `login` 在一个临时浏览器配置里进行，只读取 Overleaf 自己的 Cookie，不碰你平时用的浏览器，也不碰其他网站。Cookie 和 CSRF 令牌只发给 Overleaf 服务器，从不打印；磁盘上唯一的一份是你主目录下的会话文件（`~/.overleaf-agent-sync/session.json`），以仅限本人读写的权限保存。

## 立刻开始 with Agent

把下面这句话复制给你的 AI 助手（Antigravity、Codex 等）：

```text
请按照 https://github.com/RyanChenYN/overleaf-agent-sync 的说明安装 overleaf-agent-sync，配置好其中的 SKILL.md，然后帮我连上我的 Overleaf 项目。
```

## 环境要求

- Node.js **22.5 或更新版本**（用到内置的 `node:sqlite`、`fetch` 和 `WebSocket`）。
- Git（`npm install` 要从 GitHub 下载 Overleaf 维护的 socket.io-client 分支）。
- 登录，二选一：
  - **`overleaf-agent-sync login`**（推荐）：需要本机装有 Chromium 内核的浏览器（Chrome、Edge、Brave 或 Chromium）；或
  - VS Code（或 Insiders、VSCodium、Cursor）里装好 **Overleaf Workshop** 插件并登录 Overleaf 账号（命令面板运行 `Overleaf: Login`）。

工具只在缺少时才向 Overleaf Workshop 借两样东西：登录（可用 `login` 代替）和两个代码库（可用 `npm install` 代替）。两样都准备好后，就不需要 VS Code。

## 安装

第一次使用，可以按[从零开始的操作指南](docs/getting-started.zh-CN.md)一步步来。

```bash
git clone https://github.com/RyanChenYN/overleaf-agent-sync.git
cd overleaf-agent-sync
npm install          # 安装那两个库；只有装了 Overleaf Workshop 插件时才可以跳过（会借用插件里的）
npm link             # 可选：让 overleaf-agent-sync 命令在任何目录都能用
```

不运行 `npm link` 时，用 `node bin/overleaf-agent-sync.js ...` 代替 `overleaf-agent-sync ...`。

## 用法

`<project>` 可以是项目 ID，也可以是项目网址（`https://www.overleaf.com/project/<id>`）。

```bash
overleaf-agent-sync login                                   # 做一次；打开浏览器，保存会话
overleaf-agent-sync tree    <project> [folder]
overleaf-agent-sync pull    <project> [folder] <localDir>
overleaf-agent-sync mkdir   <project> paper paper/figs
overleaf-agent-sync push    <project> manifest.json
overleaf-agent-sync verify  <project> manifest.json
overleaf-agent-sync compile <project> out/ [--main paper/main.tex] [--clear]
overleaf-agent-sync copy    <project> --name "test copy"
overleaf-agent-sync read    <project> [--watch] [--zh-pdf]  # 阅读页：http://localhost:8770
```

阅读页（oas Desk）需要先运行一次 `npm install --prefix reader`，详见 [reader/README.md](reader/README.md)。

<p align="center"><img src="assets/reader-demo.svg" width="760" alt="oas Desk：英文、中文或中英对照阅读，实时跟随合作者修改，审阅助手的改动，生成中文 PDF"></p>

选项：`--server <url>` 用于自建的 Overleaf（默认 `https://www.overleaf.com`）；`--browser <path>` 指定 `login` 用哪个浏览器（否则自动查找，也可用环境变量 `OAS_BROWSER`）；`--vscdb <path>` 用于自动找不到插件登录的情况。

### 清单（manifest）

`push` 和 `verify` 读取一个 JSON 文件列表，相对路径以清单文件所在目录为准。

```json
[
  { "path": "paper/sections/intro.tex", "local": "sections/intro.tex", "base": "backup/intro.tex" },
  { "path": "paper/figs/overview.pdf",  "local": "figs/overview.pdf" }
]
```

- `path`：Overleaf 项目里的文件路径，所在文件夹必须已存在（可用 `mkdir` 创建）。
- `local`：本地的新版本。
- `base`（可选，只对文档有效）：这次修改所依据的版本。

一次完整的流程：

```bash
overleaf-agent-sync pull   <project> paper backup/          # 1. 先下载快照，同时用作 base
# 2. 修改本地副本
overleaf-agent-sync push   <project> manifest.json          # 3. 写入
overleaf-agent-sync verify <project> manifest.json          # 4. 每一行都应是 MATCH
overleaf-agent-sync compile <project> out/                  # 5. 检查 PDF 和日志
```

退出码：`0` 成功；`1` 有文件不一致、推送中途停止或编译失败；`2` 其他错误；`3` 登录已过期（重新运行 `overleaf-agent-sync login`，或在 Overleaf Workshop 里重新登录）。

## 使用前请注意

- **这不是 Overleaf 的官方接口。** 它用的是网页编辑器的内部协议，Overleaf 随时可能修改。
- **Overleaf 的[可接受使用政策](https://www.overleaf.com/legal#Use)** 要求使用方式与"正常的人工操作"一致，不能把 Overleaf 当作外部系统的处理引擎或 API。请只在自己的项目上、以接近人工的频率使用；不要循环调用、批量操作大量项目，或把它当作某个服务的后端。使用后果由使用者自负。
- 不支持修订模式、批注、重命名和项目共享设置。

## 实现原理

0. `login` 用一个临时配置启动 Chromium 内核的浏览器，打开 Overleaf 登录页，通过 Chrome DevTools Protocol（Chrome 开发者工具协议）等你登录完成，然后只读取 Overleaf 的 Cookie 和 CSRF 令牌，保存到 `~/.overleaf-agent-sync/session.json`。如果没有这个文件，工具就退回到下面的 Overleaf Workshop 登录。
1. Overleaf Workshop 把登录信息存在 VS Code 的 SQLite 状态数据库里（`globalStorage/state.vscdb`，键名 `iamhyc.overleaf-workshop`）。`overleaf-agent-sync` 以只读方式打开它，取出会话 Cookie 和 CSRF 令牌。
2. 通过 Socket.IO 连接（Overleaf 维护的 socket.io-client 0.9 分支）加入项目，服务器返回项目文件树。文档用 `joinDoc` 读取，用 `applyOtUpdate` 修改；修改内容是用 diff-match-patch 算出的 OT 操作（操作变换，即"在某个位置插入或删除一段文字"）。
3. 建文件夹、上传、删除、下载二进制文件、编译和设置主文档，用的是网页编辑器同样的 HTTP 接口。

## 相关项目

[olcli](https://github.com/aloth/olcli)（功能完整的命令行工具，支持 git 远程和 MCP 服务器）、[claudeleaf](https://github.com/lonetis/claudeleaf)（实时编辑的 SDK、命令行和 MCP 服务器）、[Overleaf Workshop](https://github.com/overleaf-workshop/overleaf-workshop)（本工具依赖的 VS Code 插件）。

## 许可证

MIT。`overleaf-agent-sync` 不包含 Overleaf Workshop（AGPL-3.0）的任何代码。它只读取插件保存的登录信息；如果没有运行 `npm install`，会加载插件自带的两个第三方库：socket.io-client（MIT）和 diff-match-patch（Apache-2.0）。
