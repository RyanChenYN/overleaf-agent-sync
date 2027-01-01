#!/usr/bin/env node
'use strict';
const { loadIdentity, saveIdentity } = require('../lib/session');
const commands = require('../lib/commands');

const HELP = `overleaf-agent-sync: read, edit and compile an Overleaf project from the terminal.

Usage:
  overleaf-agent-sync login                                      log in once in a browser and save the session
  overleaf-agent-sync tree    <project> [folder]                 list folders, documents and files
  overleaf-agent-sync pull    <project> [folder] <localDir>      download a folder (or the whole project)
  overleaf-agent-sync mkdir   <project> <folder/path> [...]      create folders (existing ones are skipped)
  overleaf-agent-sync rm      <project> <path> [...] [--yes]     delete documents, files or folders; without --yes
                                                                 it only lists what would be deleted
  overleaf-agent-sync push    <project> <manifest.json>          update or upload the files listed in a manifest
  overleaf-agent-sync verify  <project> <manifest.json>          compare the project with the local files (read-only)
  overleaf-agent-sync compile <project> <outDir> [--main <path.tex>] [--clear]
                                                                 compile and save output.pdf/.log/.blg/.aux/.bbl/.synctex.gz
  overleaf-agent-sync copy    <project> [--name <new name>]       copy the whole project (e.g. to test on); prints the new id
  overleaf-agent-sync read    <project> [--main <path.tex>] [--dir <workDir>] [--port 8770]
                              [--watch] [--zh-pdf [--zh-project new|<id>]]
                              [--build-only]
                                                                 pull, compile and open a bilingual reading page;
                                                                 --watch follows edits, --zh-pdf adds a Chinese PDF
                                                                 (see desk/README.md)

<project> is the project id or its URL, e.g. https://www.overleaf.com/project/<id>

Login: "login" saves the session this tool uses. Its browser window keeps its own profile in
~/.overleaf-agent-sync/browser-profile, so the browser can fill in the account you saved there
last time; you still sign in yourself, and can switch account. If you already use the
Overleaf Workshop VS Code extension, its login is reused automatically instead.

Options:
  --server <url>    Overleaf server (default https://www.overleaf.com)
  --browser <path>  browser to use for "login" (else Chrome/Edge/Brave is auto-detected; or set OAS_BROWSER)
  --vscdb <path>    VS Code state database, if the extension login is not found automatically
  -h, --help        show this help
`;

function parse(argv) {
  const opts = { server: 'https://www.overleaf.com' }; const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--clear') opts.clear = true;
    else if (a === '--yes') opts.yes = true;
    else if (a === '--build-only') opts['build-only'] = true;
    else if (a === '--watch') opts.watch = true;
    else if (a === '--zh-pdf') opts['zh-pdf'] = true;
    else if (['--server', '--vscdb', '--main', '--browser', '--dir', '--port', '--name', '--zh-project'].includes(a)) {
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

  if (cmd === 'login') {
    const { login } = require('../lib/login');
    process.stderr.write('Opening a browser window. Log in to Overleaf there (the browser may fill in the account saved last time); this finishes on its own.\n');
    const id = await login({ server: opts.server, browserPath: opts.browser,
      onPrompt: () => process.stderr.write('Waiting for you to sign in...\n'),
      onSaveWait: s => process.stderr.write(`Signed in. If the browser offers to save your password, choose Save. The window closes in ${s} seconds, or close it yourself.\n`) });
    if (!id.cookies) throw new Error('Login did not complete.');
    if (!id.csrfToken) process.stderr.write('warning: could not read a CSRF token; edits may fail. Run login again.\n');
    const file = saveIdentity(id.host, id);
    process.stdout.write(`Logged in to ${id.host}. Session saved to ${file}\n`);
    process.exit(0);
  }

  const run = commands[cmd];
  if (!run) throw new Error(`Unknown command "${cmd}". Run overleaf-agent-sync --help.`);
  if (!project) throw new Error(`Missing <project>. Run overleaf-agent-sync --help.`);
  const ctx = { server: opts.server, projectId: projectIdFrom(project), identity: loadIdentity(opts) };
  await run(ctx, args, opts);
  // socket.io 0.9 can keep timers alive after disconnect
  process.exit(process.exitCode || 0);
})().catch(e => { console.error('error:', e.message || String(e)); process.exit(e.code === 'SESSION_EXPIRED' ? 3 : 2); });
