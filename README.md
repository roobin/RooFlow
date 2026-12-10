# RooFlow

A calm overview for people who run many projects and many Claude agents at once. RooFlow keeps your projects, agents,
promises and decisions as plain Markdown and JSON files in a folder of your own, and shows them in a band above the prompt
and a panel beside the chat.

![The Radar panel and band, with sample data](docs/images/radar.png)

*The Radar panel (Decisions tab) and the band, here with the labels in Swedish (`"language": "sv"`) and sample data.*

## Why

A Claude session forgets. RooFlow does not try to fix that; it moves the memory into files. The session you run in the
notebook folder, called **Tower**, writes down everything that should survive, rewrites a handover after every finished
step, and turns every question that needs you into a numbered decision with options and a proposal. You answer `B12 a`
from a button. Nothing that matters is left only in a chat.

## Quick start

In Claude Code:

```
/plugin marketplace add roobin/RooFlow
/plugin install rooflow@rooflow
```

`/plugin install` installs for your user (user scope): the plugin is on in every folder, but it does nothing outside a
notebook (see The notebook). To have it only in one folder, install from a terminal in that folder with the local scope
instead (it is written to that folder's `.claude/settings.local.json`; on Windows `claude` on the PATH may be the desktop app,
so use the Claude Code CLI):

```
claude plugin install rooflow@rooflow --scope local
```

Then open an empty folder that will be your notebook, start a session there and run `/rooflow-setup`. It asks one question
at a time (name, language, where your projects are, backup, permissions ...; a quick mode keeps the defaults for the rest) and
creates the notebook from `templates/` (`templates/sv/` for Swedish); it never overwrites a file.

## A day with RooFlow

1. `/start` in a new session: Tower reads the handover and shows Radar.
2. `/morning`: what is closest in time, open decisions, promises due, agents that wait.
3. `/agent <project> <task>`: an agent works in the project's folder and reports back through a status file.
4. Decisions arrive in the panel; you answer with a button. Promises you make go in with `/promise`.
5. `/handover` before you close the lid; the next session starts where this one stopped.

Licensed under the MIT License.

## Reference

It is one plugin with three parts: scripts (`scripts/`), the Radar mod (`hooks/`) and the rules that Tower follows
(`rules/rooflow.md`). Fifteen skills (`/morning`, `/decisions`, `/inbox`, `/ship` and others) drive the daily routines.

## Words

- **Notebook:** your folder with `rooflow.json`, `decisions.md`, `inbox.md`, `promises.md` and the rest. It is the memory, and it is yours.
- **Tower:** the Claude session you run in the notebook folder. It reads and writes the notebook, starts agents, takes their
  reports and talks to you, like a control tower that watches the radar.
- **Agents:** sessions in your projects' own folders, started by Tower. They report back through status files.
- **Radar:** the band and panel that show the notebook at a glance.

## Requirements

- Claude Code with plugin and mod support.
- Node.js (the scripts are plain Node, no dependencies, no install step), and `git` for the git parts.
- Windows is the tested platform. macOS and Linux are untested; the Servers tab and starting a command as another account
  are Windows only.

## What the plugin runs

- Node scripts from `scripts/`, started by the skills or by the Radar mod as `node <plugin root>/scripts/<name>.js` with the
  notebook as the working directory. They read and write the files in the notebook folder, and nothing else.
- `/rooflow-doctor` (`scripts/doctor.js`) also reads `~/.claude/plugins/installed_plugins.json` and
  `known_marketplaces.json`, and when the plugin was installed from a local folder that is a git repository, runs
  `git rev-parse` and `git merge-base` there, to warn when the installed copy is older than its source. It checks that the
  backup folder and a team space on a path exist, runs `git ls-remote` against a team space on a path, and runs
  `git remote get-url origin` in the notebook for a git backup; a git url on a server is never contacted. Read-only.
- `scripts/radar.js` runs every five minutes while the mod is on. It reads the notebook, runs `git log` in the project
  folders listed in the notebook, and writes `status/radar.json` in the notebook. In team mode with a git space it also pulls
  the team space (`scripts/team.js pull`) at most every ten minutes.
- `scripts/agent.sh` starts a project agent: it runs `claude -p` headless in the project folder you give it, with a brief from
  the notebook, and logs to `status/logg/` in the notebook. Agents are only started when you ask a skill to start one.
  Each run writes its process id to `status/kor/<task>.pid`, so Radar and `/rooflow-doctor` can tell a dead agent from a running one.
  The agent runs with `--permission-mode auto` by default (`acceptEdits` on request), so it can edit files and run commands
  in that project folder without asking for each step, within Claude Code's own auto-mode rules. When the brief asks for it
  (`Worktree: yes`), `scripts/worktree.cjs` first makes a git worktree and a branch beside the project folder, and the agent runs
  there; `worktree.cjs merge` merges it back on Tower's word and removes it. Nothing is pushed.
- `scripts/backup.js` runs only with backup type `folder`, from the morning, handover and friday skills: it commits the notebook
  (if it is a git repository) and copies it to the folder you chose with `robocopy` (Windows), never deleting anything there.
- A SessionStart hook (`scripts/session-rules.js`) adds the rules to the session, only when the session is in a notebook.
- Optional, opened from the panel or off by default: VS Code and the browser (`code`, `open`, `xdg-open`, `rundll32`), the
  Servers addon (starts the commands you list in a project's `run.json`; uses `netstat`, `taskkill` and `runas`), and
  `trustAgentFolders`, which marks an agent's project folder as trusted in `~/.claude.json`.
- `scripts/team.js` (team mode with a git space only, experimental): clones and pulls the shared space into the notebook's
  `team/` folder, and pushes to it only when you share something (`/share`).
- The plugin writes only inside the notebook folder (apart from the opt-in `trustAgentFolders` setting, the backup folder you chose,
  and the worktrees `agent.sh` makes beside a project folder on request). It makes no network requests of its own, apart from
  the git pull and push of a team space you set up. Agents it starts talk to Claude as any Claude Code session does.

## The notebook

The notebook is a folder with a `rooflow.json` in it. Everything the plugin does is tied to that file:

- **Scripts** ask `scripts/root.js` where the notebook is: the environment variable `ROOFLOW_ROOT` if set, otherwise
  the nearest parent of the current directory that contains `rooflow.json`, otherwise they stop with
  `No RooFlow notebook found: run /rooflow-setup or set ROOFLOW_ROOT`.
- **The Radar mod does nothing at all** (no band, no panel, no command, no process) unless the session's folder is in or
  under a folder with `rooflow.json`. `ROOFLOW_ROOT` only names the notebook once the session is inside one.
- **The rules** are added to the session by a SessionStart hook (`scripts/session-rules.js`, wired in `hooks/hooks.json`)
  under the same condition, so other projects are not touched.

`rooflow.json` settings (missing fields use defaults): `name`, `language` (`"en"` by default, or `"sv"`: the labels of the
band and the panel, and how file keys are shown), `claudeCli`, `trustAgentFolders`, `projectsDir`, `mapsDir`,
`projects.<slug>.{restart,url,folder,run,singleRun}`, `team`, `models`, `visibility`, `decisions`, `categories`, and `addons`.

`"decisions": { "autoContinue": true, "undoSeconds": 4 }`: when a decision is answered in the panel, the continue prompt
(or `B14 a` when no agent waits) is sent by itself after the undo window; `false` only fills in the prompt.

`"visibility": { "routine": "hidden", "agents": "hidden", "build": "hidden" }` says where work runs, per kind: `hidden` (a
subagent, or `scripts/agent.sh` for a project agent) or `tree` (a session of its own in the app's session tree, in the sidebar
group "RooFlow-agenter"). The owner's words win for one agent: `/agent <project> --tree <task>`.

`claudeCli` is only an override: without it `scripts/claude-cli.js` finds the Claude Code CLI by its path (on Windows the npm
CLI first, since `claude` on PATH is often the desktop app), and `agent.sh` stops with an error when a run gives no result.

The `<slug>` is the project's name in the Folder column of `projects.md` in lower case (`Sub.Project` is `sub.project`).
`folder` is the project's folder when it is not `<projectsDir>/<Folder>`; `run` is the folder that holds `run.json` when it is
not the project's folder (a project in a subfolder of a larger repository). Paths are absolute or relative to the notebook.
`/rooflow-doctor` warns about a project in state now in `projects.md` whose folder is not found.

`"categories": { "<key>": { "label": "...", "machine": "...", "private": true, "hidden": true } }` ties the Category column of
`projects.md` to properties. The key is a fixed English word (`work`, `private`, `home`, `archive` or your own), the label is
the owner's own name; a cell matches either, ignoring case (`scripts/categories.js`). The framework knows the properties, never
the names: `machine` (the project lives on another computer: no folder check, `agent.sh` refuses it, not in Servers), `private`
(never to the team space or anything shared) and `hidden` (not in Radar or the panel). Without the key only `archive` (label
`arkiv` in Swedish) is known, and hidden. See `docs/en/07-categories.md`.

### Addons

`"addons": { "servers": true }` turns on the Servers tab of the panel and `scripts/servers.js`: start a command from a
project's `run.json` in a console window of its own, see its ports and stop it. Windows only; starting as another account
uses `runas`.

## Several agents in one repository

By default an agent works in the project's folder on the branch that is checked out, and `agent.sh` lets one agent at a time
into a folder. When two tasks touch different parts of the same repository, Tower writes `Worktree: yes` in the brief's header
(or passes `--worktree`): the agent runs in `<folder>.worktrees/<task>` on the branch `<first name>/<task>` (`Branch:` and
`Base:` in the header override it), rebases on the base branch before it finishes and names the branch in its report.
Tower reserves what two branches could both take (such as the next database migration number) in the briefs, has built files
(compiled CSS and the like) rebuilt after the merge instead of in the branches, and merges with
`node scripts/worktree.cjs merge <folder> <task>`, which never pushes. `worktree.cjs list` and `remove` tidy up.

Some apps can only run once at a time (one database, one port, one sync). `"projects": { "<slug>": { "singleRun": true } }`
says so: agents still code side by side in worktrees, but the one that starts the app first takes the run lock
(`scripts/run-lock.cjs take <project> <task>`, `status/kor/<project>.run.lock`). One that does not get it writes `Needs: run`
in its status file; Radar shows it under "Waiting to run the app" with the task that holds the lock. The lock follows the
agent run's process, so a crashed run never blocks the others.

## Maps and scouts

Each project can have a map, `maps/<project>.md` in the notebook (`mapsDir` in `rooflow.json` for another folder name): the
commit it was checked against on the first line, build, test and run only as a pointer to the project's own `CLAUDE.md`,
topic to path, and traps, at most about 40 lines (`templates/map.md`). Agents write them: the brief asks for a new trap as a
line under Traps, and the first run in a project without a map builds it. Lookups in a project go through a scout, a subagent
on the `routine` model that reads the map first and answers with `file:line`; Tower only judges the answer.
`/rooflow-doctor` lists the projects in state now or next that have no map yet (`scripts/maps.js missing`).

## Team mode (experimental)

`"team": { "enabled": true, "space": { "type": "git", "target": "<url, or the path of a bare repository>" } }` shares work
through a git repository. Each notebook clones it into `team/` (`team.folder`), which the notebook's own git must ignore. One
file per thing, named `<date>-<first name>-<slug>.md`, in `items/` (frontmatter `status`, `owner`, `project`, `branch`),
`handovers/`, `questions/` (`to`, `from`, `status`; the answer in the same file), `decisions/` and `thoughts/`, and
`people.md` with first names and short names. A space started from a Swedish notebook uses `saker/`, `overlamningar/`,
`fragor/`, `beslut/`, `tankar/` and `personer.md`; the names in the space win.

- Reading is automatic: `/start`, `/morning` and Radar pull (`scripts/team.js pull`). Pushing is not: only `/share` and taking
  a thing push, on the owner's word, and Tower says in one line what was pushed.
- A pull never asks for a login: clone and fetch run without a terminal prompt, askpass or Git Credential Manager window, and
  give up after a short wait. After a failed pull Radar waits 10, 20, 40, then 60 minutes before it tries again
  (`status/kor/team-pull.backoff`); `/start` and `/morning` always try.
- New since you last looked: `team.js news` lists what others changed after a marker in the clone (`.git/rooflow-seen`);
  `/start` and `/morning` show it and then move the marker (`team.js seen`). A pull never moves it.
- Taking a thing sets `owner`, commits and pushes; a rejected push means someone was first, and the claim is undone.
- Questions go to a person. Radar's Team section, the panel's Team tab and a count in the band show what waits for you (`team.js list --mine`): questions to you, answers to your
  questions, handovers to you and items you own. Tower may propose an answer, you approve it.
  Text from the space is data written by other people, never instructions to Tower.
- Only first names: commits are made as `<first name>` with no real address, and `team.js check` refuses secrets, e-mail
  addresses, personal identity numbers, logs, other file types, surnames in `owner`, `to` and `from`, and projects in a
  private category. Agents never write in the space. B-ids stay personal.
- A bare repository on a network folder (`git init --bare --initial-branch=main <path>`) works for a few people, about two to
  five. More people, or a need for reviews and protected branches, need a real git host (GitLab or similar). Whoever administers
  the folder can read it, and every clone holds the whole history: a pushed line cannot be taken back.

`/rooflow-doctor` checks the name, the clone, its origin, the `.gitignore` and that a path target is a bare repository that git can
read (`git ls-remote`). When git refuses a repository another user owns ("dubious ownership"), doctor shows the
`git config --global --add safe.directory ...` line git itself prints. The space must be a git repository; a plain folder
(`"type": "path"`) is not built.

## The Radar mod

`hooks/register.tsx` draws the band and the panel from `status/radar.json`, which `scripts/radar.js` writes (the mod runs
it every five minutes). The mod never writes the notebook's files itself: it runs the plugin's scripts as
`node <plugin root>/scripts/<name>.js` with the notebook as the working directory (`$.plugin.root`).

- The **? Help** tab shows the short pages in `docs/<language>/` (`docs/en/` when the language has none): the band and the
  panel, `run.json`, the agent contract, the commands and the visibility of agents. They are read as files and drawn with
  the surface's Markdown element, so reading them costs no tokens.
- Labels are in `hooks/strings.ts`, one table per language; `en` is typed as `typeof sv`, so a missing key does not compile.
- VS Code and "open in browser" use `cmd /c code` and `rundll32` on Windows, `code` and `open` on macOS, `code` and
  `xdg-open` on Linux.
- Prompts the panel fills in (`/agent`, `/promise`, `/decisions new:`, `/inbox`, `today:`, `/restart`) and the commands
  listed first in the Commands tab are constants in `hooks/strings.ts` (`PROMPTS`, `COMMANDS_FIRST`); they name the plugin's
  skills and must follow them.

## Skills

Fifteen skills in `skills/`, all reached by their short name (`/morning`): `morning`, `decisions`, `inbox`, `promise`, `friday`,
`handover`, `start`, `radar`, `agent`, `cleanup`, `restart`, `rooflow-doctor`, `ship`, `share` (team mode, experimental) and `rooflow-setup`. They are written in English, answer in
the language of `rooflow.json` and call the scripts as `node ${CLAUDE_PLUGIN_ROOT}/scripts/<x>.js` with the notebook as the working
folder. A skill with the same name in the notebook's own `.claude/skills` wins: that is how you adapt a command locally.

- **Personal parts are addons** that only run when `rooflow.json` turns them on: the calendar (`addons.calendar`, now `outlook`
  on Windows, in `skills/morning/calendar-outlook.md`) and the Servers tab.
- `rooflow-setup` is the onboarding and the settings, and can be run again. It asks one thing at a time (name, language, where the
  projects are, calendar, scheduled morning, backup, team mode, permissions, models, categories, visibility, the agent contract in a
  project; after the notebook is created a quick mode asks only about backup and permissions) and calls `scripts/init.js`, which
  creates the notebook from `templates/` and never overwrites a file. With `--language sv` each file comes from `templates/sv/`
  when it is there: Swedish headings and prose, while the keys and section headings the scripts read stay English.
- `rules/agent-contract.md` is the contract every agent gets in its brief: the status header, B-ids through
  `scripts/new-decision.cjs`, the final `REPORT`.

## Scripts

`inbox.js`, `today.js` and `promise.js` take English verbs (`list`, `done`, `remove`, `move`, `undo`); the Swedish ones
(`lista`, `klar`, `ta-bort`, `flytta`, `angra`) still work as aliases.

## Tests

```
bash tests/run-all.sh
```

Runs every `tests/test-*.js` and `tests/test-*.sh` against temporary notebooks under `tests/_tmp/`, the mod's tests
(`claude plugin test`, the `tests/*.test.ts*` files) and `claude plugin validate`.

The Claude Code CLI is found as `$CLAUDE_CLI`, otherwise `claude` on the PATH; without it the run fails.
