# overleaf-agent-sync

[English](README.md)

在终端里查看、修改和编译 Overleaf 项目，也可以交给 AI 编程助手（Claude Code、Codex 等）来做，**不需要输入密码，也不需要申请令牌**。`overleaf-agent-sync` 直接借用 VS Code 插件 [Overleaf Workshop](https://github.com/overleaf-workshop/overleaf-workshop) 已经保存在本机的登录。

修改走的是 Overleaf 的实时协作通道，效果和在网页里打字一样：项目历史里能看到这次修改，正在打开项目的合作者也会实时看到。

## 功能

| 命令 | 作用 | 是否改动项目 |
| --- | --- | --- |
| `tree`    | 列出文件夹、文档和二进制文件，并标出主文档 | 否 |
| `pull`    | 把某个文件夹（或整个项目）下载到本地 | 否 |
| `verify`  | 把清单里的文件和项目逐字节比对 | 否 |
| `mkdir`   | 新建文件夹，已存在的跳过 | 是 |
| `push`    | 以最小改动更新已有文档，上传新文件和图片 | 是 |
| `compile` | 编译并保存 `output.pdf`、`output.log`、`output.blg`；加 `--main` 可编译另一个主文件，编完自动切回 | 仅在用 `--main` 时临时改动 |

内置的安全措施：

- **不会悄悄覆盖别人的修改。** 清单里每一项可以给一个 `base`（你这次修改所依据的版本）。如果项目里的内容已经不等于 `base`，说明期间有人改过，`push` 会在写入这个文件之前停下。
- **修改先自检。** 先用文本差异算法算出修改，在本地重放一遍，结果和新文本完全一致才发送。
- **遇到第一个失败就停止**，并报告已完成的部分。
- **凭据只在内存里使用**：Cookie 和 CSRF 令牌从 VS Code 的本地数据库读取，只发给 Overleaf 服务器，不打印、不写入文件。

## 环境要求

- Node.js **22.5 或更新版本**（用到内置的 `node:sqlite`、`fetch` 和 `FormData`）。
- VS Code（或 Insiders、VSCodium、Cursor），装好 **Overleaf Workshop** 插件并登录 Overleaf 账号（命令面板运行 `Overleaf: Login`）。

## 安装

```bash
git clone https://github.com/<you>/overleaf-agent-sync.git
cd overleaf-agent-sync
npm install          # 可选：不装的话，overleaf-agent-sync 会借用 Overleaf Workshop 插件里自带的同样两个库
npm link             # 可选：让 overleaf-agent-sync 命令在任何目录都能用
```

不运行 `npm link` 时，用 `node bin/overleaf-agent-sync.js ...` 代替 `overleaf-agent-sync ...`。

## 用法

`<project>` 可以是项目 ID，也可以是项目网址（`https://www.overleaf.com/project/<id>`）。

```bash
overleaf-agent-sync tree    <project> [folder]
overleaf-agent-sync pull    <project> [folder] <localDir>
overleaf-agent-sync mkdir   <project> paper paper/figs
overleaf-agent-sync push    <project> manifest.json
overleaf-agent-sync verify  <project> manifest.json
overleaf-agent-sync compile <project> out/ [--main paper/main.tex] [--clear]
```

选项：`--server <url>` 用于自建的 Overleaf（默认 `https://www.overleaf.com`）；`--vscdb <path>` 用于自动找不到 VS Code 状态数据库的情况。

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

退出码：`0` 成功；`1` 有文件不一致、推送中途停止或编译失败；`2` 其他错误；`3` 登录已过期（在 Overleaf Workshop 里重新登录）。

### 给 AI 助手用

[`SKILL.md`](SKILL.md) 是写好的技能（skill）说明文件，向 Claude Code、Codex 等助手描述上面的流程。把它放到助手能发现技能的位置，或者直接告诉助手去读它。

## 使用前请注意

- **这不是 Overleaf 的官方接口。** 它用的是网页编辑器的内部协议，Overleaf 随时可能修改。
- **Overleaf 的[可接受使用政策](https://www.overleaf.com/legal#Use)** 要求使用方式与"正常的人工操作"一致，不能把 Overleaf 当作外部系统的处理引擎或 API。请只在自己的项目上、以接近人工的频率使用；不要循环调用、批量操作大量项目，或把它当作某个服务的后端。使用后果由使用者自负。
- 不支持修订模式、批注和项目共享设置；不会删除任何文件。

## 实现原理

1. Overleaf Workshop 把登录信息存在 VS Code 的 SQLite 状态数据库里（`globalStorage/state.vscdb`，键名 `iamhyc.overleaf-workshop`）。`overleaf-agent-sync` 以只读方式打开它，取出会话 Cookie 和 CSRF 令牌。
2. 通过 Socket.IO 连接（Overleaf 维护的 socket.io-client 0.9 分支）加入项目，服务器返回项目文件树。文档用 `joinDoc` 读取，用 `applyOtUpdate` 修改；修改内容是用 diff-match-patch 算出的 OT 操作（操作变换，即"在某个位置插入或删除一段文字"）。
3. 建文件夹、上传、下载二进制文件、编译和设置主文档，用的是网页编辑器同样的 HTTP 接口。

## 相关项目

[olcli](https://github.com/aloth/olcli)（功能完整的命令行工具，支持 git 远程和 MCP 服务器）、[claudeleaf](https://github.com/lonetis/claudeleaf)（实时编辑的 SDK、命令行和 MCP 服务器）、[Overleaf Workshop](https://github.com/overleaf-workshop/overleaf-workshop)（本工具依赖的 VS Code 插件）。

## 许可证

MIT。`overleaf-agent-sync` 不包含 Overleaf Workshop（AGPL-3.0）的任何代码。它只读取插件保存的登录信息；如果没有运行 `npm install`，会加载插件自带的两个第三方库：socket.io-client（MIT）和 diff-match-patch（Apache-2.0）。
