# oas Desk

<p align="center"><img src="../assets/desk-demo.svg" width="760" alt="oas Desk demo"></p>

`overleaf-agent-sync read <project>` opens oas Desk, a local web page where an Overleaf paper can be read in English, Chinese, or both side by side, and where edits proposed by an AI agent are reviewed one by one before they go back to Overleaf. No local TeX is needed: the page uses Overleaf's own compile output for numbers, citations and figures.

## Install and run

The libraries it needs (KaTeX, pdf.js, a canvas for figure crops) come with the tool's own `npm install`.

```bash
overleaf-agent-sync read <project> [--main paper/main.tex] [--port 8770] [--watch] [--zh-pdf]
```

Open `http://localhost:8770`. `read` pulls the folder of the main document, compiles it, builds the page and keeps serving it; the page refreshes by itself whenever the data is rebuilt. Work files go to `./oas-read/<project id>/` (`--dir` to change): `src/` (source), `out/` (compile output), `data/` (page data). Run `read ... --build-only` to rebuild while a server is already running. `--prev <older source folder> --prev-label "v1"` marks what changed since an earlier version.

If a compile fails (a typo, or Overleaf's time limit), the page still shows the new text and keeps numbers and figures from the last successful compile; the failed log is `out/output.log.failed`.

## Live updates (`--watch`)

With `--watch`, `read` keeps one connection to the project open, the way the Overleaf editor does, and Overleaf sends it every edit. Ten seconds after the last edit (and at most every 30 seconds) it pulls, compiles and rebuilds, so the page follows co-authors' edits by itself; changed blocks show up as pending translation. It also rebuilds within a second or two when `zh-cache.json` or `proposals.json` change, so the agent never needs to rebuild by hand. If the connection drops it reconnects and catches up. While it runs, the user appears as connected in the project.

## Chinese PDF (`--zh-pdf`)

`--zh-pdf` also produces the whole paper as a Chinese PDF, compiled by Overleaf with XeLaTeX in the paper's own template. It writes the Chinese version into the same project, next to the English main file:

- `<main>-zh.tex`: the Chinese main file (Chinese title, `ctex` loaded);
- `oas-zh/`: the Chinese text of every file the main file `\input`s.

Figures, bibliography and style files are shared with the English version. The Chinese PDF is the paper as it stands in the project, translated, with no review marks: proposed edits appear in it once the agent has written them back. To compile, `read` switches the project's main document and compiler to the Chinese version for the length of one compile and then switches both back (it checks that they were restored). The result is `data/zh.pdf`, linked on the page as 中文 PDF. With `--watch` the Chinese PDF follows every rebuild. Ask the user before the first run, since it adds these files to their project.

Overleaf's compile time limit follows the project owner's plan (on the free plan a long paper in XeLaTeX usually times out). `--zh-project new` puts the Chinese version in a separate copy of the project instead (`--zh-project <id>` to reuse one), which only helps if the user's own plan allows the compile time.

## Translation

The page shows a block in Chinese once its translation is in `data/zh-cache.json`; blocks without one are listed in `data/pending.json`. Translations are keyed by a hash of the English block, so unchanged blocks keep their translation across edits and only changed blocks come back as pending.

```bash
node desk/builder/translate.js list <data>                 # next blocks to translate (id, file, English LaTeX)
node desk/builder/translate.js put  <data> translations.json # { "<id>": "<Chinese LaTeX>", ... }
overleaf-agent-sync read <project> --build-only               # show them (not needed with --watch)
```

With `--watch` running, `node desk/builder/translate.js wait <data>` in the background returns as soon as an edit leaves something to translate.

Keep LaTeX commands, math, `\cite`, `\ref` and `\label` exactly as in the English; translate the prose only. The id `__title` is the paper title.

## Reviewing proposed edits

The agent proposes edits; the user decides on the page; only accepted edits are written back. When the user has chosen oas Desk mode (SKILL.md asks at the start), this is the route for every edit to the paper's text, including edits the user asks for in chat; only files the page does not show (bibliography, figures, style files) are approved in chat.

On the page, each proposal is marked in the text with a fixed number (#1, #2, ...). Hovering shows the agent's note and the actions: 接受 (accept), 拒绝 (reject) and 指导 (an instruction for the agent, e.g. "shorter" or "do the same in Section 3"). A decision can be undone (撤回) until it is written back. While an instruction waits for the agent, the proposal shows only 指导 and the instruction's own 撤回 (withdraw); 接受 and 拒绝 come back with the agent's next version. The user can also select any passage in the text (English or Chinese) and click the 指导 button that appears, to ask for a change there; it gets its own number (#g1, #g2, ...), is marked in the text until the agent answers it, and is listed in the 待审改动 panel as #g<n> with its section. Next to 指导 the selection also offers 改写 (rewrite): the selected text opens in an editor, the user changes the words they want, and it is sent as an edit with the same kind of number. The user can name proposals and instructions by these numbers in chat too. When done, the user clicks 提交给助手 (submit).

Agent side, with `R=desk/builder` and `D=<work dir>/data`:

1. **Propose.** Write `new.json`, a list of
   `{"file": "sections/intro.tex", "old": "...", "new": "...", "zhOld": "...", "zhNew": "...", "reason": "why, for the user"}`.
   `old` must occur exactly once in that file (relative to `src/`); `zhOld`/`zhNew` are the matching change in the block's Chinese (omit both if the Chinese needs no change). Then `node $R/review.js add $D/proposals.json new.json` and rebuild (`read --build-only`; automatic with `--watch`).
2. **Wait.** Run `node $R/review.js wait $D/proposals.json $D/decisions.json` in the background. It returns when the user submits and prints accepted and rejected proposals and open instructions. (`status` prints the same at any time; decisions given in chat can be recorded with `decide ... 1=accept 2=reject`.)
3. **Instructions.** `wait` and `status` list each open instruction as `#g<n> on #<id> r<rev>: <text>` (about a proposal) or `#g<n> on text in <file>:<lines> (en|zh) "<quote>": <text>` (about a selected passage; the quote is the text as shown on the page, with math as `$...$`, so find the passage in the source lines given), or `#g<n> edit in <file>:<lines> block <id> (en|zh) "<old>" -> "<new>"` (the user's own rewrite of a passage). For an English edit, propose exactly the user's wording in the source; if it needed no change of wording, record it as accepted with `decide ... <id>=accept` so it is written back in this round. For a Chinese edit, change the English to match and use the user's Chinese as `zhNew`. The new English should be rigorous in logic, precise in wording, concise and coherent, free of the stock phrasing typical of AI-written text, and natural and fluent as a native speaker would write it, in the paper's own style. If the English already says it, correct only the translation with `node $R/review.js zhfix $D/zh-cache.json <block> "<old Chinese>" "<new Chinese>"` and rebuild. For an instruction on a passage, propose new edits with `"guide": <n>` in each (`review.js add`), so the page links them to the instruction. For an instruction on a proposal, revise the proposal (`node $R/review.js revise $D/proposals.json <id> rev.json --decisions $D/decisions.json`, `rev.json` holding only the changed fields; the number stays, the revision goes up) or add new proposals, rebuild, then close the instruction with `node $R/review.js reply $D/decisions.json g<n> "what you did"`.
4. **Write back accepted edits.**
   - `read --build-only` (or `pull`) first, so the check runs against the latest text.
   - `node $R/review.js stage $D/proposals.json $D/decisions.json --src <work>/src --main <main.tex> --remote "<folder in the project>" --work <work>/review` applies them to `src/`, marks proposals whose text is gone as conflicts, and writes `<work>/review/manifest.json` with the pulled files as `base`.
   - `overleaf-agent-sync push <project> <work>/review/manifest.json`, then `verify`. If push stops because a co-author changed the file, start this step again.
   - After a successful push: `node $R/review.js done $D/proposals.json --work <work>/review --src <work>/src --main <main.tex> --cache $D/zh-cache.json` marks them written and carries the Chinese over.
   - Rebuild, then `node $R/review.js handled $D/decisions.json` and wait again.

Rules: write back only proposals whose current revision is accepted; never change sentences the user has settled without saying so in `reason`; test on a copy of the user's project, not the real one (`overleaf-agent-sync copy <project> --name "test copy"`; a copy belongs to the user, so its compile time limit is the user's plan).

## Files in `data/`

| File | Written by | Content |
| --- | --- | --- |
| `paper.json`, `figs/`, `output.pdf` | build | the page |
| `zh.pdf` | `--zh-pdf` | the Chinese PDF |
| `zh-cache.json`, `pending.json` | agent (`translate.js`), build | translations, blocks still to translate |
| `proposals.json` | agent (`review.js`) | proposals: number, revision, old and new text, note |
| `decisions.json`, `guides.json`, `submit.json` | the page | decisions, instructions, submitted rounds |

The server listens on 127.0.0.1 only and accepts writes only from the page itself.
