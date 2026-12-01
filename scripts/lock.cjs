// Lock file around a file that several writers change (decisions.md: agents, the session, the panel). Without a lock two
// writers read the same "Next Id" and give two decisions the same Id.
//
//   const { medLas } = require('./lock.cjs');
//   medLas('decisions.md', () => { ...read, change, write... });
//
// The lock file is named <file>.lock and holds pid and time. A writer that cannot get the lock waits up to VANTA_MS; a lock
// older than GAMMALT_MS counts as forgotten (the writer died) and is removed. It resolves itself, never by a person.
'use strict';

const fs = require('fs');

const VANTA_MS = 10_000;
const GAMMALT_MS = 60_000;
const SOV_MS = 50;

function sov(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function ageMs(lock) {
  try {
    const t = Number(JSON.parse(fs.readFileSync(lock, 'utf8')).tid);
    if (Number.isFinite(t)) return Date.now() - t;
  } catch {
    // Half-written or broken file: the file's modification time applies.
  }
  try {
    return Date.now() - fs.statSync(lock).mtimeMs;
  } catch {
    return 0;
  }
}

function tagLas(fil, vanta = VANTA_MS, gammalt = GAMMALT_MS) {
  const lock = `${fil}.lock`;
  const slut = Date.now() + vanta;
  for (;;) {
    try {
      const fd = fs.openSync(lock, 'wx');
      fs.writeSync(fd, JSON.stringify({ pid: process.pid, tid: Date.now() }));
      fs.closeSync(fd);
      return lock;
    } catch (e) {
      // EPERM on Windows: the lock file is being deleted by another writer right now. Wait as for EEXIST.
      if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e;
    }
    if (ageMs(lock) > gammalt) {
      try { fs.unlinkSync(lock); } catch { /* another writer got there first */ }
      continue;
    }
    if (Date.now() >= slut) throw new Error(`${lock} is locked by another writer (waited ${vanta / 1000} s)`);
    sov(SOV_MS);
  }
}

function medLas(fil, fn, vanta, gammalt) {
  const lock = tagLas(fil, vanta, gammalt);
  try {
    return fn();
  } finally {
    try { fs.unlinkSync(lock); } catch { /* already gone */ }
  }
}

// Does the process live? process.kill(pid, 0) sends no signal, it only asks. EPERM means it lives but belongs to someone else.
// A pid from Git Bash must be the Windows pid (/proc/$$/winpid), not $$: Node only sees Windows pids.
function lever(pid) {
  const n = Number(pid);
  if (!Number.isInteger(n) || n <= 0) return false;
  try {
    process.kill(n, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
}

// A lock held by a process for as long as it lives (an agent run: hours, not seconds). It does not wait: it returns
// { ok: true } or { ok: false, holder } with what the holder wrote. A lock whose pid is dead counts as forgotten and is taken.
// Released with slappPidLas by the same pid.
function tagPidLas(lock, pid, info = {}) {
  for (let forsok = 0; forsok < 5; forsok++) {
    try {
      const fd = fs.openSync(lock, 'wx');
      fs.writeSync(fd, JSON.stringify({ ...info, pid: Number(pid), tid: Date.now() }));
      fs.closeSync(fd);
      return { ok: true };
    } catch (e) {
      if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e;
    }
    let holder = null;
    try { holder = JSON.parse(fs.readFileSync(lock, 'utf8')); } catch { /* half-written, or gone in the meantime */ }
    if (holder && lever(holder.pid)) return { ok: false, holder };
    // A half-written lock younger than a second belongs to a writer that is still writing it.
    if (!holder && ageMs(lock) < 1000) { sov(SOV_MS); continue; }
    try { fs.unlinkSync(lock); } catch { /* another writer got there first */ }
  }
  return { ok: false, holder: null };
}

function slappPidLas(lock, pid) {
  try {
    if (String(JSON.parse(fs.readFileSync(lock, 'utf8')).pid) !== String(pid)) return;
    fs.unlinkSync(lock);
  } catch { /* gone, or not ours */ }
}

module.exports = { medLas, tagLas, lever, tagPidLas, slappPidLas, VANTA_MS, GAMMALT_MS };
