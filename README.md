<p align="center"><img src="assets/banner.svg" width="760" alt="overleaf-agent-sync"></p>

<p align="center"><b>Let your agent read, edit and compile your Overleaf paper.<br>Follow the paper and the agent's edits live, in English and Chinese side by side, and approve each edit.<br>No Overleaf Premium needed.</b></p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-green" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/node-%E2%89%A5%2022.5-339933?logo=nodedotjs&logoColor=white" alt="Node.js 22.5 or newer">
  <a href="README.zh-CN.md"><img src="https://img.shields.io/badge/%E4%B8%AD%E6%96%87-README-red" alt="中文说明"></a>
</p>

## Updates

- **2027-01-01** oas Desk: review the agent's edits right in the text, get a clean Chinese PDF; installing no longer needs Git.
- **2026-12-31** The reading page: English, Chinese or side by side, live co-author edits, review of proposed edits. One-command browser login; `rm`.
- **2026-12-29** First release.

## Highlights

<p align="center"><img src="assets/demo.svg" width="760" alt="overleaf-agent-sync: an AI agent reads, edits live, verifies and compiles an Overleaf project"></p>

1. **Your agent works on the real project.** It reads, edits and compiles through Overleaf's real-time collaboration channel, exactly like typing in the browser: edits land in the project history, and co-authors who have the paper open see them live.
2. **Read the paper in English and Chinese, live.** oas Desk shows the whole paper in English, Chinese or side by side, and follows co-authors' edits as they happen.
3. **Approve each edit.** The agent's edits are marked on the sentences they change. Click one to accept, reject or guide it; only accepted edits are written back to Overleaf.
4. **No Overleaf Premium needed.** Overleaf's Git integration and GitHub sync are premium features; this tool works on a free account.
5. **Writes you can trust.** A file someone else changed is never silently overwritten, every write is checked against the project byte by byte, and deletes are previewed first.

## Contents

- [Get started with your agent](#get-started-with-your-agent)
- [Install](#install)
- [Usage](#usage)
- [oas Desk](#oas-desk)
- [Please read](#please-read)
- [Reference](#reference)
- [Related projects](#related-projects)
- [License](#license)

## Get started with your agent

Copy this sentence to your AI agent (Codex, Antigravity, ...):

```text
Install overleaf-agent-sync following https://github.com/RyanChenYN/overleaf-agent-sync, set up its SKILL.md, then connect me to my Overleaf project.
```

## Install

**1. Requirements**

- Node.js **22.5 or newer**.
- A Chromium-based browser (Chrome, Edge, Brave or Chromium), used once to log in.
- Git, only to clone the repository; downloading the ZIP from GitHub works as well.

**2. Install**

```bash
git clone https://github.com/RyanChenYN/overleaf-agent-sync.git
cd overleaf-agent-sync
npm install
npm link             # optional: makes the `overleaf-agent-sync` command available everywhere
```

Without `npm link`, run `node bin/overleaf-agent-sync.js ...` instead of `overleaf-agent-sync ...`.

**3. Log in once**

```bash
overleaf-agent-sync login
```

A browser window opens at the Overleaf login page; after you sign in, the session is saved and reused from then on. The window keeps its own browser profile, so if you let the browser save your password, it fills it in the next time you log in; you still sign in yourself, so you can switch account. If you use the [Overleaf Workshop](https://github.com/overleaf-workshop/overleaf-workshop) VS Code extension and are logged in there, its login is picked up automatically and this step can be skipped.

## Usage

`<project>` is the project id or its URL (`https://www.overleaf.com/project/<id>`).

| Command | What it does | Changes the project? |
| --- | --- | --- |
| `tree <project> [folder]` | List folders, documents and binary files; marks the main document | no |
| `pull <project> [folder] <localDir>` | Download a folder (or the whole project) | no |
| `verify <project> manifest.json` | Compare the files in a manifest with the project, byte by byte | no |
| `mkdir <project> <folder>...` | Create folders; existing ones are skipped | yes |
| `rm <project> <path>... [--yes]` | Delete documents, files or folders; without `--yes` it only lists what would go | only with `--yes` |
| `push <project> manifest.json` | Update documents with minimal edits, upload new files and images | yes |
| `compile <project> <outDir> [--main <file>]` | Compile and save the PDF and logs; `--main` compiles another main file and switches back | only for the length of one compile, with `--main` |
| `copy <project> --name "test copy"` | Copy the whole project, e.g. to test on | creates a new project |
| `read <project> [--watch] [--zh-pdf]` | Open oas Desk at `http://localhost:8770` | no; `--zh-pdf` adds the Chinese version's files |

A typical round trip:

```bash
overleaf-agent-sync pull    <project> paper backup/      # 1. snapshot; also serves as "base"
# 2. edit your local copy
overleaf-agent-sync push    <project> manifest.json      # 3. write
overleaf-agent-sync verify  <project> manifest.json      # 4. every line should say MATCH
overleaf-agent-sync compile <project> out/               # 5. check the PDF and log
```

## oas Desk

<p align="center"><img src="assets/desk-demo.svg" width="760" alt="oas Desk: read the paper in English, Chinese or side by side, follow co-authors live, review the agent's edits, and get a Chinese PDF"></p>

oas Desk is a local reading page for your paper, installed together with the rest by `npm install`. Open it with `overleaf-agent-sync read <project>`.

- **Three ways to read.** English, Chinese, or both side by side, with the paper's own numbering, citations and figures from Overleaf's compile; no local TeX needed.
- **Live.** With `--watch` the page follows co-authors' edits by itself.
- **Review in the text.** The agent's edits are numbered and marked on the sentences they change. Accept, reject, or tell the agent what to change; select any passage to ask for a change there, or rewrite it yourself with 改写; a decision can be withdrawn until it is written back. The eye button hides the marks for a clean read.
- **Chinese PDF.** `--zh-pdf` compiles the whole paper in Chinese on Overleaf, in the paper's own template. Compile time follows the project owner's plan, so on a free plan a long paper may time out.

Details for agents and users: [desk/README.md](desk/README.md).

## Please read

- **This is not an official Overleaf API.** It speaks the same protocol as the web editor, which Overleaf can change at any time.
- **Overleaf's [Acceptable Use Policy](https://www.overleaf.com/legal#Use)** says use must be "consistent with normal, manual human interaction" and must not turn Overleaf into a processing engine or API for external systems. Use it on your own projects at a human pace. Do not run it in loops, on many projects, or as a backend for a service. You are responsible for how you use it.
- **Your login stays on your machine.** `login` uses a browser profile of its own, separate from your everyday one, and reads only Overleaf's own cookies; it clears them from that profile again afterwards. The cookie and CSRF token are sent only to the Overleaf server and never printed; the single copy on disk is `~/.overleaf-agent-sync/session.json`, readable only by you.
- Track changes, comments, renaming and project sharing are not supported.

## Reference

<details>
<summary><b>Manifest</b> (the file list for <code>push</code> and <code>verify</code>)</summary>

Relative paths are resolved from the manifest's folder.

```json
[
  { "path": "paper/sections/intro.tex", "local": "sections/intro.tex", "base": "backup/intro.tex" },
  { "path": "paper/figs/overview.pdf",  "local": "figs/overview.pdf" }
]
```

- `path`: the file in the Overleaf project. Its folder must exist (use `mkdir`).
- `local`: your new version.
- `base` (optional, documents only): the version your edit started from. If the project copy no longer equals `base`, because someone else edited it meanwhile, `push` stops before writing that file.

</details>

<details>
<summary><b>Safety checks</b></summary>

- **No silent overwrite:** see `base` above.
- **Self-checked edits.** The edit is computed as a diff and replayed locally; only if the replay gives exactly your new text is it sent.
- **Stops on the first failure** and reports what was done.
- **Careful deletes.** `rm` previews by default and deletes only with `--yes`. It checks every path first and deletes nothing if one is missing, and it refuses to delete the main document, a folder holding it, or the project root.

</details>

<details>
<summary><b>Options and exit codes</b></summary>

- `--server <url>`: a self-hosted Overleaf (default `https://www.overleaf.com`).
- `--browser <path>`: the browser for `login` (otherwise auto-detected, or set `OAS_BROWSER`).
- `--vscdb <path>`: where to find the Overleaf Workshop login if it is not found automatically.
- `compile --clear`: clear Overleaf's cached output first.

Exit codes: `0` success, `1` some file did not match / a push stopped / compile failed, `2` other error, `3` session expired (run `overleaf-agent-sync login` again).

</details>

<details>
<summary><b>How it works</b></summary>

1. `login` launches a Chromium-based browser with its own profile (`~/.overleaf-agent-sync/browser-profile`, kept for saved passwords, with Overleaf's cookies cleared before and after each login) at the Overleaf login page, waits (over the Chrome DevTools Protocol) until you have signed in, then reads only Overleaf's cookies and CSRF token and saves them. Without that file, the tool falls back to the Overleaf Workshop login, which it reads read-only from VS Code's state database.
2. A Socket.IO connection (Overleaf's fork of socket.io-client 0.9) joins the project, and the server answers with the project tree. Documents are read with `joinDoc` and edited with `applyOtUpdate`, using operational-transformation edits (insert or delete text at a position) computed with diff-match-patch.
3. Folders, uploads, deletes, binary downloads, compiling and the main-document setting use the same HTTP endpoints as the web editor.

</details>

## Related projects

[olcli](https://github.com/aloth/olcli) (full CLI, git remote helper, MCP server), [claudeleaf](https://github.com/lonetis/claudeleaf) (real-time editing SDK, CLI and MCP server), [Overleaf Workshop](https://github.com/overleaf-workshop/overleaf-workshop) (the VS Code extension whose login and libraries this tool can fall back on).

## License

MIT. `overleaf-agent-sync` contains no code from Overleaf Workshop (AGPL-3.0). It can read the login the extension saved and, if you skip `npm install`, load two third-party libraries bundled with it: socket.io-client (MIT) and diff-match-patch (Apache-2.0).
