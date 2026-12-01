// Test for the run lock per project (scripts/run-lock.cjs), how agent-run.cjs ends it and how radar.js shows "Needs: run",
// in tests/_tmp/run-lock (removed afterwards). Run: node tests/test-run-lock.js
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const rl = require('../scripts/run-lock.cjs');

const rot = path.join(__dirname, '_tmp', 'run-lock');
const skript = path.join(__dirname, '..', 'scripts', 'run-lock.cjs');
const agentRun = path.join(__dirname, '..', 'scripts', 'agent-run.cjs');
let fel = 0;
const ok = (v, t) => { console.log((v ? 'OK   ' : 'FAIL ') + t); if (!v) fel++; };
const skriv = (rel, text) => { fs.mkdirSync(path.dirname(path.join(rot, rel)), { recursive: true }); fs.writeFileSync(path.join(rot, rel), text); };
const env = { ...process.env, ROOFLOW_ROOT: rot };
const kor = (...a) => spawnSync('node', [skript, ...a], { encoding: 'utf8', env });
const nu = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const dodPid = Number(spawnSync('node', ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' }).stdout);

try {
  fs.rmSync(rot, { recursive: true, force: true });
  skriv('rooflow.json', JSON.stringify({ format: 1, projects: { web: { singleRun: true } } }));
  skriv('projects.md', '| Folder | Category | Own repo | Remote | State | Comment |\n|---|---|---|---|---|---|\n');

  ok(rl.singleRun(rot, 'web') && !rl.singleRun(rot, 'other'), 'singleRun is read from rooflow.json projects.<slug>');

  // Two agents of the same project: the first gets the lock, the second is refused and told to write Needs: run.
  skriv('status/kor/web-a.pid', JSON.stringify({ pid: process.pid, slug: 'web-a' }));
  skriv('status/kor/web-b.pid', JSON.stringify({ pid: process.pid, slug: 'web-b' }));
  let r = kor('take', 'web', '2026-12-01-web-a');
  ok(r.status === 0 && /run lock for web: web-a/.test(r.stdout), 'take: the first task gets the lock (a leading date is dropped)');
  ok(!/singleRun/.test(r.stdout), 'take: no note for a project with singleRun');
  ok(kor('take', 'web', 'web-a').status === 0, 'take: the holder may take it again');
  r = kor('take', 'web', 'web-b');
  ok(r.status === 4 && /web-a/.test(r.stderr) && /Needs: run/.test(r.stderr), 'take: a second task is refused with exit 4, names the holder and says to write Needs: run');
  ok(kor('status', 'web').stdout.startsWith('web-a'), 'status names the holder');

  // radar: the waiting task is in the run group, with the holder.
  skriv('status/web-b.md', `State: running\nDoing: coded, waits to run the app\nNeeds: run\nTask: web-b\nProject: web\nUpdated: ${nu()}\n`);
  let k = spawnSync('node', [path.join(__dirname, '..', 'scripts', 'radar.js'), '--quiet'], { env, encoding: 'utf8' });
  ok(k.status === 0, 'radar.js runs' + (k.status ? ': ' + k.stderr.slice(0, 200) : ''));
  let j = JSON.parse(fs.readFileSync(path.join(rot, 'status', 'radar.json'), 'utf8'));
  const w = j.rorSig.find((x) => x.slug === 'web-b');
  ok(w && w.lage === 'väntar: run (web-a)' && w.vantarPa === 'run', 'radar: Needs: run is shown as "väntar: run (<holder>)" in the run group');
  ok(j.vantarPa.run.length === 1 && j.vantarPa.annat.length === 0, 'radar.json: vantarPa.run holds the waiting task');
  ok(j.runLocks.length === 1 && j.runLocks[0].project === 'web' && j.runLocks[0].task === 'web-a', 'radar.json: runLocks names the held lock');
  ok(fs.readFileSync(path.join(rot, 'radar.md'), 'utf8').includes('run (web-a)'), 'radar.md shows the wait with the holder');

  // release: only the holder's, and it names who waits.
  r = kor('release', 'web', 'web-b');
  ok(/did not hold/.test(r.stdout) && fs.existsSync(rl.lockFile(rot, 'web')), 'release by another task changes nothing');
  r = kor('release', 'web', 'web-a');
  ok(/released/.test(r.stdout) && /waiting to run web: web-b/.test(r.stdout) && !fs.existsSync(rl.lockFile(rot, 'web')), 'release by the holder frees it and names web-b as waiting');

  // A holder whose run has died is free; a holder without a pid file is free after STALE_HOURS.
  skriv('status/kor/web-a.pid', JSON.stringify({ pid: dodPid, slug: 'web-a' }));
  ok(kor('take', 'web', 'web-a').status === 0, 'take with a dead run pid succeeds (the lock is written)');
  ok(kor('take', 'web', 'web-b').status === 0, 'a lock whose run has died is taken over');
  rl.release(rot, 'web', 'web-b');
  ok(kor('take', 'web', 'by-hand').status === 0 && kor('take', 'web', 'web-b').status === 4, 'a task without a pid file holds the lock');
  const lf = rl.lockFile(rot, 'web');
  const h = JSON.parse(fs.readFileSync(lf, 'utf8'));
  fs.writeFileSync(lf, JSON.stringify({ ...h, tid: Date.now() - (rl.STALE_HOURS + 1) * 3600_000 }));
  ok(kor('take', 'web', 'web-b').status === 0, `without a pid the lock is free after ${rl.STALE_HOURS} hours`);
  rl.release(rot, 'web', 'web-b');

  // agent-run.cjs end releases a run lock its run forgot.
  spawnSync('node', [agentRun, 'start', 'web-c', String(process.pid), 'log.jsonl', 'C:/p-web-c'], { env });
  ok(kor('take', 'web', 'web-c').status === 0, 'web-c (started by agent-run) takes the lock');
  ok(JSON.parse(fs.readFileSync(lf, 'utf8')).pid === process.pid, 'the lock holds the run pid from status/kor/<task>.pid');
  spawnSync('node', [agentRun, 'end', 'web-c', String(process.pid), '0'], { env });
  ok(!fs.existsSync(lf), 'agent-run.cjs end releases the run lock of its task');

  ok(kor('take', 'other', 'x').stdout.includes('no "singleRun"'), 'take on a project without singleRun says so in a note');
  ok(kor('bad').status === 2, 'an unknown command: exit code 2');
} catch (e) {
  console.log('FAIL exception: ' + (e.stack || e.message));
  fel++;
} finally {
  fs.rmSync(rot, { recursive: true, force: true });
}

console.log(fel === 0 ? '\nAll run-lock tests passed' : `\n${fel} test(s) failed`);
process.exit(fel === 0 ? 0 : 1);
