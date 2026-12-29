#!/usr/bin/env node
'use strict';
const { loadIdentity } = require('../lib/session');
const commands = require('../lib/commands');

const HELP = `overleaf-agent-sync: read, edit and compile an Overleaf project from the terminal,
reusing the login of the Overleaf Workshop VS Code extension.

Usage:
  overleaf-agent-sync tree    <project> [folder]                 list folders, documents and files
  overleaf-agent-sync pull    <project> [folder] <localDir>      download a folder (or the whole project)
  overleaf-agent-sync mkdir   <project> <folder/path> [...]      create folders (existing ones are skipped)
  overleaf-agent-sync push    <project> <manifest.json>          update or upload the files listed in a manifest
  overleaf-agent-sync verify  <project> <manifest.json>          compare the project with the local files (read-only)
  overleaf-agent-sync compile <project> <outDir> [--main <path.tex>] [--clear]
                                                                 compile and save output.pdf/.log/.blg

<project> is the project id or its URL, e.g. https://www.overleaf.com/project/<id>

Options:
  --server <url>   Overleaf server (default https://www.overleaf.com)
  --vscdb <path>   VS Code state database, if not found automatically
  -h, --help       show this help
`;

function parse(argv) {
  const opts = { server: 'https://www.overleaf.com' }; const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--clear') opts.clear = true;
    else if (['--server', '--vscdb', '--main'].includes(a)) {
      if (i + 1 >= argv.length) throw new Error(`${a} needs a value`);
      opts[a.slice(2)] = argv[++i];
    } else if (a.startsWith('--')) throw new Error(`Unknown option ${a}`);
    else pos.push(a);
  }
  return { opts, pos };
}

function projectIdFrom(s) {
  const m = /([0-9a-f]{24})/i.exec(s || '');
  if (!m) throw new Error(`Not a project id or URL: ${s}`);
  return m[1];
}

(async () => {
  const { opts, pos } = parse(process.argv.slice(2));
  const [cmd, project, ...args] = pos;
  if (opts.help || !cmd) { process.stdout.write(HELP); return; }
  const run = commands[cmd];
  if (!run) throw new Error(`Unknown command "${cmd}". Run overleaf-agent-sync --help.`);
  if (!project) throw new Error(`Missing <project>. Run overleaf-agent-sync --help.`);
  const ctx = { server: opts.server, projectId: projectIdFrom(project), identity: loadIdentity(opts) };
  await run(ctx, args, opts);
  // socket.io 0.9 can keep timers alive after disconnect
  process.exit(process.exitCode || 0);
})().catch(e => { console.error('error:', e.message || String(e)); process.exit(e.code === 'SESSION_EXPIRED' ? 3 : 2); });
