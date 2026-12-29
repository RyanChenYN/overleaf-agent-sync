# overleaf-agent-sync

[中文说明](README.zh-CN.md)

Read, edit and compile an Overleaf project from the terminal, or let an AI coding agent (Claude Code, Codex, ...) do it, **without typing a password or creating a token**. `overleaf-agent-sync` reuses the login that the [Overleaf Workshop](https://github.com/overleaf-workshop/overleaf-workshop) VS Code extension has already saved on your machine.

Edits go through Overleaf's real-time collaboration channel, exactly as if you typed them in the browser: they show up in the project history, and collaborators who have the project open see them live.

## What it can do

| Command | What it does | Changes the project? |
| --- | --- | --- |
| `tree`    | List folders, documents and binary files; marks the main document | no |
| `pull`    | Download a folder (or the whole project) to a local folder | no |
| `verify`  | Compare the files in a manifest with the project, byte by byte | no |
| `mkdir`   | Create folders; existing ones are skipped | yes |
| `push`    | Update existing documents with minimal edits, upload new files and images | yes |
| `compile` | Compile and save `output.pdf`, `output.log`, `output.blg`; `--main` compiles another main file and switches back afterwards | only temporarily, with `--main` |

Safety built in:

- **No silent overwrite.** Give each manifest entry a `base` (the version your edit started from). If the project copy no longer equals `base`, because someone else edited it meanwhile, `push` stops before writing anything for that file.
- **Self-checked edits.** The edit is computed as a diff and replayed locally; only if the replay gives exactly your new text is it sent.
- **Stops on the first failure** and reports what was done.
- **Credentials never leave memory**: the cookie and CSRF token are read from VS Code's local database, sent only to the Overleaf server, and never printed or written to disk.

## Requirements

- Node.js **22.5 or newer** (uses the built-in `node:sqlite`, `fetch` and `FormData`).
- VS Code (or Insiders, VSCodium, Cursor) with the **Overleaf Workshop** extension, logged in to your Overleaf account (command palette: `Overleaf: Login`).

## Install

```bash
git clone https://github.com/<you>/overleaf-agent-sync.git
cd overleaf-agent-sync
npm install          # optional: without it, overleaf-agent-sync borrows the same libraries from the Overleaf Workshop extension
npm link             # optional: makes the `overleaf-agent-sync` command available everywhere
```

Without `npm link`, run `node bin/overleaf-agent-sync.js ...` instead of `overleaf-agent-sync ...`.

## Usage

`<project>` is the project id or its URL (`https://www.overleaf.com/project/<id>`).

```bash
overleaf-agent-sync tree    <project> [folder]
overleaf-agent-sync pull    <project> [folder] <localDir>
overleaf-agent-sync mkdir   <project> paper paper/figs
overleaf-agent-sync push    <project> manifest.json
overleaf-agent-sync verify  <project> manifest.json
overleaf-agent-sync compile <project> out/ [--main paper/main.tex] [--clear]
```

Options: `--server <url>` for a self-hosted Overleaf (default `https://www.overleaf.com`), `--vscdb <path>` if the VS Code state database is not found automatically.

### Manifest

`push` and `verify` take a JSON list of files. Relative paths are resolved from the manifest's folder.

```json
[
  { "path": "paper/sections/intro.tex", "local": "sections/intro.tex", "base": "backup/intro.tex" },
  { "path": "paper/figs/overview.pdf",  "local": "figs/overview.pdf" }
]
```

- `path`: the file in the Overleaf project. Its folder must exist (use `mkdir`).
- `local`: your new version.
- `base` (optional, documents only): the version your edit started from.

A typical round trip:

```bash
overleaf-agent-sync pull   <project> paper backup/          # 1. snapshot; also serves as "base"
# 2. edit your local copy
overleaf-agent-sync push   <project> manifest.json          # 3. write
overleaf-agent-sync verify <project> manifest.json          # 4. every line should say MATCH
overleaf-agent-sync compile <project> out/                  # 5. check the PDF and log
```

Exit codes: `0` success, `1` some file did not match / a push stopped / compile failed, `2` other error, `3` session expired (log in again with Overleaf Workshop).

### Using it from an AI agent

[`SKILL.md`](SKILL.md) is a ready-made skill file describing the workflow above for Claude Code, Codex and similar agents. Put it where your agent discovers skills, or point the agent at it.

## Please read

- **This is not an official Overleaf API.** It speaks the same protocol as the web editor, which Overleaf can change at any time.
- **Overleaf's [Acceptable Use Policy](https://www.overleaf.com/legal#Use)** says use must be "consistent with normal, manual human interaction" and must not turn Overleaf into a processing engine or API for external systems. Use `overleaf-agent-sync` on your own projects at a human pace. Do not run it in loops, on many projects, or as a backend for a service. You are responsible for how you use it.
- Track changes, comments and project sharing are not supported. Files are never deleted.

## How it works

1. Overleaf Workshop stores its login in VS Code's SQLite state database (`globalStorage/state.vscdb`, key `iamhyc.overleaf-workshop`). `overleaf-agent-sync` opens it read-only and takes the session cookie and CSRF token.
2. A Socket.IO connection (Overleaf's fork of socket.io-client 0.9) joins the project. The server answers with the project tree. Documents are read with `joinDoc` and edited with `applyOtUpdate`, using operational-transformation edits (insert or delete text at a position) computed with diff-match-patch.
3. Folders, uploads, binary downloads, compiling and the main-document setting use the same HTTP endpoints as the web editor.

## Related projects

[olcli](https://github.com/aloth/olcli) (full CLI, git remote helper, MCP server), [claudeleaf](https://github.com/lonetis/claudeleaf) (real-time editing SDK, CLI and MCP server), [Overleaf Workshop](https://github.com/overleaf-workshop/overleaf-workshop) (the VS Code extension this tool relies on).

## License

MIT. `overleaf-agent-sync` contains no code from Overleaf Workshop (AGPL-3.0). It reads the login the extension saved and, if you skip `npm install`, loads two third-party libraries bundled with it: socket.io-client (MIT) and diff-match-patch (Apache-2.0).
