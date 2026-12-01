// Test for a worktree per agent run (scripts/worktree.cjs, agent.sh with "Worktree: yes" or --worktree, agent-resume.sh),
// with a fake CLI and temporary repositories in tests/_tmp/worktree (removed afterwards).
// Run: node tests/test-worktree.js
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const wt = require('../scripts/worktree.cjs');

const tmp = path.join(__dirname, '_tmp', 'worktree');
const rot = path.join(tmp, 'notebook');
const proj = path.join(tmp, 'alpha');
const ut = path.join(tmp, 'out');
const repo = path.join(__dirname, '..');
let fel = 0;
const ok = (v, t) => { console.log((v ? 'OK   ' : 'FAIL ') + t); if (!v) fel++; };
const ID = { GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 't@t' };
const env = { ...process.env, ...ID, ROOFLOW_ROOT: rot, FAKE_OUT: ut };
const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, '-c', 'commit.gpgsign=false', ...a], { encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const skriv = (p, text) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const agent = (...a) => spawnSync('bash', [path.join(repo, 'scripts', 'agent.sh'), ...a], { encoding: 'utf8', env, cwd: rot });
const resume = (...a) => spawnSync('bash', [path.join(repo, 'scripts', 'agent-resume.sh'), ...a], { encoding: 'utf8', env, cwd: rot });
const wtCli = (...a) => spawnSync('node', [path.join(repo, 'scripts', 'worktree.cjs'), ...a], { encoding: 'utf8', env, cwd: rot });
const lasUt = (f) => { try { return fs.readFileSync(path.join(ut, f), 'utf8').trim(); } catch { return ''; } };
const samma = (a, b) => path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
const fwd = (p) => p.replace(/\\/g, '/');

try {
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(ut, { recursive: true });
  const fake = path.join(tmp, 'fake-claude.sh');
  skriv(fake, '#!/usr/bin/env bash\npwd -W 2>/dev/null > "$FAKE_OUT/pwd.txt" || pwd > "$FAKE_OUT/pwd.txt"\nprintf \'%s\' "$1" > "$FAKE_OUT/prompt.txt"\necho \'{"type":"result","result":"fake","session_id":"abc","total_cost_usd":0}\'\n');
  fs.chmodSync(fake, 0o755);
  skriv(path.join(rot, 'rooflow.json'), JSON.stringify({ format: 1, name: 'Åsa Test', claudeCli: fwd(fake) }));
  fs.mkdirSync(proj, { recursive: true });
  git(proj, 'init', '-q', '-b', 'main');
  skriv(path.join(proj, 'README.md'), 'alpha\n');
  git(proj, 'add', '-A');
  git(proj, 'commit', '-q', '-m', 'start');

  ok(wt.branchPrefix('Åsa Test') === 'asa' && wt.branchPrefix('') === 'agent', 'branchPrefix: first name without accents, agent without a name');

  // No worktree line: as before, the agent runs in the project folder.
  skriv(path.join(rot, 'briefs', 'plain.md'), '# Plain\n\nProject: alpha.\n\n---\nDo this.\n');
  let r = agent('briefs/plain.md', fwd(proj), 'sonnet', 'auto');
  ok(r.status === 0, `without Worktree: agent.sh succeeds (${r.stderr.trim().split('\n').pop()})`);
  ok(samma(lasUt('pwd.txt'), proj), 'without Worktree: the agent runs in the project folder');
  ok(!fs.existsSync(`${proj}.worktrees`), 'without Worktree: no worktree folder');
  ok(lasUt('prompt.txt') === 'Do this.', 'without Worktree: the prompt is the brief as it is');

  // "Worktree: yes" in the header: a worktree beside the folder, on <first name>/<slug>, from the checked-out branch.
  skriv(path.join(rot, 'briefs', '2026-12-01-alpha-css.md'), '# Alpha: css\n\nProject: alpha.\nWorktree: yes\n\n---\nFix the CSS.\n');
  r = agent('briefs/2026-12-01-alpha-css.md', fwd(proj), 'sonnet', 'auto');
  const wtCss = path.join(`${proj}.worktrees`, 'alpha-css');
  ok(r.status === 0, `Worktree: yes: agent.sh succeeds (${r.stderr.trim().split('\n').pop()})`);
  ok(fs.existsSync(wtCss) && samma(lasUt('pwd.txt'), wtCss), 'Worktree: yes: the agent runs in <folder>.worktrees/<slug>');
  ok(git(wtCss, 'rev-parse', '--abbrev-ref', 'HEAD') === 'asa/alpha-css', 'the branch is <first name>/<slug>');
  ok(git(proj, 'rev-parse', '--abbrev-ref', 'HEAD') === 'main', 'the project folder stays on its branch');
  const prompt = lasUt('prompt.txt');
  ok(prompt.startsWith('Runner note:') && prompt.includes('asa/alpha-css') && prompt.includes('rebase on main') && prompt.endsWith('Fix the CSS.'), 'the prompt starts with the runner note (branch, base, rebase) and ends with the task');
  const pid = JSON.parse(fs.readFileSync(path.join(rot, 'status', 'kor', 'alpha-css.pid'), 'utf8'));
  ok(pid.worktree && pid.worktree.branch === 'asa/alpha-css' && pid.worktree.base === 'main' && samma(pid.worktree.path, wtCss), 'the pid file keeps the worktree, branch and base');
  ok(wtCli('of', 'alpha-css').stdout.split('\n')[1] === 'asa/alpha-css', 'worktree.cjs of <slug> names the branch');

  // --worktree as an argument, with Branch: and a second worktree at the same time as the first.
  skriv(path.join(rot, 'briefs', 'alpha-text.md'), '# Alpha: text\n\nBranch: feature/text\n\n---\nFix the text.\n');
  r = agent('briefs/alpha-text.md', fwd(proj), 'sonnet', 'auto', '--worktree');
  const wtText = path.join(`${proj}.worktrees`, 'alpha-text');
  ok(r.status === 0 && samma(lasUt('pwd.txt'), wtText), '--worktree: a second worktree in the same repository');
  ok(git(wtText, 'rev-parse', '--abbrev-ref', 'HEAD') === 'feature/text', 'Branch: in the header names the branch');

  // Another agent holding the project folder's lock does not stop a worktree run (the lock is the worktree's).
  const { lasFil } = require('../scripts/agent-run.cjs');
  skriv(lasFil(rot, proj), JSON.stringify({ pid: process.pid, slug: 'other', tid: Date.now() }));
  r = agent('briefs/2026-12-01-alpha-css.md', fwd(proj), 'sonnet', 'auto');
  ok(r.status === 0 && samma(lasUt('pwd.txt'), wtCss), 'a second run of the same task reuses its worktree, while another agent holds the project folder');
  r = agent('briefs/plain.md', fwd(proj), 'sonnet', 'auto');
  ok(r.status === 4, 'a plain run in the locked project folder is still refused (exit 4)');
  fs.unlinkSync(lasFil(rot, proj));

  // agent-resume.sh goes on in the run's worktree, even when given the project folder.
  skriv(path.join(rot, 'status', 'logg', '2026-12-01-alpha-css.jsonl'), '{"type":"system","session_id":"abc"}\n');
  r = resume('status/logg/2026-12-01-alpha-css.jsonl', fwd(proj), 'Go on.');
  ok(r.status === 0 && samma(lasUt('pwd.txt'), wtCss), 'agent-resume.sh continues in the worktree');
  ok(JSON.parse(fs.readFileSync(path.join(rot, 'status', 'kor', 'alpha-css.pid'), 'utf8')).worktree?.branch === 'asa/alpha-css', 'the resumed run keeps the worktree in its pid file');

  // merge: a rebased branch goes in fast-forward; the worktree and the branch go.
  skriv(path.join(wtCss, 'site.css'), 'body{}\n');
  git(wtCss, 'add', '-A');
  git(wtCss, 'commit', '-q', '-m', 'css');
  ok(wt.list(proj).length === 2, 'list: both worktrees');
  r = wtCli('merge', fwd(proj), 'alpha-css');
  ok(r.status === 0 && /fast-forward/.test(r.stdout) && /Nothing was pushed/.test(r.stdout) && /Rebuild/.test(r.stdout), 'merge: fast-forward, says nothing was pushed and to rebuild built files');
  ok(fs.existsSync(path.join(proj, 'site.css')) && !fs.existsSync(wtCss), 'merge: the change is on main and the worktree is gone');
  ok(git(proj, 'branch', '--list', 'asa/alpha-css') === '', 'merge: the branch is deleted');

  // A branch that was not rebased: merge commit when clean, refused with nothing changed on a conflict.
  skriv(path.join(wtText, 'README.md'), 'text from the branch\n');
  git(wtText, 'commit', '-qam', 'text');
  skriv(path.join(proj, 'README.md'), 'text from main\n');
  git(proj, 'commit', '-qam', 'main moves');
  const fore = git(proj, 'rev-parse', 'HEAD');
  r = wtCli('merge', fwd(proj), 'alpha-text');
  ok(r.status === 1 && /rebase/.test(r.stderr), 'merge: a conflict is refused and asks for a rebase');
  ok(git(proj, 'rev-parse', 'HEAD') === fore && git(proj, 'status', '--porcelain') === '' && fs.existsSync(wtText), 'merge: after a conflict main and the worktree are as before');
  r = wtCli('remove', fwd(proj), 'alpha-text');
  ok(r.status === 1 && /not merged/.test(r.stderr) && fs.existsSync(wtText), 'remove: an unmerged branch is not removed');
  git(wtText, 'reset', '-q', '--hard', 'HEAD~1');
  skriv(path.join(wtText, 'other.txt'), 'x\n');
  git(wtText, 'add', '-A');
  git(wtText, 'commit', '-q', '-m', 'other');
  r = wtCli('merge', fwd(proj), 'alpha-text');
  ok(r.status === 0 && /merge commit/.test(r.stdout) && fs.existsSync(path.join(proj, 'other.txt')), 'merge: a clean branch that was not rebased gets a merge commit');
  ok(!fs.existsSync(`${proj}.worktrees`), 'merge: the empty .worktrees folder is removed');
  ok(git(proj, 'remote').length === 0, 'nothing has a remote; nothing could be pushed');
} catch (e) {
  console.log('FAIL exception: ' + (e.stack || e.message));
  fel++;
} finally {
  try { execFileSync('git', ['-C', proj, 'worktree', 'prune']); } catch { /* gone */ }
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fel === 0 ? '\nAll worktree tests passed' : `\n${fel} test(s) failed`);
process.exit(fel === 0 ? 0 : 1);
