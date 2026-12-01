// One file per agent run, status/kor/<slug>.pid in the notebook, written by agent.sh and agent-resume.sh. It lets radar.js
// and doctor.js tell an agent that died (or ended without rewriting its status file) from one that still runs.
//
//   node scripts/agent-run.cjs start <slug> <pid> <log> <folder>   the run starts: { pid, slug, folder, log, start }
//   node scripts/agent-run.cjs end <slug> <pid> <exit code>         the run ended: adds end and code (only for the same pid)
//
// <slug> is the brief's name without a leading date (the status file's name), <pid> the runner's Windows pid.
// The file stays after the end, so a status file still saying running after its run ended is seen as gone.
'use strict';

const fs = require('fs');
const path = require('path');
const { requireRoot } = require('./root');
const { lever } = require('./lock.cjs');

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

function lasPid(rot, slug) {
  try { return JSON.parse(fs.readFileSync(pidFil(rot, slug), 'utf8')); } catch { return null; }
}

// '' when nothing is known (no pid file: the agent was not started by agent.sh), 'kör' while the pid lives,
// 'borta' when the run has ended or its process is gone.
function korStatus(rot, slug) {
  const p = lasPid(rot, slug);
  if (!p || !p.pid) return { status: '', pid: 0 };
  if (p.end || !lever(p.pid)) return { status: 'borta', pid: p.pid, end: p.end || '' };
  return { status: 'kör', pid: p.pid };
}

function start(rot, slug, pid, logg, mapp) {
  const fil = pidFil(rot, slug);
  fs.mkdirSync(path.dirname(fil), { recursive: true });
  fs.writeFileSync(fil, JSON.stringify({ pid: Number(pid), slug: slugAv(slug), folder: mapp || '', log: logg || '', start: tid() }) + '\n');
}

function slut(rot, slug, pid, kod) {
  const p = lasPid(rot, slug);
  if (!p || String(p.pid) !== String(pid)) return;
  p.end = tid();
  p.code = Number(kod);
  fs.writeFileSync(pidFil(rot, slug), JSON.stringify(p) + '\n');
}

module.exports = { slugAv, pidFil, lasPid, korStatus };

if (require.main === module) {
  const [cmd, slug, pid, ...rest] = process.argv.slice(2);
  if (!['start', 'end'].includes(cmd) || !slug || !pid) {
    console.error('Usage: agent-run.cjs start <slug> <pid> <log> <folder> | end <slug> <pid> <exit code>');
    process.exit(2);
  }
  const rot = requireRoot();
  if (cmd === 'start') start(rot, slug, pid, rest[0], rest[1]);
  else slut(rot, slug, pid, rest[0]);
}
