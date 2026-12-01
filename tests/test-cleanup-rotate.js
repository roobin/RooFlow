// Test for the rotation of status/journal.jsonl and status/subagents.jsonl in scripts/cleanup.js, in tests/_tmp/cleanup-rotate.
// Run: node tests/test-cleanup-rotate.js
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const rot = path.join(__dirname, '_tmp', 'cleanup-rotate');
const skript = path.join(__dirname, '..', 'scripts', 'cleanup.js');
let fel = 0;
const ok = (v, t) => { console.log((v ? 'OK   ' : 'FAIL ') + t); if (!v) fel++; };
const lasf = (rel) => fs.readFileSync(path.join(rot, rel), 'utf8');
const finns = (rel) => fs.existsSync(path.join(rot, rel));
const clean = (...a) => execFileSync('node', [skript, ...a], { encoding: 'utf8', env: { ...process.env, ROOFLOW_ROOT: rot } });
const sh = (...a) => execFileSync('git', ['-C', rot, '-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8' });
const tid = (dagar) => {
  const d = new Date(Date.now() - dagar * 86400000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
const gammalManad = tid(100).slice(0, 7);
const rad = (o) => JSON.stringify(o);

try {
  fs.rmSync(rot, { recursive: true, force: true });
  fs.mkdirSync(path.join(rot, 'status'), { recursive: true });
  fs.mkdirSync(path.join(rot, 'archive'), { recursive: true });
  fs.writeFileSync(path.join(rot, 'rooflow.json'), '{"format":1}');
  fs.writeFileSync(path.join(rot, 'decisions.md'), '# Decisions\n\nNext Id: B1\n\n## Open\n\n## Decided\n');

  // Journal: five old alpha reports (the last three per project stay), two old beta reports (both stay), twelve new gamma
  // reports (the last twelve overall stay anyway) and a broken line (never moved).
  const journal = [];
  for (let i = 1; i <= 5; i++) journal.push(rad({ time: tid(100), id: `A${i}`, project: 'alpha', report: `REPORT alpha ${i}` }));
  for (let i = 1; i <= 2; i++) journal.push(rad({ time: tid(100), id: `B${i}`, project: 'beta', report: `REPORT beta ${i}` }));
  journal.push('not json');
  for (let i = 1; i <= 12; i++) journal.push(rad({ time: tid(1), id: `C${i}`, project: 'gamma', report: `REPORT gamma ${i}` }));
  fs.writeFileSync(path.join(rot, 'status', 'journal.jsonl'), journal.join('\n') + '\n');

  // Subagents: s1 (start and a done that comes later in the file) and s2 (start only) are old; s3..s14 are new.
  const sub = [
    rad({ time: tid(100), event: 'start', id: 's1', project: 'alpha', task: 'old one', model: 'haiku' }),
    rad({ time: tid(100), event: 'start', id: 's2', project: 'alpha', task: 'old without done', model: 'haiku' }),
  ];
  for (let i = 3; i <= 14; i++) sub.push(rad({ time: tid(1), event: 'start', id: `s${i}`, project: 'gamma', task: `new ${i}`, model: 'haiku' }));
  sub.splice(4, 0, rad({ time: tid(100), event: 'done', id: 's1', project: 'alpha', task: 'old one done', model: 'haiku' }));
  fs.writeFileSync(path.join(rot, 'status', 'subagents.jsonl'), sub.join('\n') + '\n');
  const journalFore = lasf('status/journal.jsonl');
  const subFore = lasf('status/subagents.jsonl');

  sh('init', '-q');
  sh('add', '-A');
  sh('commit', '-q', '-m', 'start');

  const torr = clean();
  ok(torr.includes('journal and subagents, lines from before last month'), 'dry run: the rotation heading');
  ok(torr.includes(`status/journal.jsonl -> archive/journal-${gammalManad}.jsonl (2 lines)`), 'dry run: two old alpha lines from the journal');
  ok(torr.includes(`status/subagents.jsonl -> archive/subagents-${gammalManad}.jsonl (3 lines)`), 'dry run: three old subagent lines (s1 start and done, s2)');
  ok(lasf('status/journal.jsonl') === journalFore, 'dry run changes nothing');

  clean('--run', '--commit');
  const j = lasf('status/journal.jsonl');
  ok(!/"id":"A1"/.test(j) && !/"id":"A2"/.test(j), 'journal: the two oldest alpha lines are moved');
  ok(['A3', 'A4', 'A5', 'B1', 'B2', 'C1', 'C12'].every((id) => j.includes(`"id":"${id}"`)) && j.includes('not json'), 'journal: the last three per project, the new lines and the broken line stay');
  const ark = lasf(`archive/journal-${gammalManad}.jsonl`);
  ok(/"id":"A1"/.test(ark) && /"id":"A2"/.test(ark) && ark.split('\n').filter(Boolean).length === 2, 'the journal archive for the month holds the two lines');
  const s = lasf('status/subagents.jsonl');
  ok(!/"id":"s1"/.test(s) && !/"id":"s2"/.test(s) && /"id":"s3"/.test(s) && /"id":"s14"/.test(s), 'subagents: s1 and s2 moved, the new ones stay');
  const sark = lasf(`archive/subagents-${gammalManad}.jsonl`);
  ok(/"event":"start","id":"s1"/.test(sark) && /"event":"done","id":"s1"/.test(sark), "subagents: a start and its done move together");
  const logg = lasf('archive/cleanup-log.jsonl').split('\n').filter(Boolean).map((x) => JSON.parse(x)).filter((x) => x.rule === 'rotate');
  ok(logg.length === 2 && logg.every((x) => x.count === x.hashes.length && x.count > 0), 'the cleanup log has one rotate row per file and month, with a hash per line');
  ok(sh('status', '--porcelain').trim() === '', 'working copy clean after --commit: [' + sh('status', '--porcelain').trim() + ']');
  ok(sh('ls-files', 'archive').includes(`archive/journal-${gammalManad}.jsonl`), 'the archive files are committed');

  // What Radar reads is still there: three reports for alpha.
  process.env.ROOFLOW_ROOT = rot;
  const radar = require('../scripts/radar.js');
  ok(radar.tolkaJournal(j).filter((x) => x.projekt === 'alpha').length === 3, 'radar still finds the last three alpha reports');

  ok(!clean().includes('journal and subagents'), 'a second dry run has nothing to rotate');

  const idag = tid(0).slice(0, 10);
  clean('--restore', idag);
  ok(lasf('status/journal.jsonl').split('\n').filter(Boolean).sort().join('\n') === journalFore.split('\n').filter(Boolean).sort().join('\n'), '--restore brings every journal line back');
  ok(lasf('status/subagents.jsonl').split('\n').filter(Boolean).sort().join('\n') === subFore.split('\n').filter(Boolean).sort().join('\n'), '--restore brings every subagent line back');
  ok(lasf(`archive/journal-${gammalManad}.jsonl`).trim() === '', 'the lines are gone from the archive');
  ok(lasf('status/journal.jsonl').indexOf('"id":"A1"') < lasf('status/journal.jsonl').indexOf('"id":"C12"'), 'restored lines come first (they are the oldest)');
  clean('--restore', idag);
  ok(lasf('status/journal.jsonl').split('\n').filter((x) => x.includes('"id":"A1"')).length === 1, 'a double restore does no harm');
  ok(finns('status/journal.jsonl'), 'the journal still exists');
} finally {
  fs.rmSync(rot, { recursive: true, force: true });
}
console.log(fel ? `\n${fel} failed` : '\nAll tests passed');
process.exit(fel ? 1 : 0);
