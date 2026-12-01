---
name: agent
description: Start or follow up a project agent, that is a Claude Code session in a project's folder. Run when the owner types /agent, says "start an agent on X", "set a session going in Y", or wants to know what the agents are doing.
---

# /agent

Answer in the owner's language (`language` in `rooflow.json`). Work from the notebook folder. Scripts are called as
`node ${CLAUDE_PLUGIN_ROOT}/scripts/<x>.js` and `bash ${CLAUDE_PLUGIN_ROOT}/scripts/<x>.sh`.

## Principle: think expensive, do cheap

Tower (the session in the notebook) only does what needs judgement: understand the task, write the prompt, assess the result, talk to the owner.
Everything mechanical is delegated to a subagent through the Agent tool on the `routine` model from `models` in `rooflow.json`
(the `build` model if the step needs to understand code). The subagent gets only its task text, not the notebook's context, and answers in at most five lines. Log it in
`status/subagents.jsonl`, one line at start and one at the end:
`{"time","event":"start|done","id","project","task","model"}`.

## `/agent <project> <task>`: start

0. **Bring back the archive first:** run `node ${CLAUDE_PLUGIN_ROOT}/scripts/cleanup.js --bring-back <project> --commit`. If the
   cleaner has moved the project's status file or run logs, they come back, so the agent finds where the last run ended.
1. **You:** look the project up in `projects.md` and find its folder (`rooflow.json` `projects.<slug>.folder`, otherwise
   `<projectsDir>/<Folder>`). Write the brief from the template below and save it as `briefs/<date>-<project>-<topic>.md`.
   If `rooflow.json` has `team.enabled` and the project's repo is in `team.sharedRepos` with `team.prRules` on, put
   `Worktree: yes` in the brief's header and add to the task: "Your work goes on the branch the runner note names; the owner opens
   the pull request." The agent then never switches branch itself (the contract), and the shared default branch is not touched.
2. **One routine subagent, one call.** Resolve `${CLAUDE_PLUGIN_ROOT}` to its absolute path first (run `echo "$CLAUDE_PLUGIN_ROOT"` with Bash if
   the text still shows the variable): the subagent does not see this skill. Task text: "Run `bash ${CLAUDE_PLUGIN_ROOT}/scripts/agent.sh briefs/<file>.md <folder> <agents model> auto` in
   the notebook folder (wait until it finishes, up to 15 minutes). Never put it behind a pipe such as `| tail`: a pipe hides the
   script's exit code, and an agent that never started looks like one that went fine. Afterwards read the last `"result"` in
   `status/logg/<file>.jsonl`, `num_turns`, and `git log --oneline -3` in <folder>. Answer with: the agent's final answer word for
   word, the commit id, the turns." If the app offers `get_usage`, the subagent may note the percentage points used before and after.
3. **You:** read the subagent's answer and `status/<task>.md`. Report to the owner with the agent's final answer quoted as it is,
   and your own assessment clearly apart.
   **Question check (always, also when an app session reports):** read the agent's deliverables for headings such as "Decision",
   "Question", "Open", "waiting for the owner", "build nothing until". Every question and every go-ahead the agent waits for
   must exist as a B-id in `decisions.md`. If something is missing, add the block yourself (the `decisions` skill) before you report.
   The owner should never have to enter an agent session to see what waits.

**A project on another computer is not started from here.** Before step 0, run
`node ${CLAUDE_PLUGIN_ROOT}/scripts/categories.js project <project>`. If its `machine` is set, tell the owner in one line that
<project> is run from <machine> (category <label>) and start nothing; `agent.sh` and `agent-resume.sh` refuse it too. The owner's
own notebook can have a local skill for sending the task there.

**One agent per project folder.** `agent.sh` and `agent-resume.sh` take a lock on the project folder (in the notebook's
`status/kor/`) and refuse a second agent in the same folder with exit code 4 and a line naming the agent that runs. Tell the
owner that line and start nothing; a lock whose process has died is taken over by itself. Several agents in different folders
are fine.

**Several agents in one repository: a worktree each.** By default an agent works in the project folder and a second agent in
the same folder waits its turn (the lock above). When two tasks touch different parts of the same repository and should run
at the same time, put the line `Worktree: yes` in the brief's header (above `---`). `agent.sh` then makes a git worktree beside
the project folder (`<folder>.worktrees/<task>`) on the branch `<first name>/<task>` (`Branch:` in the header overrides it,
`Base:` names what it starts from; the default is the branch checked out in the project folder), starts the agent there and
opens its prompt with a runner note: where it is, which branch, and to rebase on the base before it finishes.
- Use it only when the tasks touch different parts of the repository. Two tasks in the same files queue as before: a merge
  conflict costs more than the wait.
- Reserve what both could take: when the project numbers its database migrations (DbUp scripts and the like), give each
  brief its own number ("your migration is 014_..."), so two branches never both write 014.
- Git-ignored files do not exist in a worktree (local settings, installed packages, build output): say in the brief what the
  task must create or copy before it builds or runs the app.
- Built files (compiled CSS, bundles) are not rebuilt or committed in the branch: say so in the brief. They are rebuilt on the
  base branch after the merge, otherwise every branch conflicts in them.
- **Tower merges**, after the owner's ok on the result: `node ${CLAUDE_PLUGIN_ROOT}/scripts/worktree.cjs merge <folder> <task>`
  merges the branch into the branch checked out in the project folder (fast-forward when the agent rebased), removes the
  worktree and deletes the branch. It never pushes. A conflict stops it with nothing changed: resume the agent
  (`agent-resume.sh` continues in the worktree by itself) and ask it to rebase. Then rebuild the built files and commit them.
  `worktree.cjs list <folder>` shows the worktrees, `worktree.cjs remove <folder> <task>` removes one whose branch is merged.

**An app that runs one at a time.** When `projects.<slug>.singleRun` is `true` in `rooflow.json` (one database, one port or
one sync that two running copies would fight over), agents may still code side by side in worktrees, but only one runs the app.
Add to the task: "The app of <project> runs one at a time: take the run lock before you start it (see the contract)." An agent
that does not get the lock writes `Needs: run`; Radar groups it under "Waiting to run the app" with the task that holds the lock.
`run-lock.cjs release` names the tasks that wait: continue the first one with `agent-resume.sh`. A lock whose run has ended is
free by itself.

**A private project** (`private` in its category) never goes to the team space: leave out the team line above even if the
project is in `team.sharedRepos`.

## Hidden or in the tree

`visibility` in `rooflow.json` says where work runs, per kind (`routine`, `agents`, `build`): `hidden` (the default) or `tree`.
**Hidden** is what is described above: a subagent, or `agent.sh` for a project agent. It does not show in the app's session
tree. **In the tree** is a session of its own in the sidebar, which the owner can open, follow and talk to. It costs the same.

Use the tree for a project agent when `visibility.agents` is `tree`, or when the owner's words ask for it this time:
`/agent <project> --tree <task>`, or "in the tree" or "so I can follow" in the task, in any language (drop `--tree` from the
task text). The owner's words win over the setting, both ways ("hidden" keeps it hidden).

Start it like this, instead of step 2:

1. Steps 0 and 1 as above: bring back the archive, write the brief to `briefs/<date>-<project>-<topic>.md` with the agent
   contract pasted in.
2. If the app offers `start_session` (`mcp__ccd_session__start_session`), call it with `initiation: "user_asked"`,
   `context: "fresh"`, `cwd` = the project folder (absolute), `use_worktree: false` (the app's worktree starts from the wrong
   base; for a brief with `Worktree: yes` run `node ${CLAUDE_PLUGIN_ROOT}/scripts/worktree.cjs prepare <folder> <task>` first, use the
   path it prints as `cwd` and write the runner note yourself: branch, base, rebase before finishing, Tower merges),
   `model` = the `agents` model, `title` = `[RUN] <Project> · <topic>`, `prompt` = the brief's text under `---`, word for word,
   `background` = two sentences (at least 80 characters): which project and notebook this is, that the task and the agent
   contract are in the prompt and that the status file in the notebook is its only channel, and `wake_when_done: true`.
   If the app does not offer it, say so in one line and start the agent hidden instead.
3. Put the session in the sidebar group "RooFlow-agenter" if the app offers the sidebar tools: `list_groups`, `create_group`
   with that name if it is missing, then `move_sessions` with the new session's id. In the default permission mode the app
   asks the owner before a move; a no is fine, the session stays where it is.
4. Log it in `status/subagents.jsonl` (start) with the session's id, as for a subagent.
5. **When it stops** (the app wakes you): read `status/<task>.md`. If the app offers `list_events`, read the session's last
   answer, save it as `status/logg/<brief name>.txt` and run `node ${CLAUDE_PLUGIN_ROOT}/scripts/journal.js --text
   status/logg/<brief name>.txt <brief name>`: the `REPORT` lands in `status/journal.jsonl` as for a hidden run (without one,
   "unreported"). Log the end in `status/subagents.jsonl`, then report to the owner as in step 3 above, the question check included.

`visibility.build` or `visibility.routine` set to `tree` works the same way for a larger build or a routine: the session's
`cwd` is the notebook, its model the `build` or `routine` model, and its prompt the task you would have given the subagent.
`/morning` moves finished sessions in "RooFlow-agenter" to the archive.

## Follow-up on the same code: do not start a new agent

Same as above, but the subagent runs
`bash ${CLAUDE_PLUGIN_ROOT}/scripts/agent-resume.sh status/logg/<file>.jsonl <folder> "<instruction>"`. It resumes the session with
`--resume`, so the reading of the code base is already done. A new agent only when the task touches other code or the log shows
that the session went off the rails.

## Measure one at a time

A before-and-after usage figure is only right if no other agent runs at the same time. If the owner wants parallel runs, say the
measurement will be lumped.

## The brief

A brief is a heading, a line about project, folder and model, a line `---`, and then the prompt. `agent.sh` sends only what stands under
`---` (without that line the whole file is sent, with a note). An empty prompt is refused.

Build the prompt from this template. Paste the whole of `${CLAUDE_PLUGIN_ROOT}/rules/agent-contract.md` where it says so, with
`{{NOTEBOOK}}` replaced by the notebook's absolute path, `{{PLUGIN}}` by the absolute path of `${CLAUDE_PLUGIN_ROOT}` and
`{{OWNER}}` by `name` in `rooflow.json` (when `name` is empty, leave out the two lines that hold `{{OWNER}}`).

```
# <Project>: <topic>

Project: <slug>. Folder: <folder>. Model: <model>, auto. Written by the RooFlow notebook <date>.
Worktree: yes      (only when the task should run in a worktree of its own; see above)

---
You are an agent in the project <project>, folder <folder>, branch <branch>. Work directly in that folder on that branch.
Do not create a worktree and do not switch branch. Read the project's CLAUDE.md first.

Task: <the task>

Map: <the map's path>. Read it before you look in the code; add a line under Traps in the map if you learned a new one.

Answer in <the owner's language>.

<the agent contract, pasted from rules/agent-contract.md>
```

**The map line.** `node ${CLAUDE_PLUGIN_ROOT}/scripts/maps.js path <project>` gives the map's path (in `mapsDir` of `rooflow.json`,
`maps` by default). When the file does not exist, the first run builds it: replace the map line with "This project has no map
yet. Before you finish, write <the map's path> from ${CLAUDE_PLUGIN_ROOT}/templates/map.md: at most about 40 lines, the commit you
checked it against on the first line, build, test and run only as a pointer to the project's CLAUDE.md, topic -> path, traps."
`/rooflow-doctor` lists the projects in state now or next that still have no map.

**Session title.** When the notebook starts an app session and when the status file's `State` changes, set the title with
`set_session_title` (if the app offers it) to `[RUN] <Project> · <thing>`, `[ASK] ...` or `[DONE] ...`. Do it in the same cheap routine
that follows up the agents, not every minute. There is no limit on the number of agents that run at once.

## Lookups in a project: a scout

When you need to know something about a project's code (where something is, how it works, what a change would touch), do not
read the code yourself and do not start a full agent. Send one subagent on the `routine` model (the Explore type when the app
offers it), the scout. Its task text: "Read <the map's path> first, then look in <folder> only as far as needed. Answer <the
question> in at most five lines, every fact with file:line. If the map was wrong or is missing something, say which line." You
judge the answer; the scout never changes a file. A wrong map line goes to the next agent in that project as a fix to make.

## `/agent` without text: follow up

**A subagent on the routine model:** run `node ${CLAUDE_PLUGIN_ROOT}/scripts/radar.js --quiet`, read `status/radar.json` and every `status/*.md`
changed in the last day, and the new blocks under `## Open` in `decisions.md`. Answer with one line per agent and one per
decision. **You:** pass it on, at most ten lines.

## `/agent rename`: tidy names

For sessions without a descriptive name: read the session's first messages (`list_events` or `search_session_transcripts`, if the
app offers them), suggest the name `<project>: <three words>`, and set it with `set_session_title` after the owner's ok.
