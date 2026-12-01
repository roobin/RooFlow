// Test for the project maps (scripts/maps.js, mapsDir in rooflow.json, the doctor line, the template and the agent skill),
// in tests/_tmp/maps (removed afterwards). Run: node tests/test-maps.js
'use strict';
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');
const maps = require('../scripts/maps');

const repo = path.join(__dirname, '..');
const rot = path.join(__dirname, '_tmp', 'maps');
let fel = 0;
const ok = (v, t) => { console.log((v ? 'OK   ' : 'FAIL ') + t); if (!v) fel++; };
const skriv = (rel, text) => { fs.mkdirSync(path.dirname(path.join(rot, rel)), { recursive: true }); fs.writeFileSync(path.join(rot, rel), text); };
const env = { ...process.env, ROOFLOW_ROOT: rot, ROOFLOW_PLUGINS_DIR: path.join(rot, 'no-plugins') };
const doctor = () => spawnSync('node', [path.join(repo, 'scripts', 'doctor.js')], { encoding: 'utf8', env }).stdout;
const cli = (...a) => spawnSync('node', [path.join(repo, 'scripts', 'maps.js'), ...a], { encoding: 'utf8', env });

try {
  fs.rmSync(rot, { recursive: true, force: true });
  skriv('rooflow.json', JSON.stringify({ format: 1, categories: { work: { label: 'work' }, far: { label: 'far', machine: 'Other-PC' }, archive: { label: 'archive', hidden: true } } }));
  skriv('projects.md', [
    '| Folder | Category | Own repo | Remote | State | Comment |', '|---|---|---|---|---|---|',
    '| Alpha | work | yes | no | now | |',
    '| Beta | work | yes | no | next | |',
    '| Gamma | work | yes | no | waiting | |',
    '| Delta | far | yes | no | now | |',
    '| Old | archive | yes | no | now | |',
  ].join('\n') + '\n');

  ok(maps.mapsFolder(rot) === path.join(rot, 'maps'), 'the maps folder is maps/ by default');
  ok(JSON.stringify(maps.missing(rot)) === '["alpha","beta"]', 'missing: now and next without a map; not waiting, not another machine, not hidden');
  let ut = doctor();
  ok(/^OK\s+2 project\(s\) in state now or next have no map in maps\/ yet: alpha, beta/m.test(ut), 'doctor lists the projects without a map, as an OK line');

  skriv('maps/Alpha.md', 'Verified: abc1234 2026-12-01\n');
  ok(JSON.stringify(maps.missing(rot)) === '["beta"]', 'a map is found without regard to case (Alpha.md)');
  ok(cli('path', 'alpha').stdout.trim() === path.join(rot, 'maps', 'Alpha.md'), 'maps.js path names the existing file');
  ok(cli('path', 'beta').stdout.trim() === path.join(rot, 'maps', 'beta.md'), 'maps.js path names the file to create');

  // A notebook that already has its maps in another folder.
  const conf = JSON.parse(fs.readFileSync(path.join(rot, 'rooflow.json'), 'utf8'));
  skriv('rooflow.json', JSON.stringify({ ...conf, mapsDir: 'kartor' }));
  skriv('kartor/alpha.md', 'Verified: abc1234 2026-12-01\n');
  skriv('kartor/beta.md', 'Verified: abc1234 2026-12-01\n');
  ok(maps.mapsFolder(rot) === path.join(rot, 'kartor') && maps.missing(rot).length === 0, 'mapsDir: "kartor" is used instead of maps/');
  ut = doctor();
  ok(/^OK\s+every project in state now or next has a map in kartor\//m.test(ut), 'doctor: every project has a map, in the configured folder');
  ok(cli('missing').stdout.trim() === '', 'maps.js missing prints nothing when every map is there');

  // The template and the skill.
  const mall = fs.readFileSync(path.join(repo, 'templates', 'map.md'), 'utf8');
  ok(mall.startsWith('Verified: ') && /## Topics/.test(mall) && /## Traps/.test(mall) && /CLAUDE\.md/.test(mall), 'templates/map.md: Verified first, Topics, Traps, and a pointer to CLAUDE.md');
  ok(mall.split('\n').length <= 40, 'templates/map.md is at most 40 lines');
  const skill = fs.readFileSync(path.join(repo, 'skills', 'agent', 'SKILL.md'), 'utf8');
  ok(/add a line under Traps in the map/.test(skill), 'the brief template asks the agent to add a trap to the map');
  ok(/scout/i.test(skill) && /file:line/.test(skill), 'the agent skill sends lookups to a scout that answers with file:line');
} catch (e) {
  console.log('FAIL exception: ' + (e.stack || e.message));
  fel++;
} finally {
  fs.rmSync(rot, { recursive: true, force: true });
}

console.log(fel === 0 ? '\nAll map tests passed' : `\n${fel} test(s) failed`);
process.exit(fel === 0 ? 0 : 1);
