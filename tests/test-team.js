// Test for the team space as git (scripts/team.js, radar.js and doctor.js in team mode), with a bare repository and three
// notebooks in tests/_tmp/team (removed afterwards). Run: node tests/test-team.js
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const repo = path.join(__dirname, '..');
const tmp = path.join(__dirname, '_tmp', 'team');
const space = path.join(tmp, 'space.git');
const A = path.join(tmp, 'alice');
const B = path.join(tmp, 'bob');
const C = path.join(tmp, 'cecilia');
const skript = path.join(repo, 'scripts', 'team.js');
let fel = 0;
const ok = (v, t) => { console.log((v ? 'OK   ' : 'FAIL ') + t); if (!v) fel++; };
const skriv = (p, text) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, text); };
const las = (p) => fs.readFileSync(p, 'utf8');
const fwd = (p) => p.replace(/\\/g, '/');
const env = (rot) => ({ ...process.env, ROOFLOW_ROOT: rot, ROOFLOW_PLUGINS_DIR: path.join(tmp, 'no-plugins') });
const team = (rot, ...a) => spawnSync('node', [skript, ...a], { encoding: 'utf8', env: env(rot) });
const git = (cwd, ...a) => execFileSync('git', ['-C', cwd, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const remoteHead = () => { try { return git(space, 'rev-parse', 'main'); } catch { return ''; } };
const notebook = (rot, name, extra = {}) => {
  skriv(path.join(rot, 'rooflow.json'), JSON.stringify({ format: 1, name, categories: { work: { label: 'work' }, private: { label: 'private', private: true } }, team: { enabled: true, space: { type: 'git', target: fwd(space) } }, ...extra }));
  skriv(path.join(rot, 'projects.md'), '| Folder | Category | Own repo | Remote | State | Comment |\n|---|---|---|---|---|---|\n| Alpha | work | yes | no | now | |\n| Diary | private | yes | no | now | |\n');
};

try {
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(tmp, { recursive: true });
  execFileSync('git', ['init', '-q', '--bare', space]);
  notebook(A, 'Alice Example');
  notebook(B, 'Bob');
  // Alice's notebook is a git repository that ignores the clone; Bob's is not a repository.
  git(tmp, 'init', '-q', A);
  skriv(path.join(A, '.gitignore'), 'team/\n');

  // Pull clones (an empty space is fine); a second pull within the interval does nothing.
  let r = team(A, 'pull');
  ok(r.status === 0 && fs.existsSync(path.join(A, 'team', '.git')) && /cloned/.test(r.stdout), 'pull: clones the space into team/');
  ok(!/gitignore/.test(r.stderr), 'pull: no .gitignore warning when the notebook ignores team/');
  ok(team(A, 'pull', '--if-older', '60').stdout.trim() === '', 'pull --if-older: nothing within the interval');

  // Nothing is pushed until Alice shares; then one line says what was pushed.
  r = team(A, 'join', 'al');
  ok(/added you to people\.md/.test(r.stdout) && /^- Alice \(al\)$/m.test(las(path.join(A, 'team', 'people.md'))), 'join: "- <first name> (<short name>)" in people.md, the first name only');
  r = team(A, 'new', 'items', 'Fix login', 'project=alpha', '--title', 'Fix the login');
  const itemRel = r.stdout.trim();
  const today = new Date().toISOString().slice(0, 10);
  ok(new RegExp(`^items/\\d{4}-\\d{2}-\\d{2}-alice-fix-login\\.md$`).test(itemRel), `new: the id is <date>-<first name>-<slug> (${itemRel})`);
  const item = las(path.join(A, 'team', itemRel));
  ok(/^---\nstatus: open\nowner: \nproject: alpha\nbranch: \n---\n# Fix the login/.test(item), 'new: frontmatter status, owner, project, branch and the title');
  ok(remoteHead() === '', 'new and join push nothing');
  r = team(A, 'share');
  ok(r.status === 0 && /^pushed to the team space: .*people\.md/.test(r.stdout) && r.stdout.includes(itemRel), 'share: pushes and says in one line what was pushed');
  // The address is checked in two parts, so the line holds no address of its own.
  const [namn, adress] = git(path.join(A, 'team'), 'log', '-1', '--format=%an|%ae').split('|');
  ok(namn === 'Alice' && adress.split('@')[0] === 'alice' && adress.endsWith('team.invalid'), 'share: the commit carries the first name only, not the machine\'s identity');
  ok(git(tmp, '-C', A, 'status', '--porcelain').split('\n').every((l) => !l.includes('team/')), "the notebook's own git does not see the clone");

  // Bob pulls and sees it; Bob asks Alice a question.
  r = team(B, 'pull');
  ok(/gitignore/.test(r.stderr) === false && fs.existsSync(path.join(B, 'team', itemRel)), 'Bob: pull brings the item');
  const id = path.basename(itemRel, '.md');
  ok(team(B, 'list').stdout.includes(id), 'list names the item');
  r = team(B, 'new', 'questions', 'which-colour', 'to=Alice', '--title', 'Which colour for the button?');
  const fragaRel = r.stdout.trim();
  ok(/^questions\/.*-bob-which-colour\.md$/.test(fragaRel) && /from: Bob/.test(las(path.join(B, 'team', fragaRel))), 'a question has to, from and status');
  ok(team(B, 'share', fragaRel).status === 0, 'Bob shares the question');
  team(A, 'pull');
  r = team(A, 'questions', '--json');
  const q = JSON.parse(r.stdout);
  ok(q.length === 1 && q[0].meta.from === 'Bob' && q[0].title === 'Which colour for the button?', 'questions: the open question to Alice');
  ok(JSON.parse(team(B, 'questions', '--json').stdout).length === 0, 'questions: Bob has none');

  // Radar shows the question to Alice (radar.json and radar.md).
  skriv(path.join(A, 'decisions.md'), '# Decisions\n\nNext Id: B1\n\n## Open\n');
  const k = spawnSync('node', [path.join(repo, 'scripts', 'radar.js'), '--quiet'], { encoding: 'utf8', env: env(A) });
  const j = JSON.parse(las(path.join(A, 'status', 'radar.json')));
  ok(k.status === 0 && j.team && j.team.questions.length === 1 && j.team.questions[0].from === 'Bob', 'radar.json: team.questions holds the question to Alice');
  ok(/QUESTIONS TO YOU \(team\) \(1\)/.test(las(path.join(A, 'radar.md'))), 'radar.md: a section with the question');

  // Claim: the first one wins; a rejected push means someone was first, and nothing of the loser is pushed.
  team(B, 'pull');
  // Bob's push is preceded by Alice's claim (a pre-push hook in Bob's clone runs it once), so Bob's push is rejected.
  const hook = path.join(B, 'team', '.git', 'hooks', 'pre-push');
  skriv(hook, `#!/bin/sh\nif [ ! -f "${fwd(tmp)}/raced" ]; then touch "${fwd(tmp)}/raced"; ROOFLOW_ROOT="${fwd(A)}" node "${fwd(skript)}" claim ${id} >/dev/null 2>&1; fi\nexit 0\n`);
  fs.chmodSync(hook, 0o755);
  // An answer Bob is drafting in another file survives the undone claim.
  const utkast = path.join(B, 'team', fragaRel);
  skriv(utkast, las(utkast) + '\nDraft by Bob.\n');
  r = team(B, 'claim', id);
  ok(las(utkast).includes('Draft by Bob.'), "claim: a lost race keeps Bob's uncommitted draft in another file");
  git(path.join(B, 'team'), 'checkout', '--', fragaRel);
  ok(r.status === 1 && /someone was first/.test(r.stderr) && /Alice's/.test(r.stderr), 'claim: a rejected push says someone was first, and who');
  ok(/owner: Alice/.test(las(path.join(B, 'team', itemRel))) && git(path.join(B, 'team'), 'rev-parse', 'HEAD') === remoteHead(), "claim: Bob's clone has Alice's claim and no commit of his own");
  fs.unlinkSync(hook);
  r = team(B, 'claim', id);
  ok(r.status === 1 && /already Alice's/.test(r.stderr), 'claim: a taken thing is refused');

  // Two shares of different files at once: the second is rebased and pushed.
  team(A, 'pull');
  team(B, 'pull');
  team(A, 'new', 'thoughts', 'idea-a');
  team(B, 'new', 'thoughts', 'idea-b');
  ok(team(A, 'share').status === 0, 'Alice shares a thought');
  r = team(B, 'share');
  ok(r.status === 0 && /pushed/.test(r.stdout), 'Bob shares another thought after her: rebased and pushed');

  // The same file changed by both: nothing pushed, Bob's change stays local.
  team(A, 'pull');
  team(B, 'pull');
  const fragaA = path.join(A, 'team', fragaRel);
  skriv(fragaA, las(fragaA).replace('status: open', 'status: answered') + '\n## Answer\n\nBlue.\n');
  r = team(A, 'share');
  ok(r.status === 0, 'Alice answers the question in the same file and shares');
  const fragaB = path.join(B, 'team', fragaRel);
  skriv(fragaB, las(fragaB) + '\nMore context from Bob.\n');
  const fore = remoteHead();
  r = team(B, 'share');
  ok(r.status === 1 && /someone changed the same file first/.test(r.stderr) && remoteHead() === fore, 'share: a conflict pushes nothing');
  ok(las(fragaB).includes('More context from Bob.') && git(path.join(B, 'team'), 'status', '--porcelain').includes(fragaRel), "share: Bob's change is kept locally");
  git(path.join(B, 'team'), 'checkout', '--', fragaRel);

  // The check before a push: secrets, e-mail, identity numbers, logs, other files, surnames, private projects.
  team(B, 'pull');
  const fore2 = remoteHead();
  const fall = [
    ['thoughts/x-secret.md', '# x\n\npassword: hunter2\n', /secret/],
    ['thoughts/x-mail.md', '# x\n\nWrite to bob@example.org\n', /e-mail/],
    ['thoughts/x-pnr.md', '# x\n\nId 850101-1234\n', /identity number/],
    ['thoughts/x-log.md', '{"type":"result","result":"x"}\n', /log line/],
    ['notes.txt', 'x\n', /not in a known folder/],
    ['items/x-log.jsonl', '{}\n', /only \.md/],
    ['items/x-surname.md', '---\nowner: Bob Surname\n---\n# x\n', /more than a first name/],
    ['items/x-private.md', '---\nproject: diary\n---\n# x\n', /private/],
    ['people.md', '# People\n\n- Bob Surname (bo)\n', /first name/],
  ];
  for (const [rel, text, re] of fall) {
    const p = path.join(B, 'team', rel);
    const hadde = fs.existsSync(p) ? las(p) : null;
    skriv(p, text);
    r = team(B, 'share', rel);
    ok(r.status === 1 && re.test(r.stderr) && remoteHead() === fore2, `check refuses ${rel} (${re.source}) and pushes nothing`);
    if (hadde === null) fs.rmSync(p); else skriv(p, hadde);
  }
  ok(team(B, 'check').status === 0, 'check: a clean clone has nothing to refuse');

  // A Swedish notebook in an English space follows the space; in an empty space it uses its own names.
  notebook(C, 'Cecilia', { language: 'sv' });
  team(C, 'pull');
  r = team(C, 'new', 'items', 'sak');
  ok(/^items\//.test(r.stdout.trim()), 'sv notebook, English space: the space\'s folder names win');
  const space2 = path.join(tmp, 'space2.git');
  execFileSync('git', ['init', '-q', '--bare', space2]);
  fs.rmSync(C, { recursive: true, force: true });
  notebook(C, 'Cecilia', { language: 'sv' });
  const conf = JSON.parse(las(path.join(C, 'rooflow.json')));
  conf.team.space.target = fwd(space2);
  skriv(path.join(C, 'rooflow.json'), JSON.stringify(conf));
  team(C, 'pull');
  ok(/^saker\//.test(team(C, 'new', 'items', 'sak').stdout.trim()) && /personer\.md/.test(team(C, 'join').stdout), 'sv notebook, empty space: saker/ and personer.md');

  // doctor: the clone, its origin, the .gitignore and the first name.
  const doctor = (rot) => spawnSync('node', [path.join(repo, 'scripts', 'doctor.js')], { encoding: 'utf8', env: env(rot) }).stdout;
  let ut = doctor(A);
  ok(/^OK\s+the team clone in team\/ follows team\.space/m.test(ut) && /^OK\s+team\.space \(git\) .* can be reached/m.test(ut), 'doctor: the clone follows the space, and the space is there');
  skriv(path.join(A, '.gitignore'), '\n');
  ut = doctor(A);
  ok(/^WARNING\s+the notebook's \.gitignore does not hold "team\/"/m.test(ut), 'doctor: warns when the notebook does not ignore the clone');
  const confB = JSON.parse(las(path.join(B, 'rooflow.json')));
  skriv(path.join(B, 'rooflow.json'), JSON.stringify({ ...confB, name: '', team: { ...confB.team, space: { type: 'git', target: fwd(tmp) } } }));
  ut = doctor(B);
  ok(/^WARNING\s+team mode needs your first name/m.test(ut), 'doctor: team mode without a name');
  ok(/^WARNING\s+team\/ is a clone of .*, not of team\.space/m.test(ut) && /^WARNING\s+team\.space .* is a folder but not a bare git repository/m.test(ut), 'doctor: a clone of another space, and a target that is no repository');

  // Team mode off: pull does nothing and radar.json has no team.
  const confA = JSON.parse(las(path.join(A, 'rooflow.json')));
  skriv(path.join(A, 'rooflow.json'), JSON.stringify({ ...confA, team: { enabled: false } }));
  ok(team(A, 'pull').status === 0, 'pull with team mode off: exit 0, nothing done');
  spawnSync('node', [path.join(repo, 'scripts', 'radar.js'), '--quiet'], { encoding: 'utf8', env: env(A) });
  ok(JSON.parse(las(path.join(A, 'status', 'radar.json'))).team === null, 'radar.json: team is null with team mode off');
} catch (e) {
  console.log('FAIL exception: ' + (e.stack || e.message));
  fel++;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}

console.log(fel === 0 ? '\nAll team tests passed' : `\n${fel} test(s) failed`);
process.exit(fel === 0 ? 0 : 1);
