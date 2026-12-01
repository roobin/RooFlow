// Test for the pid file per agent run (scripts/agent-run.cjs) and how radar.js and doctor.js use it, in tests/_tmp/agent-run.
// Run: node tests/test-agent-run.js
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const { slugAv, korStatus } = require('../scripts/agent-run.cjs');
const { lever } = require('../scripts/lock.cjs');

const rot = path.join(__dirname, '_tmp', 'agent-run');
const skript = path.join(__dirname, '..', 'scripts', 'agent-run.cjs');
let fel = 0;
const ok = (v, t) => { console.log((v ? 'OK   ' : 'FAIL ') + t); if (!v) fel++; };
const skriv = (rel, text) => { fs.mkdirSync(path.dirname(path.join(rot, rel)), { recursive: true }); fs.writeFileSync(path.join(rot, rel), text); };
const kor = (...a) => spawnSync('node', [skript, ...a], { encoding: 'utf8', env: { ...process.env, ROOFLOW_ROOT: rot } });
const nu = () => {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// A pid that surely is dead: a process that has already ended.
const dod = spawnSync('node', ['-e', 'process.stdout.write(String(process.pid))'], { encoding: 'utf8' });
const dodPid = Number(dod.stdout);

try {
  fs.rmSync(rot, { recursive: true, force: true });
  skriv('rooflow.json', JSON.stringify({ format: 1 }));

  ok(slugAv('2026-12-01-alpha-fix') === 'alpha-fix' && slugAv('alpha-fix.md') === 'alpha-fix' && slugAv('resumed-abc') === 'resumed-abc', 'slugAv: the leading date and the extension go');
  ok(lever(process.pid) && !lever(dodPid) && !lever('x') && !lever(0), 'lever: this process lives, an ended one and nonsense do not');

  ok(korStatus(rot, 'nothing').status === '', 'no pid file: nothing is known');
  kor('start', '2026-12-01-alive', String(process.pid), 'log.jsonl', 'C:/p');
  ok(korStatus(rot, 'alive').status === 'kör', 'a pid file whose pid lives: running');
  kor('start', 'dead', String(dodPid), 'log.jsonl', 'C:/p-dead');
  ok(korStatus(rot, 'dead').status === 'borta', 'a pid file whose pid is dead: gone');
  kor('end', 'alive', '999999', '0');
  ok(korStatus(rot, 'alive').status === 'kör', 'end with another pid changes nothing');
  kor('end', 'alive', String(process.pid), '0');
  const p = JSON.parse(fs.readFileSync(path.join(rot, 'status', 'kor', 'alive.pid'), 'utf8'));
  ok(korStatus(rot, 'alive').status === 'borta' && p.end && p.code === 0, 'end with the same pid: end and code are written, the run counts as gone');
  ok(kor('bad').status === 2, 'an unknown command: exit code 2');

  // The lock per project folder: one agent per folder while its process lives.
  const { mappNyckel, lasFil } = require('../scripts/agent-run.cjs');
  if (process.platform === 'win32') {
    ok(mappNyckel('/c/Code/Alpha') === mappNyckel('C:\\Code\\alpha\\') && mappNyckel('c:/code/alpha') === mappNyckel('C:/Code/Alpha'), 'the folder key is the same however the folder is written');
  }
  ok(mappNyckel('C:/Code/Alpha') !== mappNyckel('C:/Code/Beta') && /^alpha-[0-9a-f]{8}$/i.test(mappNyckel('C:/Code/Alpha')), 'different folders, different keys; the key starts with the folder name');
  const mappA = path.join(rot, 'project-a');
  let r = kor('start', 'first', String(process.pid), 'l', mappA);
  ok(r.status === 0 && fs.existsSync(lasFil(rot, mappA)), 'the first agent takes the folder lock');
  r = kor('start', 'second', '999999', 'l', mappA);
  ok(r.status === 4 && r.stderr.includes(`another agent already runs in ${mappA} (first, pid ${process.pid}`), 'a second agent in the same folder is refused (exit 4) with a message naming the folder and the first agent');
  ok(korStatus(rot, 'second').status === '', 'the refused agent writes no pid file');
  r = kor('start', 'other', '999999', 'l', path.join(rot, 'project-b'));
  ok(r.status === 0, 'an agent in another folder starts');
  kor('end', 'first', '999999', '0', mappA);
  ok(fs.existsSync(lasFil(rot, mappA)), 'end with another pid leaves the lock');
  kor('end', 'first', String(process.pid), '0', mappA);
  ok(!fs.existsSync(lasFil(rot, mappA)), 'end with the same pid releases the lock');
  fs.writeFileSync(lasFil(rot, mappA), JSON.stringify({ pid: dodPid, slug: 'crashed', tid: Date.now() }));
  r = kor('start', 'after-crash', '999999', 'l', mappA);
  ok(r.status === 0 && JSON.parse(fs.readFileSync(lasFil(rot, mappA), 'utf8')).slug === 'after-crash', 'a lock whose process is dead is taken over');

  // A relative folder: the end runs from inside the project folder, so the lock is released through the path in the pid file.
  fs.mkdirSync(path.join(rot, 'rel', 'project-c'), { recursive: true });
  const relKor = (cwd, ...a) => spawnSync('node', [skript, ...a], { cwd, encoding: 'utf8', env: { ...process.env, ROOFLOW_ROOT: rot } });
  relKor(path.join(rot, 'rel'), 'start', 'relative', String(process.pid), 'l', 'project-c');
  const relLas = lasFil(rot, path.join(rot, 'rel', 'project-c'));
  ok(fs.existsSync(relLas), 'a relative folder takes the lock of the absolute folder');
  relKor(path.join(rot, 'rel', 'project-c'), 'end', 'relative', String(process.pid), '0', 'project-c');
  ok(!fs.existsSync(relLas), 'the end, run from inside the project folder, releases that lock');

  // A later session on the same task (not through agent.sh) writes Updated after the old run's end: not gone.
  const pidRel = path.join(rot, 'status', 'kor', 'later.pid');
  fs.mkdirSync(path.dirname(pidRel), { recursive: true });
  fs.writeFileSync(pidRel, JSON.stringify({ pid: dodPid, slug: 'later', start: '2026-11-01 10:00', end: '2026-11-01 11:00', code: 0 }));
  ok(korStatus(rot, 'later', '2026-11-02 09:00').status === '', 'status Updated after the run ended: the old pid file is ignored');
  ok(korStatus(rot, 'later', '2026-11-01 10:30').status === 'borta' && korStatus(rot, 'later').status === 'borta', 'status Updated before the end (or unknown): gone');

  // Radar: a status file that says running while its run is gone is stuck, and does not count as running now.
  skriv('status/dead.md', `State: running\nDoing: building\nTask: dead\nUpdated: ${nu()}\n`);
  skriv('status/fresh.md', `State: running\nDoing: other\nTask: fresh\nUpdated: ${nu()}\n`);
  kor('start', 'fresh', String(process.pid), 'log.jsonl', 'C:/p-fresh');
  process.env.ROOFLOW_ROOT = rot;
  const radar = require('../scripts/radar.js');
  const d = radar.samla(new Date());
  const dead = d.rorSig.find((r) => r.slug === 'dead');
  ok(dead && dead.borta === true && /^fast \(agent gone, pid \d+\)$/.test(dead.lage), 'radar: running with a gone run is shown as stuck (fast), with the pid');
  ok(!d.korNu.includes('dead') && d.korNu.includes('fresh'), 'radar: the gone agent is not counted as running now; a live one is');
  ok(!d.rorSig.find((r) => r.slug === 'fresh').borta, 'radar: a live run is not flagged');

  // Doctor: the same as a WARNING.
  const doc = spawnSync('node', [path.join(__dirname, '..', 'scripts', 'doctor.js')], { encoding: 'utf8', env: { ...process.env, ROOFLOW_ROOT: rot, ROOFLOW_PLUGINS_DIR: path.join(rot, 'plugins') } });
  ok(/^WARNING\s+1 status file\(s\) say running, but the run's process is gone.*dead \(pid \d+\)/m.test(doc.stdout), 'doctor: a running status file whose run is gone is a WARNING');
} finally {
  fs.rmSync(rot, { recursive: true, force: true });
}

console.log(fel ? `${fel} FAILED` : 'All OK');
process.exit(fel ? 1 : 0);
