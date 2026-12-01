# Agentkontraktet

Varje agent som Tower startar får kontraktet i sin brief. Hela texten står i pluginets `rules/agent-contract.md`.
Kort:

- Arbeta i projektets mapp på den gren som är utcheckad. Ingen egen worktree, inget grenbyte.
- När briefen begär en worktree (`Worktree: yes` ovanför `---`) startar `agent.sh` agenten i en sådan, på en egen gren,
  bredvid projektmappen (`<mapp>.worktrees/<uppdrag>`). Agenten arbetar där, rebasar mot basgrenen innan den slutar och skriver
  grenen i rapporten. Tower mergar med `scripts/worktree.cjs merge`; inget pushas.
- Committa när något fungerar, om mappen är ett git-repo. Pusha aldrig om uppdraget inte säger det.
- Läs aldrig hemligheter.
- För ett projekt vars app bara kan köras en gång åt gången (`"singleRun": true` under `projects.<slug>` i `rooflow.json`) tar
  agenten körlåset (`scripts/run-lock.cjs take <projekt> <uppdrag>`) innan den startar appen. Den som inte får det skriver
  `Needs: run` och fortsätter med det som inte kräver appen; Radar visar den under "Väntar på att få köra appen", med uppdraget
  som kör nu.
- Statusfilen `status/<uppdrag>.md` i anteckningsboken börjar med:

```
State: running | asking | done | stuck
Doing: <en mening>
Needs: restart | deploy | run | B<n> | <kort text>   (valfri, bara medan agenten väntar)
Task: <uppdragets slug>
Project: <projektet i projects.md>
Owner: <personen som uppdraget tillhör>         (valfri)
Updated: <ÅÅÅÅ-MM-DD HH:MM>
```

- Frågor till ägaren blir B-id i `decisions.md` (med `scripts/new-decision.cjs`), aldrig bara i chatten.
- Slutrapporten börjar med `REPORT <projekt> <datum>` och har raderna Done, Owner, Promises, Blocked, Next, Branch och Tested,
  högst 15 rader. Den sparas i `status/journal.jsonl`; saknas den märks körningen "orapporterad".
