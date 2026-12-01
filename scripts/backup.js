#!/usr/bin/env node
// Folder backup of the notebook (rooflow.json "backup": { "type": "folder", "target": "<path>" }), used by the skills
// through /rooflow-setup "Running the backup".
//
//   node scripts/backup.js           commits the notebook (if it is a git repo), then copies it to backup.target
//   node scripts/backup.js --dry     prints the robocopy arguments, commits and copies nothing
//
// The copy is robocopy without /MIR: it never deletes anything on the target. Left out: .git, every folder named logg (run
// logs can hold secrets), .claude/settings.local.json, everything .gitignore ignores, and backup.exclude (paths relative to
// the notebook). robocopy is started from Node, so Git Bash never rewrites its /E-style switches into paths; by hand from
// Git Bash it needs MSYS_NO_PATHCONV=1. Exit codes 0-7 from robocopy are success, 8 and up a failure.
//
// Exits 0 when the backup ran, 1 when the commit or the copy failed, 2 when the settings do not allow a folder backup.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { requireRoot, loadConfig } = require('./root');

function git(rot, args) {
  return execFileSync('git', ['-C', rot, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

function arGitRepo(rot) {
  const fram = (p) => p.replace(/\\/g, '/').replace(/\/$/, '').toLowerCase();
  try { return fram(git(rot, ['rev-parse', '--show-toplevel']).trim()) === fram(path.resolve(rot)); } catch { return false; }
}

function datum() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// git add -A and a commit. Returns '' when it went well or there was nothing to commit, otherwise the error.
function committa(rot) {
  try {
    git(rot, ['add', '-A']);
    if (!git(rot, ['status', '--porcelain']).trim()) return '';
    git(rot, ['commit', '-q', '-m', `notebook ${datum()}`]);
    return '';
  } catch (e) {
    return String(e.stderr || e.message).trim().split('\n')[0];
  }
}

// Paths .gitignore ignores, relative and with forward slashes. Folders end in '/'.
function ignoreradeGit(rot) {
  return git(rot, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']).split('\0').filter(Boolean);
}

// Without git: a plain reading of the root .gitignore. Negations (!) and patterns with a wildcard inside a path are skipped;
// a name without a slash is left out at every depth, as git does.
function ignoreradeFil(rot) {
  let text = '';
  try { text = fs.readFileSync(path.join(rot, '.gitignore'), 'utf8'); } catch { return { namn: [], sokvagar: [] }; }
  const namn = [];
  const sokvagar = [];
  for (const rad of text.split(/\r?\n/)) {
    const r = rad.trim();
    if (!r || r.startsWith('#') || r.startsWith('!')) continue;
    const utanSnedstreck = r.replace(/^\//, '').replace(/\/$/, '');
    if (!utanSnedstreck) continue;
    if (!r.replace(/\/$/, '').includes('/')) namn.push({ namn: utanSnedstreck, mapp: r.endsWith('/') });
    else if (!/[*?[]/.test(utanSnedstreck)) sokvagar.push(utanSnedstreck + (r.endsWith('/') ? '/' : ''));
  }
  return { namn, sokvagar };
}

// { mappar, filer }: what /XD and /XF get. Bare names match at any depth, full paths only that path.
function uteslutningar(rot, exclude = [], anvandGit = arGitRepo(rot)) {
  const mappar = ['.git', 'logg'];
  const filer = [path.join(rot, '.claude', 'settings.local.json')];
  const lagg = (rel, arMapp) => {
    const full = path.join(rot, rel.replace(/\/$/, ''));
    let mapp = arMapp;
    if (mapp === undefined) { try { mapp = fs.statSync(full).isDirectory(); } catch { mapp = false; } }
    (mapp ? mappar : filer).push(full);
  };
  if (anvandGit) {
    for (const rel of ignoreradeGit(rot)) lagg(rel, rel.endsWith('/'));
  } else {
    const { namn, sokvagar } = ignoreradeFil(rot);
    for (const n of namn) {
      mappar.push(n.namn);
      if (!n.mapp) filer.push(n.namn);
    }
    for (const rel of sokvagar) lagg(rel, rel.endsWith('/') ? true : undefined);
  }
  for (const rel of exclude) lagg(rel.replace(/\\/g, '/').replace(/^\.\//, ''));
  return { mappar: [...new Set(mappar)], filer: [...new Set(filer)] };
}

// /E: subfolders, empty ones too. /XO: never overwrite a newer file on the target (like cp -u). /FFT: two-second file times
// on network shares. /R:1 /W:1: a locked file (radar.json while the mod writes it) costs a second, not robocopy's default
// of a million retries. /XJ: no junction loops. No /MIR and no /PURGE: nothing on the target is ever deleted.
function robocopyArgs(rot, mal, { mappar, filer }) {
  // robocopy reads a quoted "O:\" as O:" (the backslash escapes the quote). "O:\." is the same folder.
  const utanSlut = (p) => (/[\\/]$/.test(p) ? p + '.' : p);
  return [utanSlut(rot), utanSlut(mal),'/E', '/XO', '/FFT', '/R:1', '/W:1', '/XJ', '/NP', '/NFL', '/NDL', '/NJH', '/NJS', '/XD', ...mappar, '/XF', ...filer];
}

function robocopy() {
  const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'robocopy.exe');
  return fs.existsSync(sys) ? sys : 'robocopy';
}

function main() {
  const rot = requireRoot();
  const { backup } = loadConfig(rot).config;
  const dry = process.argv.includes('--dry');
  if (backup.type !== 'folder') {
    console.error(`backup.type in rooflow.json is '${backup.type}', not folder: this script only does the folder backup.`);
    process.exit(2);
  }
  if (!backup.target) {
    console.error('backup.target in rooflow.json is empty: no folder to copy to. Run /rooflow-setup again.');
    process.exit(2);
  }
  const mal = path.resolve(rot, backup.target);
  if (mal.toLowerCase() === path.resolve(rot).toLowerCase() || mal.toLowerCase().startsWith(path.resolve(rot).toLowerCase() + path.sep)) {
    console.error(`backup.target ${mal} is inside the notebook: robocopy would copy the notebook into itself.`);
    process.exit(2);
  }
  const anvandGit = arGitRepo(rot);
  const args = robocopyArgs(rot, mal, uteslutningar(rot, backup.exclude, anvandGit));
  if (dry) {
    console.log(JSON.stringify(args));
    return;
  }
  if (process.platform !== 'win32') {
    console.error('The folder backup uses robocopy, which is Windows only.');
    process.exit(2);
  }
  let fel = 0;
  if (anvandGit) {
    const c = committa(rot);
    if (c) { console.error(`The commit before the backup failed: ${c}`); fel = 1; }
  }
  const r = spawnSync(robocopy(), args, { encoding: 'utf8', windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
  if (r.error || r.status === null || r.status >= 8) {
    const ut = String(r.stdout || '').trim().split(/\r?\n/).filter(Boolean).slice(-10).join('\n');
    console.error(`Backup to ${mal} failed (robocopy exit code ${r.status === null ? r.error?.message : r.status}).${ut ? '\n' + ut : ''}`);
    process.exit(1);
  }
  console.log(`Backup to ${mal} ran (robocopy exit code ${r.status}${anvandGit ? ', notebook committed first' : ''}).`);
  process.exit(fel);
}

module.exports = { uteslutningar, robocopyArgs, ignoreradeFil, committa };

if (require.main === module) main();
