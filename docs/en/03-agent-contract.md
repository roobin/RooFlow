# The agent contract

Every agent Tower starts gets the contract in its brief. The whole text is the plugin's `rules/agent-contract.md`. In short:

- Work in the project's folder on the branch that is checked out. No worktree of its own, no switching branch.
- When the brief asks for a worktree (`Worktree: yes` above `---`), `agent.sh` starts the agent in one, on a branch of its
  own, beside the project folder (`<folder>.worktrees/<task>`). The agent works there, rebases on the base branch before it
  finishes and writes the branch in the report. Tower merges with `scripts/worktree.cjs merge`; nothing is pushed.
- Commit when something works, if the folder is a git repository. Never push unless the task says so.
- Never read secrets.
- For a project whose app runs one at a time (`"singleRun": true` under `projects.<slug>` in `rooflow.json`), the agent takes
  the run lock (`scripts/run-lock.cjs take <project> <task>`) before it starts the app. One that does not get it writes
  `Needs: run` and goes on with what does not need the app; Radar shows it under "Waiting to run the app", with the task that
  runs it now.
- The status file `status/<task>.md` in the notebook starts with:

```
State: running | asking | done | stuck
Doing: <one sentence>
Needs: restart | deploy | run | B<n> | <short text>   (optional, only while the agent waits)
Task: <the task's slug>
Project: <the project in projects.md>
Owner: <the person the task belongs to>         (optional)
Updated: <YYYY-MM-DD HH:MM>
```

- Questions for the owner become B-ids in `decisions.md` (with `scripts/new-decision.cjs`), never only in the chat.
- The final report starts with `REPORT <project> <date>` and has the lines Done, Owner, Promises, Blocked, Next, Branch and
  Tested, at most 15 lines. It is saved in `status/journal.jsonl`; without it the run is marked "unreported".
