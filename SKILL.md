---
name: overleaf-agent-sync
description: Read, edit, upload and compile files of an Overleaf project with the overleaf-agent-sync CLI, reusing the user's Overleaf Workshop login in VS Code. Use when the user asks to look at, change, sync or compile their Overleaf project.
---

# Working on an Overleaf project with overleaf-agent-sync

`overleaf-agent-sync` talks to Overleaf through the user's existing Overleaf Workshop login. Run it as `overleaf-agent-sync ...` (or `node <overleaf-agent-sync>/bin/overleaf-agent-sync.js ...`). `<project>` is the project id or URL.

## Rules

- **Read freely, write only with consent.** `tree`, `pull`, `verify` and `read` (without `--zh-pdf`) are read-only. Ask the user before every `push`, `mkdir`, `copy`, `compile --main` or first `read --zh-pdf`, saying which files or folders change.
- **Never handle credentials yourself.** Do not read, print or copy the VS Code state database, cookies or tokens. Never ask the user for their Overleaf password.
- **Do not log in yourself.** `login` opens a browser for the user to sign in; it needs a human. If there is no session yet, or exit code 3 means the session expired, stop and ask the user to run `overleaf-agent-sync login` once (or log in again with Overleaf Workshop in VS Code). Do not retry in a loop.
- **Work at a human pace** on the user's own project: no polling, no loops over many projects (Overleaf's Acceptable Use Policy).
- **Delete only after explicit consent, every time.** First run `rm` without `--yes` and show the user its `WOULD DELETE` list (folders are deleted with everything inside). Run it again with `--yes` only after the user agrees to that exact list; their approval of one delete does not cover another. If a file only needs new content, use `push` instead of deleting and re-creating it.

## Workflow for an edit

1. Look: `overleaf-agent-sync tree <project> [folder]`.
2. Snapshot what you will change: `overleaf-agent-sync pull <project> <folder> <snapshotDir>`. Keep this copy unchanged; it is the `base`.
3. Edit a separate working copy. If a LaTeX toolchain is available, compile locally first.
4. Write a manifest (UTF-8 JSON, relative paths are resolved from the manifest's folder):
   ```json
   [{ "path": "<folder>/sections/intro.tex", "local": "work/sections/intro.tex", "base": "snapshot/sections/intro.tex" }]
   ```
   New folders must exist first: `overleaf-agent-sync mkdir <project> <folder/sub>`.
5. After the user agrees: `overleaf-agent-sync push <project> manifest.json`.
   - `STOP: the project copy differs from "base"` means someone edited the file meanwhile. Pull again, redo the edit on the new text, and tell the user.
6. Check: `overleaf-agent-sync verify <project> manifest.json`. Report success only if every entry says `MATCH`.
7. Compile: `overleaf-agent-sync compile <project> out/ [--clear]` and read `out/output.log` for errors. To compile a file that is not the main document, use `--main <path.tex>`; it switches the main document temporarily and restores it. Ask first, and report the "main document restored" line.

## Reading page and edit review

When the user wants to read the paper in Chinese, compare versions, or review your edits on a page, use `overleaf-agent-sync read <project>` (one-time `npm install --prefix <overleaf-agent-sync>/reader`; ask before installing). Follow [reader/README.md](reader/README.md): translate pending blocks with `translate.js`, propose edits with `review.js add`, wait for the user's submit with `review.js wait` in the background, and write back only accepted edits through `stage`, `push`, `verify` and `done`. `--watch` keeps the page in step with co-authors' edits; `--zh-pdf` adds `<main>-zh.tex` and `oas-zh/` to the project and briefly switches its main document and compiler, so ask before the first run.

Test anything that writes (write-back, `--zh-pdf`) on a copy made with `overleaf-agent-sync copy <project> --name "..."`, never on the user's real project. A copy belongs to the user, so it compiles under the user's own plan and a long paper may time out there.

## Reporting

Tell the user which files changed in the project, that `verify` matched, and the compile result. Do not paste the manifest's absolute local paths if they reveal private folder names the user did not mention.
