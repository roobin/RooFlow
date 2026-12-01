// A git worktree per agent run, when the brief asks for one (a line "Worktree: yes" above "---", or agent.sh --worktree).
// Several agents can then work in the same repository at once, each on a branch of its own. Without it everything is as
// before: the agent works in the project's folder on the branch that is checked out, one agent per folder.
//
//   node scripts/worktree.cjs prepare <folder> <slug> [branch] [base]   creates the worktree (or reuses it) and prints
//                                                                        three lines: path, branch, base
//   node scripts/worktree.cjs of <slug>                                 the worktree of a run (from its pid file): the same
//                                                                        three lines and the main folder, or nothing
//   node scripts/worktree.cjs list <folder>                             the worktrees RooFlow made for the folder
//   node scripts/worktree.cjs merge <folder> <slug>                     merges the branch into the base branch, removes
//                                                                        the worktree and deletes the branch. Never pushes.
//   node scripts/worktree.cjs remove <folder> <slug>                    removes a clean worktree whose branch is merged
//
// The worktree lies beside the project folder, in <folder>.worktrees/<slug>: inside the folder a build or a CSS scan would
// find the files twice. The branch is <first name>/<slug> (name in rooflow.json), or agent/<slug> without a name. The base
// is the branch checked out in the project folder when the run starts.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { findRoot, loadConfig } = require('./root');
const { windowsSokvag } = require('./claude-cli');

function git(cwd, ...args) {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function gitOk(cwd, ...args) {
  try { git(cwd, ...args); return true; } catch { return false; }
}

function abs(folder) {
  return path.resolve(windowsSokvag(folder)).replace(/[\\/]+$/, '');
}

// "2026-12-01-alpha-fix.md" -> "alpha-fix", the same slug as the status file.
function slugOf(name) {
  return String(name).replace(/\.(md|jsonl)$/i, '').replace(/^\d{4}-\d{2}-\d{2}-/, '');
}

function worktreePath(folder, slug) {
  const f = abs(folder);
  return path.join(path.dirname(f), `${path.basename(f)}.worktrees`, slugOf(slug));
}

// The first word of the owner's name as a branch prefix: lower case, without accents, only letters, digits and '-'.
function branchPrefix(name) {
  const first = String(name || '').trim().split(/\s+/)[0] || '';
  const clean = first.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9-]+/g, '');
  return clean || 'agent';
}

function defaultBranch(slug, root) {
  const name = root ? loadConfig(root).config.name : '';
  return `${branchPrefix(name)}/${slugOf(slug)}`;
}

// Returns { path, branch, base }, or throws with a message that can be shown as it is.
function prepare(folder, slug, branch = '', base = '', root = findRoot()) {
  const main = abs(folder);
  if (!gitOk(main, 'rev-parse', '--git-dir')) throw new Error(`${main} is not a git repository; a worktree needs one`);
  const wt = worktreePath(main, slug);
  const br = branch || defaultBranch(slug, root);
  if (fs.existsSync(wt)) {
    // A second run on the same task (or a resume) works on in the worktree the first one made.
    const current = gitOk(wt, 'rev-parse', '--abbrev-ref', 'HEAD') ? git(wt, 'rev-parse', '--abbrev-ref', 'HEAD') : '';
    if (current !== br) throw new Error(`${wt} exists but is on the branch ${current || '(none)'}, not ${br}`);
    return { path: wt, branch: br, base: base || baseOf(main) };
  }
  const b = base || git(main, 'rev-parse', '--abbrev-ref', 'HEAD');
  if (!b || b === 'HEAD') throw new Error(`${main} has no branch checked out (detached HEAD); give the base with "Base:" in the brief`);
  fs.mkdirSync(path.dirname(wt), { recursive: true });
  if (gitOk(main, 'rev-parse', '--verify', '--quiet', `refs/heads/${br}`)) git(main, 'worktree', 'add', wt, br);
  else git(main, 'worktree', 'add', '-b', br, wt, b);
  return { path: wt, branch: br, base: b };
}

// The base of an existing branch: the branch checked out in the main folder (what the run started from).
function baseOf(main) {
  return git(main, 'rev-parse', '--abbrev-ref', 'HEAD');
}

// The worktrees git knows for the folder that lie in <folder>.worktrees/.
function list(folder) {
  const main = abs(folder);
  const dir = path.join(path.dirname(main), `${path.basename(main)}.worktrees`);
  const out = [];
  let cur = null;
  for (const line of git(main, 'worktree', 'list', '--porcelain').split(/\r?\n/)) {
    if (line.startsWith('worktree ')) { cur = { path: path.resolve(line.slice(9)), branch: '' }; out.push(cur); }
    else if (line.startsWith('branch ') && cur) cur.branch = line.slice(7).replace(/^refs\/heads\//, '');
  }
  const norm = (p) => {
    const s = p.replace(/\\/g, '/');
    return process.platform === 'win32' ? s.toLowerCase() : s;
  };
  return out.filter((w) => norm(w.path).startsWith(norm(dir) + '/')).map((w) => ({ ...w, slug: path.basename(w.path) }));
}

function find(folder, slug) {
  const s = slugOf(slug);
  return list(folder).find((w) => w.slug.toLowerCase() === s.toLowerCase()) || null;
}

function clean(cwd) {
  return git(cwd, 'status', '--porcelain') === '';
}

// Merges a finished run's branch into the branch checked out in the main folder. Refuses when either side has uncommitted
// changes, and stops on a conflict with everything as it was. Returns the lines to show.
function merge(folder, slug) {
  const main = abs(folder);
  const w = find(main, slug);
  if (!w) throw new Error(`no RooFlow worktree for ${slugOf(slug)} beside ${main}`);
  if (!w.branch) throw new Error(`${w.path} has no branch`);
  if (!clean(w.path)) throw new Error(`${w.path} has uncommitted changes; let the agent commit them first`);
  if (!clean(main)) throw new Error(`${main} has uncommitted changes; commit or put them aside first`);
  const base = git(main, 'rev-parse', '--abbrev-ref', 'HEAD');
  const lines = [];
  const rebased = git(main, 'merge-base', base, w.branch) === git(main, 'rev-parse', base);
  if (rebased) {
    git(main, 'merge', '--ff-only', w.branch);
    lines.push(`merged ${w.branch} into ${base} (fast-forward)`);
  } else {
    try {
      git(main, 'merge', '--no-ff', '--no-edit', w.branch);
    } catch {
      try { git(main, 'merge', '--abort'); } catch { /* nothing to abort */ }
      throw new Error(`${w.branch} does not merge cleanly into ${base}; nothing changed. Let the agent rebase on ${base} first`);
    }
    lines.push(`merged ${w.branch} into ${base} (merge commit; the branch was not rebased on ${base})`);
  }
  git(main, 'worktree', 'remove', w.path);
  git(main, 'branch', '-d', w.branch);
  removeEmptyParent(w.path);
  lines.push(`removed the worktree ${w.path} and the branch ${w.branch}. Nothing was pushed.`);
  lines.push('Rebuild files that are built from the sources (compiled CSS and the like) on ' + base + ' now, and commit them.');
  return lines;
}

function remove(folder, slug) {
  const main = abs(folder);
  const w = find(main, slug);
  if (!w) throw new Error(`no RooFlow worktree for ${slugOf(slug)} beside ${main}`);
  if (!clean(w.path)) throw new Error(`${w.path} has uncommitted changes; nothing removed`);
  if (w.branch && !gitOk(main, 'merge-base', '--is-ancestor', w.branch, 'HEAD')) {
    throw new Error(`${w.branch} is not merged into ${git(main, 'rev-parse', '--abbrev-ref', 'HEAD')}; nothing removed`);
  }
  git(main, 'worktree', 'remove', w.path);
  if (w.branch) git(main, 'branch', '-d', w.branch);
  removeEmptyParent(w.path);
  return [`removed the worktree ${w.path}${w.branch ? ` and the branch ${w.branch}` : ''}`];
}

function removeEmptyParent(wt) {
  try { fs.rmdirSync(path.dirname(wt)); } catch { /* not empty, or gone */ }
}

// The worktree of a run, from status/kor/<slug>.pid (written by agent.sh): { path, branch, base, main } or null.
function of(root, slug) {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(root, 'status', 'kor', `${slugOf(slug)}.pid`), 'utf8'));
    return p.worktree && p.worktree.path ? p.worktree : null;
  } catch {
    return null;
  }
}

module.exports = { prepare, list, merge, remove, of, worktreePath, branchPrefix, defaultBranch, slugOf };

if (require.main === module) {
  const [cmd, a, b, c, d] = process.argv.slice(2);
  try {
    if (cmd === 'prepare' && a && b) {
      const r = prepare(a, b, c || '', d || '');
      process.stdout.write(`${r.path}\n${r.branch}\n${r.base}\n`);
    } else if (cmd === 'of' && a) {
      const root = findRoot();
      const w = root ? of(root, a) : null;
      if (w) process.stdout.write(`${w.path}\n${w.branch}\n${w.base}\n${w.main}\n`);
    } else if (cmd === 'list' && a) {
      for (const w of list(a)) console.log(`${w.slug}\t${w.branch}\t${w.path}`);
    } else if (cmd === 'merge' && a && b) {
      for (const l of merge(a, b)) console.log(l);
    } else if (cmd === 'remove' && a && b) {
      for (const l of remove(a, b)) console.log(l);
    } else {
      console.error('Usage: worktree.cjs prepare <folder> <slug> [branch] [base] | of <slug> | list <folder> | merge <folder> <slug> | remove <folder> <slug>');
      process.exit(2);
    }
  } catch (e) {
    console.error(`ERROR: ${e.message}`);
    process.exit(1);
  }
}
