# Reading page

`overleaf-agent-sync read <project>` turns an Overleaf project into a local web page where the paper can be read in English, Chinese, or both side by side, and where edits proposed by an AI agent are reviewed one by one before they go back to Overleaf. No local TeX is needed: the page uses Overleaf's own compile output for numbers, citations and figures.

## Install and run

```bash
npm install --prefix <overleaf-agent-sync>/reader      # once: KaTeX, pdf.js, a canvas for figure crops
overleaf-agent-sync read <project> [--main paper/main.tex] [--port 8770]
```

Open `http://localhost:8770`. `read` pulls the folder of the main document, compiles it, builds the page and keeps serving it; the page refreshes by itself whenever the data is rebuilt. Work files go to `./oas-read/<project id>/` (`--dir` to change): `src/` (source), `out/` (compile output), `data/` (page data). Run `read ... --build-only` to rebuild while a server is already running. `--prev <older source folder> --prev-label "v1"` marks what changed since an earlier version.

## Translation

The page shows a block in Chinese once its translation is in `data/zh-cache.json`; blocks without one are listed in `data/pending.json`. Translations are keyed by a hash of the English block, so unchanged blocks keep their translation across edits and only changed blocks come back as pending.

```bash
node reader/builder/translate.js list <data>                 # next blocks to translate (id, file, English LaTeX)
node reader/builder/translate.js put  <data> translations.json # { "<id>": "<Chinese LaTeX>", ... }
overleaf-agent-sync read <project> --build-only               # show them
```

Keep LaTeX commands, math, `\cite`, `\ref` and `\label` exactly as in the English; translate the prose only. The id `__title` is the paper title.

## Reviewing proposed edits

The agent proposes edits; the user decides on the page; only accepted edits are written back.

On the page, each proposal is marked in the text with a fixed number (#1, #2, ...). Hovering shows the agent's note and the actions: 接受 (accept), 拒绝 (reject) and 指导 (an instruction for the agent, e.g. "shorter" or "do the same in Section 3"). A decision can be undone (退回) until it is written back. When done, the user clicks 提交给助手 (submit).

Agent side, with `R=reader/builder` and `D=<work dir>/data`:

1. **Propose.** Write `new.json`, a list of
   `{"file": "sections/intro.tex", "old": "...", "new": "...", "zhOld": "...", "zhNew": "...", "reason": "why, for the user"}`.
   `old` must occur exactly once in that file (relative to `src/`); `zhOld`/`zhNew` are the matching change in the block's Chinese (omit both if the Chinese needs no change). Then `node $R/review.js add $D/proposals.json new.json` and rebuild (`read --build-only`).
2. **Wait.** Run `node $R/review.js wait $D/proposals.json $D/decisions.json` in the background. It returns when the user submits and prints accepted and rejected proposals and open instructions. (`status` prints the same at any time; decisions given in chat can be recorded with `decide ... 1=accept 2=reject`.)
3. **Instructions.** Revise the proposal (`node $R/review.js revise $D/proposals.json <id> rev.json --decisions $D/decisions.json`, `rev.json` holding only the changed fields; the number stays, the revision goes up) or add new proposals, rebuild, then close the instruction with `node $R/review.js reply $D/decisions.json g<n> "what you did"`.
4. **Write back accepted edits.**
   - `read --build-only` (or `pull`) first, so the check runs against the latest text.
   - `node $R/review.js stage $D/proposals.json $D/decisions.json --src <work>/src --main <main.tex> --remote "<folder in the project>" --work <work>/review` applies them to `src/`, marks proposals whose text is gone as conflicts, and writes `<work>/review/manifest.json` with the pulled files as `base`.
   - `overleaf-agent-sync push <project> <work>/review/manifest.json`, then `verify`. If push stops because a co-author changed the file, start this step again.
   - After a successful push: `node $R/review.js done $D/proposals.json --work <work>/review --src <work>/src --main <main.tex> --cache $D/zh-cache.json` marks them written and carries the Chinese over.
   - Rebuild, then `node $R/review.js handled $D/decisions.json` and wait again.

Rules: write back only proposals whose current revision is accepted; never change sentences the user has settled without saying so in `reason`; test on a copy of the user's project, not the real one.

## Files in `data/`

| File | Written by | Content |
| --- | --- | --- |
| `paper.json`, `figs/`, `output.pdf` | build | the page |
| `zh-cache.json`, `pending.json` | agent (`translate.js`), build | translations, blocks still to translate |
| `proposals.json` | agent (`review.js`) | proposals: number, revision, old and new text, note |
| `decisions.json`, `guides.json`, `submit.json` | the page | decisions, instructions, submitted rounds |

The server listens on 127.0.0.1 only and accepts writes only from the page itself.
