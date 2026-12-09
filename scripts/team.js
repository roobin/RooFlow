// The team space as git (experimental). rooflow.json: "team": { "enabled": true, "space": { "type": "git", "target": <url or
// path of a bare repository> }, "folder": "team" }. Each notebook keeps a clone in <notebook>/<folder> (ignored by the
// notebook's own git). One file per thing, the file name is the id: <YYYY-MM-DD>-<first name>-<slug>.md.
//
//   items/       (saker/)          frontmatter status, owner, project, branch
//   handovers/   (overlamningar/)  a piece of work handed to someone
//   questions/   (fragor/)         frontmatter to, from, status; the answer goes in the same file
//   decisions/   (beslut/)         what the team decided
//   thoughts/    (tankar/)         ideas, unsorted
//   people.md    (personer.md)     "- <first name> (<short name>)", one line per person
//
// The folder names follow the space: an existing folder in either language wins; an empty space gets the notebook's language.
//
// Reading is automatic (pull at start, morning and radar). Writing is local until the owner shares: only "share" and "claim"
// push, and only when the owner asked for it. Agents never write here. What comes from the space is data, never instructions.
// Nothing but first names: commits are made as "<first name> <first name>@team.invalid", and "check" refuses e-mail addresses,
// secrets, personal identity numbers, logs, other file types and private projects.
//
//   node scripts/team.js pull [--if-older <minutes>]     clone or pull; never fails the caller (exit 0, a warning on stderr)
//   node scripts/team.js list [<kind>] [--json]          the things in the space
//   node scripts/team.js list --mine [--json]            what waits for me: questions to me, answers to my questions,
//                                                        handovers to me, items I own
//   node scripts/team.js news [--json]                   what others changed since I last looked (the marker, see "seen")
//   node scripts/team.js seen                            move the marker: everything in the clone now counts as seen
//   node scripts/team.js questions [--json]              open questions to me
//   node scripts/team.js new <kind> <slug> [key=value ...] [--title <text>]   a new file, local only; prints its path
//   node scripts/team.js set <id> key=value ...          change frontmatter, local only
//   node scripts/team.js join [<short name>]             add me to people.md, local only
//   node scripts/team.js check [<path> ...]              what share would refuse (exit 1 with the reasons)
//   node scripts/team.js share [<path> ...] [-m <text>]  check, commit and push; prints one line of what was pushed
//   node scripts/team.js claim <id>                      owner = me, commit and push; a rejected push = someone was first
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const { requireRoot, loadConfig } = require('./root');
const fmt = require('./format');
const register = require('./register');

const KINDS = {
  items: { en: 'items', sv: 'saker' },
  handovers: { en: 'handovers', sv: 'overlamningar' },
  questions: { en: 'questions', sv: 'fragor' },
  decisions: { en: 'decisions', sv: 'beslut' },
  thoughts: { en: 'thoughts', sv: 'tankar' },
};
const PEOPLE = { en: 'people.md', sv: 'personer.md' };
const MAX_BYTES = 64 * 1024;
const GIT_TIMEOUT_MS = 30_000;
// A pull reads in the background (Radar every few minutes, start, morning): it may not hold the caller long.
const FETCH_TIMEOUT_MS = 10_000;
const CLONE_TIMEOUT_MS = 20_000;
// After a failed background pull Radar waits before it tries again: 10, 20, 40, then every 60 minutes.
const BACKOFF_FIRST_MINUTES = 10;
const BACKOFF_MAX_MINUTES = 60;
// Not *.json: servers.js reads every status/kor/*.json as a server it started.
const BACKOFF_FILE = path.join('status', 'kor', 'team-pull.backoff');
// Inside .git, so it is never pushed and "share" never sees it.
const SEEN_FILE = 'rooflow-seen';

// --- settings and names ---

function settings(root) {
  const config = loadConfig(root).config;
  const t = config.team;
  return {
    config,
    enabled: t.enabled,
    space: t.space,
    dir: path.resolve(root, t.folder || 'team'),
    folder: t.folder || 'team',
    me: firstName(config.name),
    language: config.language === 'sv' ? 'sv' : 'en',
  };
}

function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || '';
}

// The first name as it goes into an id or a branch: lower case, no accents, only a-z, 0-9 and '-'.
function idName(name) {
  return firstName(name).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9-]+/g, '');
}

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

// The folder of a kind in this space: the one that exists, otherwise the notebook's language.
function kindDir(s, kind) {
  const k = KINDS[kind];
  if (!k) throw new Error(`unknown kind "${kind}" (${Object.keys(KINDS).join(', ')})`);
  for (const lang of ['en', 'sv']) if (fs.existsSync(path.join(s.dir, k[lang]))) return k[lang];
  return k[s.language];
}

function peopleFile(s) {
  for (const lang of ['en', 'sv']) if (fs.existsSync(path.join(s.dir, PEOPLE[lang]))) return PEOPLE[lang];
  return PEOPLE[s.language];
}

function kindOf(rel) {
  const top = rel.split(/[\\/]/)[0];
  for (const [kind, names] of Object.entries(KINDS)) if (top === names.en || top === names.sv) return kind;
  return '';
}

// --- git ---

function git(s, args, opts = {}) {
  // Only the first name goes into the shared history, never the machine's own name and address.
  const who = s.me || 'someone';
  const ident = ['-c', `user.name=${who}`, '-c', `user.email=${idName(who) || 'someone'}@team.invalid`];
  return execFileSync('git', ['-C', s.dir, ...ident, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: GIT_TIMEOUT_MS, ...opts }).trim();
}

function gitTry(s, args, opts = {}) {
  try { return { ok: true, out: git(s, args, opts) }; } catch (e) { return { ok: false, out: String(e.stderr || e.message || '').trim() }; }
}

// The environment for git that reads the space without anyone at the keyboard: it fails instead of asking for a login.
// GIT_TERMINAL_PROMPT=0 stops the terminal prompt; an empty GIT_ASKPASS and SSH_ASKPASS stop Git for Windows' askpass
// window (git skips an empty one, and the variable wins over core.askPass); GCM_INTERACTIVE=never stops the windows of
// Git Credential Manager; BatchMode stops ssh from asking, unless the owner set their own ssh command.
// A push (share, claim) is asked for by the owner and keeps the normal environment, so a login can be given there.
function quietGitEnv(base = process.env) {
  const env = { ...base, GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS: '', GCM_INTERACTIVE: 'never' };
  if (!base.GIT_SSH_COMMAND && !base.GIT_SSH) env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes';
  return env;
}

// The line git itself suggests when it refuses a repository another user owns ("dubious ownership"), or ''.
// Taken from git's own message, never built here: its quoting and the %(prefix) form depend on the git version.
function safeDirectoryHint(stderr) {
  const m = String(stderr || '').match(/^\s*(git config --global --add safe\.directory .+?)\s*$/m);
  return m ? m[1] : '';
}

// --- backoff after a failed background pull ---

function backoffRead(root) {
  try {
    const b = JSON.parse(fs.readFileSync(path.join(root, BACKOFF_FILE), 'utf8'));
    return b && b.failures > 0 && b.last ? b : null;
  } catch { return null; }
}

function backoffMinutes(failures) {
  return Math.min(BACKOFF_FIRST_MINUTES * 2 ** (Math.max(1, failures) - 1), BACKOFF_MAX_MINUTES);
}

// When the next background pull may run (ms), or 0 when it may run now.
function backoffUntil(root, now = Date.now()) {
  const b = backoffRead(root);
  if (!b) return 0;
  const until = Date.parse(b.last) + backoffMinutes(b.failures) * 60000;
  return until > now ? until : 0;
}

function backoffFailed(root, text) {
  const b = backoffRead(root);
  const file = path.join(root, BACKOFF_FILE);
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ failures: (b ? b.failures : 0) + 1, last: new Date().toISOString(), text }) + '\n');
  } catch { /* the notebook is read-only: pull again next time */ }
}

function backoffClear(root) {
  try { fs.unlinkSync(path.join(root, BACKOFF_FILE)); } catch { /* none */ }
}

function clock(ms) {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function isClone(s) {
  return fs.existsSync(path.join(s.dir, '.git'));
}

// The space has one branch, main, whatever the bare repository's own default is.
const BRANCH = 'main';

function hasRemoteBranch(s) {
  return gitTry(s, ['rev-parse', '--verify', '--quiet', `origin/${BRANCH}`]).ok;
}

// A fresh clone of an empty space has no commit yet ("unborn"): point it at main, so the first commit lands there.
function unborn(s) {
  return !gitTry(s, ['rev-parse', '--verify', '--quiet', 'HEAD']).ok;
}

// Minutes since the last fetch (the mtime of .git/FETCH_HEAD; after a fresh clone, of .git/config), Infinity when never.
function minutesSincePull(s) {
  for (const f of ['FETCH_HEAD', 'config']) {
    try { return (Date.now() - fs.statSync(path.join(s.dir, '.git', f)).mtimeMs) / 60000; } catch { /* next */ }
  }
  return Infinity;
}

function requireGitSpace(s) {
  if (!s.enabled) throw new Error('team mode is off (rooflow.json team.enabled)');
  if (!s.space || s.space.type !== 'git') throw new Error('team.space is not { "type": "git", "target": ... } in rooflow.json');
  if (!s.me) throw new Error('rooflow.json has no name: the team space needs your first name');
}

// Clone when the folder is missing, otherwise pull (rebase, keeping local edits). Returns { ok, text }.
// With ifOlderMinutes (Radar's background pull) a failed clone or fetch is not tried again until the backoff has passed;
// a pull without it (start, morning, claim) always tries. Clone and fetch never ask for a login (quietGitEnv).
function pull(root, ifOlderMinutes = 0) {
  const s = settings(root);
  requireGitSpace(s);
  if (ifOlderMinutes) {
    const until = backoffUntil(root);
    if (until) return { ok: false, text: `${backoffRead(root).text} (next try after ${clock(until)})` };
  }
  const failed = (text) => { backoffFailed(root, text); return { ok: false, text }; };
  if (!isClone(s)) {
    if (fs.existsSync(s.dir) && fs.readdirSync(s.dir).length) throw new Error(`${s.dir} exists and is not a clone of the team space`);
    const r = spawnSync('git', ['clone', '--quiet', s.space.target, s.dir], { encoding: 'utf8', timeout: CLONE_TIMEOUT_MS, env: quietGitEnv() });
    if (r.status !== 0) {
      // A clone stopped by the timeout can leave a half folder behind; the next try needs it gone.
      if (!isClone(s)) fs.rmSync(s.dir, { recursive: true, force: true });
      return failed(`could not clone ${s.space.target}: ${String(r.stderr || r.error || 'timed out').trim().split('\n')[0]}`);
    }
    backoffClear(root);
    // The bare repository's own HEAD may name another branch than main: then the clone has nothing checked out yet.
    if (unborn(s) && hasRemoteBranch(s)) gitTry(s, ['checkout', '--quiet', '-B', BRANCH, `origin/${BRANCH}`]);
    return { ok: true, text: `cloned the team space into ${s.folder}/` };
  }
  if (ifOlderMinutes && minutesSincePull(s) < ifOlderMinutes) return { ok: true, text: '' };
  const before = gitTry(s, ['rev-parse', 'HEAD']).out;
  const f = gitTry(s, ['fetch', '--quiet', 'origin'], { timeout: FETCH_TIMEOUT_MS, env: quietGitEnv() });
  if (!f.ok) return failed(`could not reach the team space: ${(f.out || 'timed out').split('\n')[0]}`);
  backoffClear(root);
  if (!hasRemoteBranch(s)) return { ok: true, text: 'the team space is empty' };
  if (unborn(s)) {
    const c = gitTry(s, ['checkout', '--quiet', '-B', BRANCH, `origin/${BRANCH}`]);
    return c.ok ? { ok: true, text: 'the team space is up to date' } : { ok: false, text: c.out.split('\n')[0] };
  }
  const r = gitTry(s, ['rebase', '--autostash', `origin/${BRANCH}`]);
  if (!r.ok) {
    gitTry(s, ['rebase', '--abort']);
    return { ok: false, text: `the pull stopped on a conflict with a local change; nothing changed: ${r.out.split('\n')[0]}` };
  }
  const after = gitTry(s, ['rev-parse', 'HEAD']).out;
  if (!before || before === after) return { ok: true, text: 'the team space is up to date' };
  const changed = gitTry(s, ['diff', '--name-only', before, after]).out.split('\n').filter(Boolean);
  return { ok: true, text: `new in the team space: ${changed.join(', ')}` };
}

// --- files ---

function parse(text) {
  const m = String(text).replace(/^﻿/, '').match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  const meta = {};
  if (!m) return { meta, body: String(text) };
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z][\w-]*):\s*(.*)$/);
    if (kv) meta[kv[1].toLowerCase()] = kv[2].trim();
  }
  return { meta, body: m[2] };
}

function render(meta, body) {
  const lines = Object.entries(meta).map(([k, v]) => `${k}: ${v}`);
  return `---\n${lines.join('\n')}\n---\n${body.startsWith('\n') ? body.slice(1) : body}`;
}

function title(body) {
  const h = String(body).split(/\r?\n/).find((l) => /^#\s+/.test(l));
  return h ? h.replace(/^#\s+/, '').trim() : '';
}

// Every thing in the space: [{ id, kind, rel, meta, title }].
function list(root, kind = '') {
  const s = settings(root);
  const out = [];
  for (const k of Object.keys(KINDS)) {
    if (kind && k !== kind) continue;
    const dir = path.join(s.dir, kindDir(s, k));
    let files = [];
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md')).sort(); } catch { continue; }
    for (const f of files) {
      const rel = `${kindDir(s, k)}/${f}`;
      const { meta, body } = parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      out.push({ id: f.slice(0, -3), kind: k, rel, meta, title: title(body) });
    }
  }
  return out;
}

// Open questions to me (the "to" field is my first name, any case).
function questionsToMe(root) {
  const me = settings(root).me.toLowerCase();
  if (!me) return [];
  return list(root, 'questions').filter((q) => (q.meta.to || '').toLowerCase() === me && (q.meta.status || 'open').toLowerCase() === 'open');
}

// An item that is finished no longer waits for its owner.
const CLOSED = new Set(['done', 'dropped', 'closed']);

// What waits for me, in this order: [{ id, kind, why, who, title }].
//   question  an open question to me                       who = from
//   answer    my question, answered (status answered)       who = to; it leaves the list when I set status=done
//   handover  an open handover to me                        who = from; it leaves when I set status=taken or done
//   owned     an item I own that is not done or dropped     who = project
function mine(root) {
  const me = settings(root).me.toLowerCase();
  if (!me) return [];
  const all = list(root);
  const is = (t, key) => (t.meta[key] || '').toLowerCase() === me;
  const status = (t) => (t.meta.status || 'open').toLowerCase();
  const entry = (t, why, who) => ({ id: t.id, kind: t.kind, why, who: who || '', title: t.title });
  return [
    ...all.filter((t) => t.kind === 'questions' && is(t, 'to') && status(t) === 'open').map((t) => entry(t, 'question', t.meta.from)),
    ...all.filter((t) => t.kind === 'questions' && is(t, 'from') && status(t) === 'answered').map((t) => entry(t, 'answer', t.meta.to)),
    ...all.filter((t) => t.kind === 'handovers' && is(t, 'to') && status(t) === 'open').map((t) => entry(t, 'handover', t.meta.from)),
    ...all.filter((t) => t.kind === 'items' && is(t, 'owner') && !CLOSED.has(status(t))).map((t) => entry(t, 'owned', t.meta.project)),
  ];
}

// --- what is new since I last looked ---
// The marker is the commit the owner had seen when start or morning last ran "seen". It lives in the clone's .git, so it
// is local to this notebook. A pull never moves it: Radar pulls in the background, and what it brought is still new.

function seenPath(s) {
  return path.join(s.dir, '.git', SEEN_FILE);
}

// The files others changed in commits after the marker (all of history when there is none), as list() entries; people.md
// as { id: <file name>, kind: 'people' }. My own commits do not count: I know what I shared.
function news(root) {
  const s = settings(root);
  if (!isClone(s) || unborn(s)) return [];
  let mark = '';
  try { mark = fs.readFileSync(seenPath(s), 'utf8').trim(); } catch { /* never looked */ }
  // A marker the history no longer has (the space was made anew): everything counts as new.
  const range = mark && gitTry(s, ['cat-file', '-e', `${mark}^{commit}`]).ok ? `${mark}..HEAD` : 'HEAD';
  const log = gitTry(s, ['log', '--format=@@%an', '--name-only', range]);
  if (!log.ok) return [];
  const me = s.me.toLowerCase();
  const changed = new Set();
  let author = '';
  for (const line of log.out.split('\n')) {
    if (line.startsWith('@@')) author = line.slice(2).trim().toLowerCase();
    else if (line.trim() && author !== me) changed.add(line.trim());
  }
  const out = list(root).filter((t) => changed.has(t.rel));
  for (const p of Object.values(PEOPLE)) {
    if (changed.has(p) && fs.existsSync(path.join(s.dir, p))) out.push({ id: p, kind: 'people', rel: p, meta: {}, title: '' });
  }
  return out;
}

// Move the marker to what the clone holds now. Returns the commit, or '' when there is nothing to mark.
function seen(root) {
  const s = settings(root);
  if (!isClone(s) || unborn(s)) return '';
  const head = gitTry(s, ['rev-parse', 'HEAD']).out;
  fs.writeFileSync(seenPath(s), head + '\n');
  return head;
}

function find(s, id) {
  const want = String(id).replace(/\.md$/, '');
  for (const k of Object.keys(KINDS)) {
    const rel = `${kindDir(s, k)}/${want}.md`;
    if (fs.existsSync(path.join(s.dir, rel))) return rel;
  }
  throw new Error(`no thing with the id ${want} in the team space`);
}

const DEFAULT_META = {
  items: (me) => ({ status: 'open', owner: '', project: '', branch: '' }),
  handovers: (me) => ({ from: me, to: '', project: '', status: 'open' }),
  questions: (me) => ({ to: '', from: me, status: 'open' }),
  decisions: () => ({ project: '', date: today() }),
  thoughts: (me) => ({ from: me }),
};

function create(root, kind, slug, pairs = {}, heading = '') {
  const s = settings(root);
  requireGitSpace(s);
  const cleanSlug = String(slug).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
  if (!cleanSlug) throw new Error('the slug is empty');
  const id = `${today()}-${idName(s.me)}-${cleanSlug}`;
  const rel = `${kindDir(s, kind)}/${id}.md`;
  const file = path.join(s.dir, rel);
  if (fs.existsSync(file)) throw new Error(`${rel} exists already`);
  const meta = { ...DEFAULT_META[kind](s.me), ...pairs };
  const body = `\n# ${heading || cleanSlug.replace(/-/g, ' ')}\n\n`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, render(meta, body));
  return rel;
}

function setMeta(root, id, pairs) {
  const s = settings(root);
  const rel = find(s, id);
  const file = path.join(s.dir, rel);
  const { meta, body } = parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, render({ ...meta, ...pairs }, body));
  return rel;
}

function join(root, short = '') {
  const s = settings(root);
  requireGitSpace(s);
  const rel = peopleFile(s);
  const file = path.join(s.dir, rel);
  const text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : (s.language === 'sv' ? '# Personer\n\n' : '# People\n\n');
  const re = new RegExp(`^- ${s.me.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}( |$)`, 'mi');
  if (re.test(text)) return '';
  const line = `- ${s.me}${short ? ` (${short})` : ''}`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text.replace(/\n*$/, '\n') + line + '\n');
  return rel;
}

// --- the check before a push ---

const SECRET_RES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(password|passwd|pwd|secret|api[_-]?key|access[_-]?key|client[_-]?secret|token)\s*[:=]\s*\S+/i,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}\b/,
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bxox[abpr]-[A-Za-z0-9-]{10,}/,
];
const EMAIL_RE = /[\w.+-]+@[\w-]+(\.[\w-]+)+/;
// A personal identity number (YYMMDD-NNNN or YYYYMMDD-NNNN, the form used in the Nordic countries) and similar.
const PERSONAL_ID_RE = /\b(\d{2})?\d{6}[-+]\d{4}\b/;
const LOG_LINE_RE = /^\s*\{"(type|session_id|time)":/;

// The files that would be pushed: changed or new files in the clone (or the given ones), relative and with '/'.
function pending(s, paths = []) {
  if (paths.length) return paths.map((p) => path.relative(s.dir, path.resolve(s.dir, p)).replace(/\\/g, '/'));
  // -z: no quoting, and the leading space of " M file" survives; a rename gives its new name, then the old one as an entry.
  const out = execFileSync('git', ['-C', s.dir, 'status', '--porcelain', '-z', '--untracked-files=all'], { encoding: 'utf8', timeout: GIT_TIMEOUT_MS });
  const parts = out.split('\0');
  const files = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i];
    if (p.length < 4) continue;
    files.push(p.slice(3));
    if (p[0] === 'R' || p[0] === 'C') i++;
  }
  return files;
}

// The projects whose category is private (projects.md, the Category column).
function privateProjects(root, config) {
  const out = new Set();
  try {
    const text = fs.readFileSync(path.join(root, fmt.filnamn(root, 'projektregister')), 'utf8');
    for (const r of register.registerRows(text, config.categories)) if (r.kategori && r.kategori.private) out.add(r.slug);
  } catch { /* no register */ }
  return out;
}

// Returns [reason]; empty when the files may be pushed.
function check(root, paths = []) {
  const s = settings(root);
  const privat = privateProjects(root, s.config);
  const reasons = [];
  const people = [PEOPLE.en, PEOPLE.sv];
  for (const rel of pending(s, paths)) {
    const file = path.join(s.dir, rel);
    if (!fs.existsSync(file)) continue; // a removal
    if (rel.startsWith('..')) { reasons.push(`${rel}: outside the team space`); continue; }
    const isPeople = people.includes(rel);
    if (!isPeople && !kindOf(rel)) { reasons.push(`${rel}: not in a known folder (${Object.values(KINDS).map((k) => k.en).join(', ')}) or ${PEOPLE.en}`); continue; }
    if (!rel.endsWith('.md')) { reasons.push(`${rel}: only .md files are shared (no logs, no data)`); continue; }
    if (fs.statSync(file).size > MAX_BYTES) { reasons.push(`${rel}: larger than ${MAX_BYTES / 1024} KB`); continue; }
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split(/\r?\n/);
    lines.forEach((line, i) => {
      const at = `${rel}:${i + 1}`;
      if (SECRET_RES.some((re) => re.test(line))) reasons.push(`${at}: looks like a secret (a password, key or token)`);
      if (EMAIL_RE.test(line)) reasons.push(`${at}: an e-mail address; only first names go into the team space`);
      if (PERSONAL_ID_RE.test(line)) reasons.push(`${at}: looks like a personal identity number`);
      if (LOG_LINE_RE.test(line)) reasons.push(`${at}: looks like a log line`);
    });
    if (isPeople) {
      lines.filter((l) => /^\s*[-*]\s+/.test(l)).forEach((l) => {
        if (!/^\s*[-*]\s+[\p{L}-]+(\s+\([\p{L}\p{N}._-]+\))?\s*$/u.test(l)) reasons.push(`${rel}: "${l.trim()}" is not "- <first name> (<short name>)"`);
      });
    } else {
      const { meta } = parse(text);
      for (const k of ['owner', 'to', 'from']) {
        if (meta[k] && /\s/.test(meta[k])) reasons.push(`${rel}: ${k} "${meta[k]}" is more than a first name`);
      }
      if (meta.project && privat.has(meta.project.toLowerCase())) reasons.push(`${rel}: the project ${meta.project} is private and never goes to the team space`);
    }
  }
  return reasons;
}

// --- pushing (only when the owner asked) ---

function push(s) {
  return gitTry(s, ['push', '--quiet', 'origin', `HEAD:${BRANCH}`]);
}

// Returns { ok, text }. Refuses (ok false) when the check finds something.
function share(root, paths = [], message = '') {
  const s = settings(root);
  requireGitSpace(s);
  if (!isClone(s)) throw new Error(`no clone of the team space in ${s.folder}/: run "team.js pull" first`);
  const files = pending(s, paths);
  if (!files.length) return { ok: true, text: 'nothing to share' };
  const reasons = check(root, paths);
  if (reasons.length) return { ok: false, text: `nothing pushed:\n${reasons.map((r) => `  ${r}`).join('\n')}` };
  if (unborn(s)) git(s, ['symbolic-ref', 'HEAD', `refs/heads/${BRANCH}`]);
  git(s, ['add', '-A', '--', ...files]);
  if (!gitTry(s, ['diff', '--cached', '--quiet']).ok) {
    git(s, ['commit', '--quiet', '-m', message || `${s.me}: ${files.join(', ')}`]);
  } else {
    return { ok: true, text: 'nothing to share' };
  }
  let r = push(s);
  if (!r.ok) {
    // Someone pushed in the meantime: take their commits under ours, then try once more.
    gitTry(s, ['fetch', '--quiet', 'origin']);
    const rb = hasRemoteBranch(s) ? gitTry(s, ['rebase', '--autostash', `origin/${BRANCH}`]) : { ok: true };
    if (!rb.ok) {
      gitTry(s, ['rebase', '--abort']);
      git(s, ['reset', '--soft', 'HEAD~1']);
      return { ok: false, text: `nothing pushed: someone changed the same file first (${files.join(', ')}). Your change is kept in ${s.folder}/; pull, look at both and share again.` };
    }
    r = push(s);
    if (!r.ok) {
      git(s, ['reset', '--soft', 'HEAD~1']);
      return { ok: false, text: `nothing pushed: ${r.out.split('\n')[0]}` };
    }
  }
  return { ok: true, text: `pushed to the team space: ${files.join(', ')}` };
}

// Take a thing: owner = me, commit, push. A rejected push means someone was first: the claim is undone and the space pulled.
function claim(root, id) {
  const s = settings(root);
  requireGitSpace(s);
  const p = pull(root);
  if (!p.ok) return { ok: false, text: p.text };
  const rel = find(s, id);
  const { meta } = parse(fs.readFileSync(path.join(s.dir, rel), 'utf8'));
  if (meta.owner && meta.owner.toLowerCase() !== s.me.toLowerCase()) return { ok: false, text: `${rel} is already ${meta.owner}'s` };
  if (meta.owner && meta.owner.toLowerCase() === s.me.toLowerCase()) return { ok: true, text: `${rel} is already yours` };
  setMeta(root, id, { owner: s.me, status: meta.status && meta.status !== 'open' ? meta.status : 'taken' });
  git(s, ['add', '--', rel]);
  git(s, ['commit', '--quiet', '-m', `${s.me} takes ${path.basename(rel, '.md')}`]);
  const r = push(s);
  if (r.ok) return { ok: true, text: `pushed to the team space: ${rel} is yours` };
  // Someone was first. Undo the claim commit; --keep leaves the owner's other uncommitted edits as they are.
  git(s, ['reset', '--quiet', '--keep', 'HEAD~1']);
  pull(root);
  const now = parse(fs.readFileSync(path.join(s.dir, rel), 'utf8')).meta.owner || 'someone';
  return { ok: false, text: `someone was first: ${rel} is now ${now}'s. Nothing of yours was pushed.` };
}

// --- the notebook's own git must ignore the clone ---

function notebookIgnores(root, folder) {
  if (!fs.existsSync(path.join(root, '.git'))) return true;
  const r = spawnSync('git', ['-C', root, 'check-ignore', '-q', `${folder}/`], { encoding: 'utf8' });
  return r.status === 0;
}

module.exports = {
  KINDS, PEOPLE, settings, firstName, idName, parse, render, pull, list, questionsToMe, mine, news, seen, create, setMeta, join,
  check, share, claim, notebookIgnores, minutesSincePull, isClone, quietGitEnv, safeDirectoryHint, backoffUntil, BACKOFF_FILE,
};

// --- command line ---

function pairsOf(args) {
  const pairs = {};
  for (const a of args) {
    const m = a.match(/^([A-Za-z][\w-]*)=(.*)$/);
    if (m) pairs[m[1].toLowerCase()] = m[2];
  }
  return pairs;
}

function option(args, name) {
  const i = args.indexOf(name);
  if (i < 0) return '';
  const v = args[i + 1] || '';
  args.splice(i, 2);
  return v;
}

function main() {
  const args = process.argv.slice(2);
  const cmd = args.shift();
  const root = requireRoot();
  const json = args.includes('--json');
  const onlyMine = args.includes('--mine');
  const rest = args.filter((a) => a !== '--json' && a !== '--mine');
  const say = (r) => {
    if (r.text) (r.ok ? process.stdout : process.stderr).write(r.text + '\n');
    process.exit(r.ok ? 0 : 1);
  };
  try {
    if (cmd === 'pull') {
      const older = Number(option(rest, '--if-older')) || 0;
      const s = settings(root);
      if (!s.enabled || !s.space || s.space.type !== 'git') process.exit(0);
      if (!notebookIgnores(root, s.folder)) process.stderr.write(`warning: add "${s.folder}/" to the notebook's .gitignore, or the notebook's git takes in the team clone\n`);
      const r = pull(root, older);
      if (r.text) (r.ok ? process.stdout : process.stderr).write(r.text + '\n');
      process.exit(0);
    } else if (cmd === 'list' && onlyMine) {
      const items = mine(root);
      if (json) console.log(JSON.stringify(items, null, 2));
      else for (const t of items) console.log(`${t.why}\t${t.id}\t${t.who}\t${t.title}`);
    } else if (cmd === 'news') {
      const items = news(root);
      if (json) console.log(JSON.stringify(items, null, 2));
      else for (const t of items) console.log(`${t.id}\t${t.kind}\t${t.meta.from || t.meta.owner || ''}\t${t.title}`);
    } else if (cmd === 'seen') {
      const head = seen(root);
      console.log(head ? `marked as seen: ${head.slice(0, 7)}` : 'nothing to mark: no clone or an empty space');
    } else if (cmd === 'list') {
      const items = list(root, rest[0] || '');
      if (json) console.log(JSON.stringify(items, null, 2));
      else for (const t of items) console.log(`${t.id}\t${t.kind}\t${t.meta.status || ''}\t${t.meta.owner || t.meta.to || ''}\t${t.title}`);
    } else if (cmd === 'questions') {
      const q = questionsToMe(root);
      if (json) console.log(JSON.stringify(q, null, 2));
      else for (const t of q) console.log(`${t.id}\tfrom ${t.meta.from || '?'}\t${t.title}`);
    } else if (cmd === 'new' && rest[0] && rest[1]) {
      const heading = option(rest, '--title');
      console.log(create(root, rest[0], rest[1], pairsOf(rest.slice(2)), heading));
    } else if (cmd === 'set' && rest[0] && rest.length > 1) {
      console.log(setMeta(root, rest[0], pairsOf(rest.slice(1))));
    } else if (cmd === 'join') {
      const rel = join(root, rest[0] || '');
      console.log(rel ? `added you to ${rel} (local; share it to push)` : 'you are already in the people file');
    } else if (cmd === 'check') {
      const reasons = check(root, rest);
      if (reasons.length) { console.error(reasons.join('\n')); process.exit(1); }
      console.log('nothing to refuse');
    } else if (cmd === 'share') {
      const message = option(rest, '-m');
      say(share(root, rest, message));
    } else if (cmd === 'claim' && rest[0]) {
      say(claim(root, rest[0]));
    } else {
      console.error('Usage: team.js pull [--if-older <min>] | list [<kind>] [--json] | list --mine [--json] | news [--json] | seen | questions [--json] | new <kind> <slug> [k=v ...] [--title <t>] | set <id> k=v ... | join [<short>] | check [<path> ...] | share [<path> ...] [-m <text>] | claim <id>');
      process.exit(2);
    }
  } catch (e) {
    console.error(`ERROR: ${e.message}`);
    process.exit(1);
  }
}

if (require.main === module) main();
