# overleaf-agent-sync

[中文说明](README.zh-CN.md)

<p align="center"><img src="assets/demo.svg" width="760" alt="overleaf-agent-sync: an AI agent reads, edits live, verifies and compiles an Overleaf project"></p>

Read, edit and compile an Overleaf project from the terminal, or let an AI coding agent (Antigravity, Codex, ...) do it, **without typing a password or creating a token**. Run `overleaf-agent-sync login` once: a browser window opens, you log in to Overleaf, and the session is saved for later. (If you already use the [Overleaf Workshop](https://github.com/overleaf-workshop/overleaf-workshop) VS Code extension, its login is reused automatically and you can skip `login`.)

Edits go through Overleaf's real-time collaboration channel, exactly as if you typed them in the browser: they show up in the project history, and collaborators who have the project open see them live.

## What it can do

| Command | What it does | Changes the project? |
| --- | --- | --- |
| `login`   | Open a browser once, log in, and save the session | no |
| `tree`    | List folders, documents and binary files; marks the main document | no |
| `pull`    | Download a folder (or the whole project) to a local folder | no |
| `verify`  | Compare the files in a manifest with the project, byte by byte | no |
| `mkdir`   | Create folders; existing ones are skipped | yes |
| `rm`      | Delete documents, files or folders. Without `--yes` it only lists what would be deleted | only with `--yes` |
| `push`    | Update existing documents with minimal edits, upload new files and images | yes |
| `compile` | Compile and save `output.pdf`, `output.log`, `output.blg` (and `.aux`, `.bbl`, `.synctex.gz`); `--main` compiles another main file and switches back afterwards | only temporarily, with `--main` |
| `copy`    | Copy the whole project, e.g. to test on | creates a new project |
| `read`    | Open a local reading page: English, Chinese or side by side, with review of the agent's proposed edits; `--watch` follows co-authors' edits live, `--zh-pdf` adds a Chinese PDF ([desk/README.md](desk/README.md)) | no; `--zh-pdf` adds the Chinese version's files |

Safety built in:

- **No silent overwrite.** Give each manifest entry a `base` (the version your edit started from). If the project copy no longer equals `base`, because someone else edited it meanwhile, `push` stops before writing anything for that file.
- **Self-checked edits.** The edit is computed as a diff and replayed locally; only if the replay gives exactly your new text is it sent.
- **Stops on the first failure** and reports what was done.
- **Careful deletes.** `rm` previews by default and deletes only with `--yes`. It checks every path first and deletes nothing if one is missing, and it refuses to delete the main document, a folder holding it, or the project root.
- **Credentials stay yours.** `login` reads only Overleaf's own cookies, in a throwaway browser profile that never touches your normal browser or any other site. The cookie and CSRF token are sent only to the Overleaf server and never printed; the single copy on disk is the session file in your home directory (`~/.overleaf-agent-sync/session.json`), written with owner-only permissions.

## Get started with your Agent

Copy this sentence to your AI agent (Antigravity, Codex, ...):

```text
Install overleaf-agent-sync following https://github.com/RyanChenYN/overleaf-agent-sync, set up its SKILL.md, then connect me to my Overleaf project.
```

## Requirements

- Node.js **22.5 or newer** (uses the built-in `node:sqlite`, `fetch` and `WebSocket`).
- Git, only to clone the repository (downloading it as a ZIP from GitHub works as well).
- A login, by either route:
  - **`overleaf-agent-sync login`** (recommended): needs a Chromium-based browser (Chrome, Edge, Brave or Chromium) installed; or
  - the **Overleaf Workshop** VS Code extension, logged in to your Overleaf account (command palette: `Overleaf: Login`).

The tool takes two things from Overleaf Workshop only as fallbacks: the login (replaced by `login`) and two libraries (replaced by `npm install`). With both done, VS Code is not needed.

## Install

```bash
git clone https://github.com/RyanChenYN/overleaf-agent-sync.git
cd overleaf-agent-sync
npm install          # installs the two libraries; skip it only if Overleaf Workshop is installed (they are borrowed from it)
npm link             # optional: makes the `overleaf-agent-sync` command available everywhere
```

Without `npm link`, run `node bin/overleaf-agent-sync.js ...` instead of `overleaf-agent-sync ...`.

## Usage

`<project>` is the project id or its URL (`https://www.overleaf.com/project/<id>`).

```bash
overleaf-agent-sync login                                   # once; opens a browser, saves the session
overleaf-agent-sync tree    <project> [folder]
overleaf-agent-sync pull    <project> [folder] <localDir>
overleaf-agent-sync mkdir   <project> paper paper/figs
overleaf-agent-sync push    <project> manifest.json
overleaf-agent-sync verify  <project> manifest.json
overleaf-agent-sync compile <project> out/ [--main paper/main.tex] [--clear]
overleaf-agent-sync copy    <project> --name "test copy"
overleaf-agent-sync read    <project> [--watch] [--zh-pdf]  # reading page at http://localhost:8770
```

The reading page (oas Desk) needs a one-time `npm install --prefix desk`; see [desk/README.md](desk/README.md).

<p align="center"><img src="assets/desk-demo.svg" width="760" alt="oas Desk: read the paper in English, Chinese or side by side, follow co-authors live, review the agent's edits, and get a Chinese PDF"></p>

Options: `--server <url>` for a self-hosted Overleaf (default `https://www.overleaf.com`); `--browser <path>` to pick the browser for `login` (otherwise auto-detected, or set `OAS_BROWSER`); `--vscdb <path>` if the extension login is not found automatically.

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

Exit codes: `0` success, `1` some file did not match / a push stopped / compile failed, `2` other error, `3` session expired (run `overleaf-agent-sync login` again, or log in again with Overleaf Workshop).

## Please read

- **This is not an official Overleaf API.** It speaks the same protocol as the web editor, which Overleaf can change at any time.
- **Overleaf's [Acceptable Use Policy](https://www.overleaf.com/legal#Use)** says use must be "consistent with normal, manual human interaction" and must not turn Overleaf into a processing engine or API for external systems. Use `overleaf-agent-sync` on your own projects at a human pace. Do not run it in loops, on many projects, or as a backend for a service. You are responsible for how you use it.
- Track changes, comments, renaming and project sharing are not supported.

## How it works

0. `login` launches a Chromium-based browser with a throwaway profile at the Overleaf login page, waits (over the Chrome DevTools Protocol) until you have signed in, then reads only Overleaf's cookies and CSRF token and saves them to `~/.overleaf-agent-sync/session.json`. If that file is absent, the tool falls back to the Overleaf Workshop login below.
1. Overleaf Workshop stores its login in VS Code's SQLite state database (`globalStorage/state.vscdb`, key `iamhyc.overleaf-workshop`). `overleaf-agent-sync` opens it read-only and takes the session cookie and CSRF token.
2. A Socket.IO connection (Overleaf's fork of socket.io-client 0.9) joins the project. The server answers with the project tree. Documents are read with `joinDoc` and edited with `applyOtUpdate`, using operational-transformation edits (insert or delete text at a position) computed with diff-match-patch.
3. Folders, uploads, deletes, binary downloads, compiling and the main-document setting use the same HTTP endpoints as the web editor.

## Related projects

[olcli](https://github.com/aloth/olcli) (full CLI, git remote helper, MCP server), [claudeleaf](https://github.com/lonetis/claudeleaf) (real-time editing SDK, CLI and MCP server), [Overleaf Workshop](https://github.com/overleaf-workshop/overleaf-workshop) (the VS Code extension whose login and libraries this tool can fall back on).

## License

MIT. `overleaf-agent-sync` contains no code from Overleaf Workshop (AGPL-3.0). It reads the login the extension saved and, if you skip `npm install`, loads two third-party libraries bundled with it: socket.io-client (MIT) and diff-match-patch (Apache-2.0).
