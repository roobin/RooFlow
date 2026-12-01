// The run lock: for a project whose app can only run once at a time (one database, one port, one sync), while several agents
// code in worktrees of their own. Turned on per project in rooflow.json: "projects": { "<slug>": { "singleRun": true } }.
// The lock is status/kor/<project>.run.lock in the notebook. The agent that is about to start the app takes it; one that does
// not get it writes "Needs: run" in its status file and goes on with what does not need the app.
//
//   node scripts/run-lock.cjs take <project> <task>      exit 0: the lock is this task's (also when it already was);
//                                                         exit 4: another task holds it (printed); exit 2: usage
//   node scripts/run-lock.cjs release <project> <task>   releases it (only the holder's), and names the tasks that wait
//   node scripts/run-lock.cjs status <project>           who holds it, or "free"
//
// The holder's process is the agent run's (status/kor/<task>.pid, written by agent.sh): the lock dies with the run, so a run
// that crashed never blocks the others. A task without a pid file (a session started by hand) holds it for STALE_HOURS.
'use strict';

const fs = require('fs');
const path = require('path');
const { requireRoot, loadConfig } = require('./root');
const { lever } = require('./lock.cjs');

const STALE_HOURS = 8;

function slugOf(name) {
  return String(name).replace(/\.(md|jsonl)$/i, '').replace(/^\d{4}-\d{2}-\d{2}-/, '');
}

function lockFile(root, project) {
  return path.join(root, 'status', 'kor', `${String(project).toLowerCase()}.run.lock`);
}

function now() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function runPid(root, task) {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(root, 'status', 'kor', `${slugOf(task)}.pid`), 'utf8'));
    return p.pid && !p.end ? Number(p.pid) : 0;
  } catch {
    return 0;
  }
}

function read(root, project) {
  try { return JSON.parse(fs.readFileSync(lockFile(root, project), 'utf8')); } catch { return null; }
}

// Is a holder still there? With a pid: while it lives. Without one: for STALE_HOURS after it took the lock.
function alive(h) {
  if (!h || !h.task) return false;
  if (h.pid) return lever(h.pid);
  return Date.now() - Number(h.tid || 0) < STALE_HOURS * 3600_000;
}

function singleRun(root, project) {
  const p = loadConfig(root).config.projects[String(project).toLowerCase()];
  return !!(p && p.singleRun === true);
}

// Returns { ok: true } or { ok: false, holder }.
function take(root, project, task) {
  const file = lockFile(root, project);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const me = { task: slugOf(task), pid: runPid(root, task), since: now(), tid: Date.now() };
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const fd = fs.openSync(file, 'wx');
      fs.writeSync(fd, JSON.stringify(me));
      fs.closeSync(fd);
      return { ok: true };
    } catch (e) {
      if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e;
    }
    const h = read(root, project);
    if (h && h.task === me.task) return { ok: true, again: true };
    if (h && alive(h)) return { ok: false, holder: h };
    try { fs.unlinkSync(file); } catch { /* another writer got there first */ }
  }
  return { ok: false, holder: read(root, project) };
}

function release(root, project, task) {
  const h = read(root, project);
  if (!h || h.task !== slugOf(task)) return false;
  try { fs.unlinkSync(lockFile(root, project)); } catch { /* gone */ }
  return true;
}

// The status files of the project that wait for the app (Needs: run).
function waiting(root, project) {
  const dir = path.join(root, 'status');
  const p = String(project).toLowerCase();
  const out = [];
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && !f.startsWith('_')); } catch { return out; }
  for (const f of files) {
    const head = fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/).slice(0, 10);
    const val = (k) => (head.find((l) => l.toLowerCase().startsWith(k + ':')) || '').slice(k.length + 1).trim();
    if (val('needs').toLowerCase() !== 'run') continue;
    const proj = val('project').toLowerCase();
    const slug = f.slice(0, -3);
    if (proj ? proj === p : slug === p || slug.startsWith(p + '-')) out.push(slug);
  }
  return out;
}

// The held run locks in the notebook, for Radar: [{ project, task, since }].
function held(root) {
  const dir = path.join(root, 'status', 'kor');
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.run.lock')); } catch { return []; }
  const out = [];
  for (const f of files) {
    const project = f.slice(0, -'.run.lock'.length);
    const h = read(root, project);
    if (alive(h)) out.push({ project, task: h.task, since: h.since || '' });
  }
  return out;
}

module.exports = { take, release, waiting, held, lockFile, singleRun, STALE_HOURS };

if (require.main === module) {
  const [cmd, project, task] = process.argv.slice(2);
  const root = requireRoot();
  if (cmd === 'take' && project && task) {
    if (!singleRun(root, project)) console.log(`note: ${project} has no "singleRun": true in rooflow.json; the lock is taken anyway`);
    const r = take(root, project, task);
    if (r.ok) {
      console.log(`run lock for ${project}: ${slugOf(task)}${r.again ? ' (already held)' : ''}`);
    } else {
      const h = r.holder || {};
      console.error(`the app of ${project} is run by ${h.task || 'another task'}${h.since ? ` since ${h.since}` : ''}. Write "Needs: run" in your status file and go on with what does not need the app.`);
      process.exit(4);
    }
  } else if (cmd === 'release' && project && task) {
    const done = release(root, project, task);
    console.log(done ? `run lock for ${project} released` : `${slugOf(task)} did not hold the run lock for ${project}`);
    const w = waiting(root, project);
    if (w.length) console.log(`waiting to run ${project}: ${w.join(', ')}`);
  } else if (cmd === 'status' && project) {
    const h = read(root, project);
    console.log(alive(h) ? `${h.task}${h.since ? ` since ${h.since}` : ''}` : 'free');
  } else {
    console.error('Usage: run-lock.cjs take <project> <task> | release <project> <task> | status <project>');
    process.exit(2);
  }
}
