---
name: overleaf-agent-sync
description: Read, edit, upload and compile files of an Overleaf project with the overleaf-agent-sync CLI, and review proposed edits with the user on a bilingual reading page. Use when the user asks to look at, change, sync or compile their Overleaf project.
---

# Working on an Overleaf project with overleaf-agent-sync

`overleaf-agent-sync` talks to Overleaf with the session saved by `overleaf-agent-sync login`, or with the user's Overleaf Workshop login in VS Code if there is one. Run it as `overleaf-agent-sync ...` (or `node <overleaf-agent-sync>/bin/overleaf-agent-sync.js ...`). `<project>` is the project id or URL.

## Rules

- **Read freely, write only with consent.** `tree`, `pull`, `verify` and `read` (without `--zh-pdf`) are read-only. Ask the user before every `push`, `mkdir`, `copy`, `compile --main` or first `read --zh-pdf`, saying which files or folders change. Edits the user accepted on oas Desk count as consent to push exactly those edits.
- **Never handle credentials yourself.** Do not read, print or copy the VS Code state database, cookies or tokens. Never ask the user for their Overleaf password.
- **Do not log in yourself.** `login` opens a browser for the user to sign in; it needs a human. If there is no session yet, or exit code 3 means the session expired, stop and ask the user to run `overleaf-agent-sync login` once (or log in again with Overleaf Workshop in VS Code). Do not retry in a loop.
- **Work at a human pace** on the user's own project: no polling, no loops over many projects (Overleaf's Acceptable Use Policy).
- **Delete only after explicit consent, every time.** First run `rm` without `--yes` and show the user its `WOULD DELETE` list (folders are deleted with everything inside). Run it again with `--yes` only after the user agrees to that exact list; their approval of one delete does not cover another. If a file only needs new content, use `push` instead of deleting and re-creating it.

## First: ask which mode the user wants

When this skill is first used for a project in a conversation, before any edit, ask the user once which mode they want:

- **oas Desk (reading page and review):** the paper opens as a local web page in English, Chinese or side by side, and every edit you make is shown there for the user to accept, reject or comment on before it is written back.
- **Sync only:** you edit and push directly, after the user agrees in chat.

Skip the question only if the user has already said which mode they want, or if `read` is already running for this project (then use oas Desk and say so). Keep the answer for the rest of the conversation; the user can switch at any time.

- **In oas Desk mode**, start `overleaf-agent-sync read <project> --watch` in the background (it is read-only) and give the user the address, `http://localhost:8770`. Then every edit to the paper's text goes through the page, including edits the user asks for in chat: propose it with `review.js add`, wait for the user's submit, and write back only the edits they accepted (see "oas Desk" below). The user can also ask for changes on the page itself, by selecting a passage and writing an instruction (指导); each gets a number such as `#g4`, which the user may also use in chat. The user can also rewrite a passage themselves (改写); `wait` shows it as an edit, old text -> new text. `review.js wait` reports these, and you answer each with new proposals that name it (`"guide": 4`), then `review.js reply`. For an English edit, make a proposal that applies exactly the user's wording in the source; if you did not have to change their wording, record it as accepted (`review.js decide ... <id>=accept`) and write it back in this round, since the user wrote it; otherwise leave it for them to review. For a Chinese edit, change the English so it says what the user's Chinese says, with their Chinese as `zhNew`. Write that English so it is rigorous in logic, precise in wording, concise and coherent, free of the stock phrasing typical of AI-written text, and natural and fluent as a native speaker would write it, in the paper's own style. If the English already says it, the translation was wrong, so correct only the Chinese with `review.js zhfix` and rebuild. Do not push such an edit directly unless the user says to skip the page for it. Files the page does not show as text (bibliography, figures, style files) are approved in chat.
- **In sync-only mode**, show each change in chat and push after the user agrees (below). Do not start `read`.

## Workflow for an edit

This is the route in sync-only mode. In oas Desk mode, `review.js stage` writes the manifest for steps 4 to 6.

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

## oas Desk: reading page and edit review

Start it with `overleaf-agent-sync read <project> --watch` in the background; it serves the page at `http://localhost:8770` until stopped. Follow [desk/README.md](desk/README.md): translate pending blocks with `translate.js`, propose edits with `review.js add`, wait for the user's submit with `review.js wait` in the background, and write back only accepted edits through `stage`, `push`, `verify` and `done`. `--watch` keeps the page in step with co-authors' edits; `--zh-pdf` adds `<main>-zh.tex` and `oas-zh/` to the project and briefly switches its main document and compiler, so ask before the first run.

Test anything that writes (write-back, `--zh-pdf`) on a copy made with `overleaf-agent-sync copy <project> --name "..."`, never on the user's real project. A copy belongs to the user, so it compiles under the user's own plan and a long paper may time out there.

## Reporting

Tell the user which files changed in the project, that `verify` matched, and the compile result. On oas Desk, also say which proposals were written back and which are still waiting on the page. Do not paste the manifest's absolute local paths if they reveal private folder names the user did not mention.
