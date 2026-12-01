// Test for scripts/backup.js in tests/_tmp/backup (removed afterwards). The robocopy part only runs on Windows.
// Run: node tests/test-backup.js
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { uteslutningar, robocopyArgs } = require('../scripts/backup.js');

const bas = path.join(__dirname, '_tmp', 'backup');
const rot = path.join(bas, 'notebook');
const mal = path.join(bas, 'target');
const skript = path.join(__dirname, '..', 'scripts', 'backup.js');
let fel = 0;
const ok = (v, t) => { console.log((v ? 'OK   ' : 'FAIL ') + t); if (!v) fel++; };
const skriv = (rel, text) => { fs.mkdirSync(path.dirname(path.join(rot, rel)), { recursive: true }); fs.writeFileSync(path.join(rot, rel), text); };
const finns = (rel) => fs.existsSync(path.join(mal, rel));
const git = (...a) => execFileSync('git', ['-C', rot, '-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...a], { encoding: 'utf8' });
const kor = (...a) => spawnSync('node', [skript, ...a], { encoding: 'utf8', env: { ...process.env, ROOFLOW_ROOT: rot, GIT_AUTHOR_NAME: 'test', GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_NAME: 'test', GIT_COMMITTER_EMAIL: 'test@example.invalid' } });

try {
  fs.rmSync(bas, { recursive: true, force: true });
  const config = { format: 1, backup: { type: 'folder', target: mal, when: 'day', exclude: ['archive/kontoret/tools', 'notes/private.md'] } };
  const FILER = {
    'rooflow.json': JSON.stringify(config),
    'decisions.md': '# Decisions\nåäö\n',
    '.gitignore': 'status/kor/\nradar.md\nbin/\n!/bin/\n',
    'status/logg/run.jsonl': '{"secret":"x"}\n',
    'archive/2026-11/logg/old.jsonl': '{}\n',
    'archive/kontoret/tools/big.dll': 'dll',
    'archive/kontoret/keep.md': 'kept\n',
    '.claude/settings.local.json': '{}',
    '.claude/settings.json': '{}',
    'status/kor/agent.pid': '1',
    'radar.md': 'radar',
    'bin/tool.js': '// tracked despite bin/',
    'notes/private.md': 'private',
    'notes/public.md': 'public',
  };
  for (const [rel, text] of Object.entries(FILER)) skriv(rel, text);
  execFileSync('git', ['init', '-q', rot]);

  const lasta = require('../scripts/root').loadConfig(rot).config.backup;
  ok(lasta.target === mal && lasta.when === 'day' && lasta.exclude.length === 2, 'loadConfig: backup keeps target, when and exclude');

  // The exclusion list, read from git.
  const u = uteslutningar(rot, config.backup.exclude, true);
  const harMapp = (rel) => u.mappar.includes(path.join(rot, rel));
  ok(u.mappar.includes('.git') && u.mappar.includes('logg'), 'exclusions: .git and logg by name, at any depth');
  ok(u.filer.includes(path.join(rot, '.claude', 'settings.local.json')), 'exclusions: .claude/settings.local.json');
  ok(harMapp('status/kor') && u.filer.includes(path.join(rot, 'radar.md')), 'exclusions: .gitignore folders as /XD, files as /XF');
  ok(!harMapp('bin'), 'exclusions: a negated pattern (!/bin/) is not left out');
  ok(harMapp('archive/kontoret/tools') && u.filer.includes(path.join(rot, 'notes', 'private.md')), 'exclusions: backup.exclude, a folder as /XD and a file as /XF');

  // Without git: the plain .gitignore reading.
  const utan = uteslutningar(rot, [], false);
  ok(utan.mappar.includes('radar.md') && utan.filer.includes('radar.md') && utan.mappar.includes(path.join(rot, 'status', 'kor')), 'without git: names at any depth, paths with a slash as full paths');
  ok(utan.mappar.includes('bin'), 'without git: a negation (!/bin/) is not understood, bin/ is left out (a plain reading)');

  // The robocopy arguments: never /MIR or /PURGE, retries short.
  const args = robocopyArgs(rot, mal, u);
  ok(args[0] === rot && args[1] === mal && args.includes('/E') && args.includes('/R:1') && !args.some((a) => /^\/(MIR|PURGE)$/i.test(a)), 'robocopy: /E, /R:1, no /MIR or /PURGE');
  ok(robocopyArgs('O:\\', 'P:\\', { mappar: [], filer: [] })[1] === 'P:\\.', 'robocopy: a drive root gets a dot, so the quote is not escaped');

  // Settings that do not allow a folder backup: exit code 2, nothing done.
  skriv('rooflow.json', JSON.stringify({ format: 1, backup: { type: 'git', target: 'x' } }));
  ok(kor().status === 2, 'backup.type git: exit code 2');
  skriv('rooflow.json', JSON.stringify({ format: 1, backup: { type: 'folder', target: path.join(rot, 'inside') } }));
  ok(kor().status === 2, 'a target inside the notebook: exit code 2');
  skriv('rooflow.json', JSON.stringify(config));
  const dry = kor('--dry');
  ok(dry.status === 0 && JSON.parse(dry.stdout)[1] === mal && !fs.existsSync(mal), '--dry: prints the arguments, copies nothing');
  ok(spawnSync('git', ['-C', rot, 'rev-parse', 'HEAD']).status !== 0, '--dry: commits nothing');

  if (process.platform !== 'win32') {
    console.log('OK   robocopy part skipped (not Windows)');
  } else {
    fs.mkdirSync(mal, { recursive: true });
    fs.writeFileSync(path.join(mal, 'only-on-target.md'), 'stays');
    let r = kor();
    ok(r.status === 0, 'the backup ran (exit code 0)' + (r.status ? ': ' + r.stderr : ''));
    ok(/notebook \d{4}-\d{2}-\d{2}/.test(git('log', '-1', '--format=%s')), 'the notebook was committed first');
    ok(finns('decisions.md') && finns('.claude/settings.json') && finns('bin/tool.js') && finns('archive/kontoret/keep.md') && finns('notes/public.md'), 'the ordinary files are copied');
    ok(fs.readFileSync(path.join(mal, 'decisions.md'), 'utf8').includes('åäö'), 'UTF-8 content arrives unchanged');
    ok(!finns('.git') && !finns('status/logg') && !finns('archive/2026-11/logg'), '.git and the logg folders are not copied');
    ok(!finns('.claude/settings.local.json') && !finns('status/kor') && !finns('radar.md'), 'settings.local.json and what .gitignore ignores are not copied');
    ok(!finns('archive/kontoret/tools') && !finns('notes/private.md'), 'backup.exclude is not copied');
    ok(finns('only-on-target.md'), 'nothing on the target is deleted');
    r = kor();
    ok(r.status === 0, 'a second run with nothing to commit is fine');
  }
} finally {
  fs.rmSync(bas, { recursive: true, force: true });
}

console.log(fel ? `${fel} FAILED` : 'All OK');
process.exit(fel ? 1 : 0);
