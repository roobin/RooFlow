// One file per agent run, status/kor/<slug>.pid in the notebook, written by agent.sh and agent-resume.sh. It lets radar.js
// and doctor.js tell an agent that died (or ended without rewriting its status file) from one that still runs.
// And one lock per project folder, status/kor/<folder>-<hash>.lock: two agents in the same folder would edit and commit
// over each other, so a second one is refused while the first one's process lives.
//
//   node scripts/agent-run.cjs start <slug> <pid> <log> <folder> [<main> <branch> <base>]
//                                                                    takes the folder's lock (exit 4 when another agent
//                                                                    holds it), then writes { pid, slug, folder, log, start }.
//                                                                    With <main> the folder is a worktree of <main> on
//                                                                    <branch> (scripts/worktree.cjs), kept as worktree
//   node scripts/agent-run.cjs end <slug> <pid> <exit code> [folder] adds end and code, releases the lock (same pid only)
//
// <slug> is the brief's name without a leading date (the status file's name), <pid> the runner's Windows pid.
// The pid file stays after the end, so a status file still saying running after its run ended is seen as gone.
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { requireRoot } = require('./root');
const { lever, tagPidLas, slappPidLas } = require('./lock.cjs');
const { windowsSokvag } = require('./claude-cli');

function tid() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// The brief's name to the status file's slug: "2026-12-01-alpha-fix" -> "alpha-fix" (as cleanup.js does).
function slugAv(namn) {
  return String(namn).replace(/\.(md|jsonl)$/i, '').replace(/^\d{4}-\d{2}-\d{2}-/, '');
}

function pidFil(rot, slug) {
  return path.join(rot, 'status', 'kor', `${slugAv(slug)}.pid`);
}

// The same folder gives the same lock however it is written: /c/work/x, C:\work\x\ or c:/WORK/x.
function mappNyckel(mapp) {
  let p = path.resolve(windowsSokvag(mapp)).replace(/[\\/]+$/, '');
  if (process.platform === 'win32') p = p.toLowerCase();
  const namn = path.basename(p).replace(/[^\w.-]+/g, '_') || 'root';
  return `${namn}-${crypto.createHash('sha1').update(p).digest('hex').slice(0, 8)}`;
}

function lasFil(rot, mapp) {
  return path.join(rot, 'status', 'kor', `${mappNyckel(mapp)}.lock`);
}

function lasPid(rot, slug) {
  try { return JSON.parse(fs.readFileSync(pidFil(rot, slug), 'utf8')); } catch { return null; }
}

// '' when nothing is known (no pid file: the agent was not started by agent.sh), 'kör' while the pid lives,
// 'borta' when the run has ended or its process is gone.
// uppdaterad is the status file's Updated: written after the run's end, it comes from a later session on the same task
// (started some other way), and the old pid file says nothing about it. A run killed before it could write its end
// cannot be told apart that way, and stays 'borta' until a new agent.sh run on the task.
function korStatus(rot, slug, uppdaterad = '') {
  const p = lasPid(rot, slug);
  if (!p || !p.pid) return { status: '', pid: 0 };
  const statusTid = String(uppdaterad).replace('T', ' ').slice(0, 16);
  if (p.end && statusTid && statusTid > p.end) return { status: '', pid: p.pid };
  if (p.end || !lever(p.pid)) return { status: 'borta', pid: p.pid, end: p.end || '' };
  return { status: 'kör', pid: p.pid };
}

// Returns '' when the run may start, otherwise why it may not.
function start(rot, slug, pid, logg, mapp, wt = null) {
  const fil = pidFil(rot, slug);
  fs.mkdirSync(path.dirname(fil), { recursive: true });
  const lock = mapp ? lasFil(rot, mapp) : '';
  if (lock) {
    const r = tagPidLas(lock, pid, { slug: slugAv(slug), folder: mapp, start: tid() });
    if (!r.ok) {
      const h = r.holder || {};
      const vem = h.slug ? ` (${h.slug}, pid ${h.pid}, since ${h.start})` : '';
      return `another agent already runs in ${mapp}${vem}. Wait until it is done, or continue it with agent-resume.sh when it has ended.`;
    }
  }
  // The lock's path is kept in the pid file: at the end the runner stands in the project folder, so a relative folder
  // would resolve to another lock.
  const rad = { pid: Number(pid), slug: slugAv(slug), folder: mapp || '', log: logg || '', lock, start: tid() };
  if (wt && wt.main) rad.worktree = { path: mapp, main: wt.main, branch: wt.branch || '', base: wt.base || '' };
  fs.writeFileSync(fil, JSON.stringify(rad) + '\n');
  return '';
}

function slut(rot, slug, pid, kod, mapp) {
  const p = lasPid(rot, slug);
  const egen = p && String(p.pid) === String(pid);
  if (egen && p.lock) slappPidLas(p.lock, pid);
  else if (mapp) slappPidLas(lasFil(rot, mapp), pid);
  if (!egen) return;
  // A run lock (run-lock.cjs) the run forgot to release goes with the run.
  try {
    const kor = path.join(rot, 'status', 'kor');
    for (const f of fs.readdirSync(kor).filter((n) => n.endsWith('.run.lock'))) {
      try {
        const h = JSON.parse(fs.readFileSync(path.join(kor, f), 'utf8'));
        if (h.task === slugAv(slug) && String(h.pid) === String(pid)) fs.unlinkSync(path.join(kor, f));
      } catch { /* half-written or gone */ }
    }
  } catch { /* no folder */ }
  p.end = tid();
  p.code = Number(kod);
  fs.writeFileSync(pidFil(rot, slug), JSON.stringify(p) + '\n');
}

module.exports = { slugAv, pidFil, lasPid, korStatus, mappNyckel, lasFil };

if (require.main === module) {
  const [cmd, slug, pid, ...rest] = process.argv.slice(2);
  if (!['start', 'end'].includes(cmd) || !slug || !pid) {
    console.error('Usage: agent-run.cjs start <slug> <pid> <log> <folder> [<main> <branch> <base>] | end <slug> <pid> <exit code> [folder]');
    process.exit(2);
  }
  const rot = requireRoot();
  if (cmd === 'start') {
    const wt = rest[2] ? { main: rest[2], branch: rest[3], base: rest[4] } : null;
    const hinder = start(rot, slug, pid, rest[0], rest[1], wt);
    if (hinder) {
      console.error(`ERROR: ${hinder}`);
      process.exit(4);
    }
  } else {
    slut(rot, slug, pid, rest[0], rest[1]);
  }
}
