# devloop

devloop helps with spec-driven development. You write down what a branch must do, and a team of Claude agents implements it, argues about it and reviews it until it matches that text. It is a terminal command and a Claude Code plugin, for any project in a git repo.

**What you get**

- **The spec comes first.** The plan of a branch lists the rules, the acceptance criteria and the paths. Every agent works from the same plan, not from a chat that gets longer and longer.
- **More than one opinion.** The implementer writes the code and the critic attacks it. A security and an architecture reviewer look at it from their own angle, and a judge decides about their findings. `/code-review` and `/security-review` run at the end.
- **You decide, mostly before the work starts.** devloop plans the branch with you and asks what would stop the agents later, with a recommendation and the consequences. You can ask back, or answer later while the work goes on. The agents never commit, push or merge.
- **Your tests have the last word.** A debate does not end as done while the project's `verify` command fails.
- **Less waiting and babysitting.** You can pause and resume. When the 5-hour usage limit is reached, the debate waits for the reset and continues the same step.
- **Known cost.** Three profiles choose the models. The screen shows the limits, and `devloop stats` shows which agent spent what. The cost is an estimate at API prices, which you do not pay on a Claude subscription, so the screen and the report show it only if you turn it on (`debate.showCost`).
- **A protected main branch.** Hooks block commits and pushes to it, and checks cover commit messages, branch names, pinned CI actions and destructive SQL migrations.

**How one branch goes**

1. Run `devloop`, choose **New plan** and a branch of your roadmap, or describe the task. Two agents look for everything the plan leaves open and ask you, and then you accept the plan. It is a file like this one, and you can also write it by hand, for example `docs/plans/feat/invoice-export.md`:

   ```markdown
   # Export invoices to CSV

   ## Rules
   - Only the owner of an account can export its invoices.

   ## Acceptance criteria
   - The file has one row per invoice, with the number, date and total.
   - Another account gets a 404.

   ## Paths
   - src/invoices/

   ## Decisions
   - Which separator? Semicolon, because the users open the file in Excel.
   - Q-3 How many rows at most? Open, for now: 10,000 (by the recommendation) (docs/QUESTIONS.md)
   ```

2. devloop offers to create the branch. Choose the profile and start the debate.
3. Answer the few questions that are left.
4. Read the report, check the changes, and commit them yourself. devloop suggests the commit message.

**Before you start**

- You need Claude Code, installed and signed in, Node 24.2 or newer, and a git repo with a command that runs its tests.
- devloop starts your own `claude` program. It does not read or store your sign-in.
- A debate can use a large part of your usage limit. Start with a small branch.
- The agents can be wrong together, so look at the changes before you merge.
- It is developed and tried on macOS. Windows is not tested yet.

**Starting from an idea?** Choose **New project** in an empty folder. devloop asks about what you did not say, writes the documents and the roadmap, sets the project up and plans its first branch ([below](#a-project-from-zero)).

## Installation

Once, for the `devloop` command (Node 24.2 or newer):

```bash
cd ~/Documents/devloop && npm install && npm link
```

`npm install` also builds the command into `dist/`. Run it again after every update of devloop; `npm run build` is enough when only the code changed.

In a project, so that the skills, agents and hooks also work in that project's ordinary Claude sessions:

```bash
claude plugin marketplace add ~/Documents/devloop --scope project
claude plugin install devloop@devloop --scope project
```

Turn the plugin on per project. Turned on globally (`--scope user`), its git-guard runs in every project. `devloop debate` and `devloop pentest` also work without the installation, because they load the plugin themselves through `--plugin-dir`.

After the installation, in a Claude session of the project: `/devloop:init`.

## Commands

- `devloop`: the full-screen terminal (below).
- `/devloop:init`: looks the project over, asks for the config values and writes `.claude/devloop.json`, copies the checks into `tools/checks/` and the git hooks into `.githooks/`, and optionally a CI workflow and `tools/verify.sh`. Only the owner starts it, the first time and after a new version of the plugin; for a file that differs it shows the difference and asks.
- `/devloop:start`: the documents of a new project in an ordinary Claude session, the same as "New project" on the first screen.
- `/devloop:plan`: plans one branch in an ordinary Claude session, the same as "New plan" on the first screen.
- `/devloop:new-skill`: a new project skill (rules, checklist, typical mistakes, example, evals and `trigger.json`) through skill-creator, which must be installed; adds it to the skill map after a confirmation.
- `devloop debate [options] <plan.md>`: the debate loop for the current feature branch, from the project folder. In a terminal it opens the settings for that plan; in a script or a pipe it prints plain text. The plan is markdown with the sections from `plan.sections`; the lines in the paths section are `- path`. The state and the report are in `<debate.dir>/<branch>/`; the report is pasted into the PR. After a finished debate it prints a suggested commit message and the next steps.
  - `--profile <name>`: `economy`, `balanced` or `max` (below); also changes the profile of a resumed debate.
  - `--effort <level>`: effort for every agent in this run (`low`, `medium`, `high`, `xhigh`, `max`); wins over the profile.
  - `--security-effort <level>`: effort for `reviewer-security` and `/security-review`; wins over `--effort`.
  - `--plain`: plain text also in a terminal.
  - `--help`: the options.
- `/devloop:remember`: saves a rule you said in an ordinary Claude session as a note for the agents; also when you ask devloop to remember something in your own words.
- `devloop memory`: the notes with their IDs. `memory add --project|--habit [--reason <why>] <rule>`, `memory edit <id> [--project|--habit] [--reason <why>] [<rule>]` and `memory remove <id>...` change them.
- `devloop check` and `devloop verify`: the project's quick and full command. The exit code decides: one line after a pass; after a failure the unchanged end of the output and the path to the full log in `<debate.dir>/<branch>/logs/`.
- `devloop stats [branch]`: cost, tokens, time per agent and the number of questions, of the planning and of the debate, and which commands put the most into the context. `devloop stats project` is for the documents of a project from zero.
- `devloop plan check <plan.md>`: whether the debate can read a plan, which skills its paths bring and which open question still blocks it; `/devloop:plan` uses it.
- `devloop pentest`: an interactive pentest agent against a target from the lists `pentest.hosts` and `pentest.suffixes`.
- `devloop init status|copy [--ci] [--replace a,b]` and `devloop config merge < patch.json`: the mechanics of init and new-skill; the skills call them.

## The terminal

`devloop` takes over the window and gives it back on exit, also after an error.

- **First screen**: resume the saved debate or start a new one, a new or unfinished plan, a new or unfinished project, open questions, a change of the idea, last report, memory, config, setup, help. Project skills and start files are there while the project has none. If a debate cannot start in this project, it says why; planning also works on the main branch, and a new project also in a folder without git.
- **Code to look at**: the code you should read yourself, when there is some ([below](#when-to-look-at-the-code-yourself)).
- **Settings**, before every run: the plan (every markdown file with the plan's sections is offered), profile, model and effort per agent, whether the cost is shown and its step, keep-awake and what happens with your questions while you are away. The last choice is kept in `<debate.dir>/setup.json`; command line options win over it.
- **Run**: the phases, what every agent does now, finished steps, usage limits and, if you turned it on, the cost. `p` finishes the current step, saves and stops; `v` shows everything the agent does; `w` says that you go away; `m` remembers a rule while the agents go on; `?` is the help. `ctrl+c` stops at once, and the interrupted step is repeated after a resume.
- **Questions**: an arrow, number or letter picks an answer and enter sends it. Nothing is picked in advance. `o` is your own answer, `a` asks the agent back and `l` answers later. In a long text enter makes a new line and `ctrl+d` sends it; in a list space turns a line on or off.
- **Memory** adds, changes, moves and removes [notes](#memory).

It works without colors (`NO_COLOR`) and in narrow windows.

## A project from zero

**New project** goes from what you know to the plan of the first branch. It needs no code, no config and no git repo; it offers to make the repo.

1. **Tell.** Write or paste text, and add files or the folder of an old project. Of a folder you choose what is read; the list shows an estimate in tokens, without installed packages, generated files, pictures and usual secret files such as `.env`. A file is copied into `docs/input/` only if you say so.
2. **Check.** devloop says what it understood, with the gaps and contradictions, and you correct it.
3. **Documents**, one after another. You read each and accept it or write what to change, also in an earlier document. For a file that exists you see the difference.

   | Step | File |
   |---|---|
   | The logic of the product | `docs/BUSINESS.md` |
   | Rules by area | `docs/RULES.md`, `docs/rules/<area>.md` |
   | Architecture and decisions | `docs/ARCHITECTURE.md`, `docs/adr/` |
   | Design: a static page or a clickable prototype, or skipped | `docs/DESIGN.md`, `docs/design.html` |
   | Protections and privacy | `docs/SECURITY.md` |
   | Roadmap; in a folder without code the first branch is the foundation | `ROADMAP.md` |

4. **A second look.** `docs-critic` reads everything with fresh eyes and asks about contradictions and gaps; after a correction it reads once more.
5. **Setup.** The planner proposes the quick command, the main branch and the forms of names, and you accept them on one page. Then devloop asks about CI and the git hooks. `verify` is always `bash tools/verify.sh`: the first branch writes it, or the planner does in a project that has code. A command that is already set stays.
6. **Skills.** You choose from a list of areas, and only those are written, in English, to `.claude/skills/<project>-<area>/`. The implementer and the critic get a skill when their work touches its paths.
7. **Start files.** A short `CLAUDE.md` that points to the documents, and `README.md`.
8. **First commit**, only in a repo without one and after your yes: the files devloop wrote, on the main branch. Nothing is pushed. Without a remote it also offers the local mark that a debate needs in place of `origin/HEAD`.
9. **First branch.** Its plan, [as below](#how-a-branch-is-planned), and then the settings of its debate.

- **Small choices** are, as you pick before the start, either proposals in the text, marked `[proposal]` until you accept, or questions of their own.
- **Internet.** The agent that knows your idea has none. Before the architecture you get a list of technology names; another agent, which gets only the lines you leave on, looks them up. Similar products are looked up the same way, but only if you turn it on (`plan.similar`), because a part of your idea then leaves the computer.
- **The design page** opens without a connection, and the browser blocks everything it would load from outside.
- **A question you answer later** does not stop the documents, not even a blocking one. `Open: Q-3` stands in the document, and a blocking question holds the plans of the branches that rest on it. Your answer goes into every document it touches; if code already rests on something else, it becomes a new branch in the roadmap.
- Everything is saved after every answer; **Continue the project** goes on from there, and **New project** starts over after your yes.
- Steps 5 to 7 can be skipped. Each stays on the first screen, and **Setup** works in every project.

### After the code is there

After each debate in the first phase of the roadmap devloop offers to compare the project's skills with the real code, and then to test them. It says how many runs that takes; nothing starts without your yes, and the results stay on this computer.

### Changing the idea

**Change the idea** takes your words or files about what should be different, for example a new role.

1. You read what the change touches: rules, decisions, roadmap, plans, skills and start files.
2. You read the exact edits and accept them.
3. `docs-critic` reads everything once more.

For built code that the change touches devloop asks whether its branch is merged. A merged one gets a new branch in the roadmap. One that is not merged gets a short debate, and you have to be on it. A change you stop is kept as **Continue the change**.

### A first version (MVP)

A new project asks whether it is an MVP. If it is, two things change:

- **What can wait.** Before you read the rules, the architecture, the design, the protections and the roadmap, you get a list of what that step can leave out for now, with the reason and what should bring it back. What you leave on goes into the section `Not now` of the roadmap and is not built. What you turn off stays in the product.
- **Shorter debates.** The implementer, verify, the critic and the security reviewer, at most 2 rounds. The architecture reviewer, the judge, `/code-review` and `/security-review` are left out. When the implementer rejects a security finding, the same reviewer looks again, and after the second round you decide. The settings before a debate change this for that one debate, and for sign-in, payments, personal data and migrations they suggest the full one.

Some things can never wait, and the code of devloop checks it: sign-in and permissions, the separation of one user's data from another's, secrets outside the code, the build and the tests, and a review by another agent.

**Going on from it.** "Finish the review" runs the skipped steps on a branch that is not merged. "Go on from the MVP" brings back what waited, puts a branch into the roadmap that goes over the merged code with a full debate, and makes the next debates full. The reviewers of that branch see what it changes, so it is not the same as a full debate at the time the code was written. The plan of every such branch has the line `Short debate: ...`, in git, so this also works in a new session and on another computer.

## How a branch is planned

1. **Roadmap.** `ROADMAP.md` (`docs.roadmap`) is read by its form: a `## ` heading is a phase, and a branch is its name in backticks at the start of a table row or a list item. "New plan" offers the first branch without a plan, or a task you describe.
2. **Shared decisions**, with the first plan of a phase: what all its branches must do in the same way. Product rules go to `docs/rules/<area>.md`, technical decisions to a new record in `docs/adr/` (or the project's own folder), after you have read them.
3. **Draft and questions.** The planner writes the draft. The implementer goes through it as if it were writing the code, and then the critic attacks it. Both only read, and return questions.
4. **Plan.** You read the whole plan and accept it or write what to change. It is `docs/plans/<branch>.md`, with your answers under `Decisions` and the commit it was written on. The debate gives it to every agent, and the first step of the debate asks only what is still open.
5. **An older plan** is compared with the code before its debate, if something changed since that commit.

Planning uses Opus with high effort in every profile (`plan.model`, `plan.effort`, or on the screen).

### Questions you answer later

- They go to `docs/QUESTIONS.md`, one part per question. For now the recommendation holds, or that part is left out; you choose once per project or every time (`questions.later`).
- For access, personal data, payments and deleting data the strictest variant holds, and the report says NOT READY FOR A PR until you answer.
- A question that blocks the work cannot be postponed to the end: a plan stays unfinished and a debate pauses. The questions you did answer are kept.
- In the code a comment marks every place that rests on an open question: `temporary: Q-3, see docs/QUESTIONS.md`.
- Answer on the first screen or after `Answer:` in the file. If the code already does what you answered, only the comments go away. Otherwise devloop shows what changes and, after your yes, runs a short debate with the implementer, verify and the critic, plus the security reviewer for a sensitive question. For a merged branch it adds a new branch to the roadmap.

## How a debate runs

- **New session each round.** Every agent starts each round in a new session with a handoff: the plan, your answers, earlier work, open findings and the changed files. Only questions and retries go back into the same session.
- **Light start.** An agent gets only the tools it needs, and none of your personal settings or connections.
- **Profiles** (model and effort):

  | Agent | `economy` | `balanced` (default) | `max` |
  |---|---|---|---|
  | implementer | sonnet, medium | sonnet, high | opus, xhigh |
  | critic | sonnet, high | opus, high | opus, xhigh |
  | reviewer-security | opus, high | opus, xhigh | opus, xhigh |
  | reviewer-arch | sonnet, medium | opus, high | opus, xhigh |
  | judge | sonnet, high | opus, high | opus, high |
  | `/code-review`, `/security-review` | sonnet, high | opus, high | opus, xhigh |

  If the plan mentions sign-in, payments, personal data or migrations, a cheaper profile asks whether to use `max`.
- **Switch to Opus.** If blocking findings or a red verify are left after the second critic round, a cheaper implementer switches to Opus until the end of that debate. The report says so.
- **Usage limits.** From 90% of the 5-hour limit no new call starts; the debate waits for the reset and continues the same step. A limit in the middle of a call continues the same session. From 90% of the weekly limit it asks once; when the weekly limit is reached it saves, exits and shows the date. Resume with the same command.
- **Keep-awake.** The computer does not go to sleep during a debate (macOS and Windows; not with a closed lid).
- **`origin/HEAD` is needed**, because `/security-review` compares with it. If it is missing, the debate does not start and prints the command that sets it.

## When to look at the code yourself

After a finished debate devloop says when a person should read the code, at the end and under "Code to look at". The work does not wait for it. The reasons:

- the first change of sign-in, payments, the data model, the public API or deployment;
- 3000 lines of code since your last look, without tests and documents (`review.lines`);
- 5 rejected findings in one branch (`review.rejected`);
- a migration that is hard to undo;
- a place the roadmap planned: ``- Review after `feat/x`: why``.

The guide lists the files in the order to read them, what to watch for and about how long it takes. It is made from the diff, without an agent. `r` on its page says that you have looked, and the counting starts again. It is kept in `<debate.dir>`, so on this computer only, and code written outside devloop is not counted.

## Documents the agents may change

An agent may change any `.md` file of the project when the work needs it, and you see it in the diff. These it asks about first: the logic of the product, the rules, the decision records, the protections, the plans, the roadmap and every `CLAUDE.md`. When one of them changes without a question, devloop shows the difference, and you keep it or put the old text back. In `.claude/` Claude Code lets no agent write, so devloop itself changes the skills there, after you have read the edits: when it compares them with the code after a debate, and in "Change the idea". The notes of the memory and `docs/QUESTIONS.md` are never theirs, and `docs.locked` stays locked.

## Memory

You say a rule once, and every agent follows it. A note is one short rule in a file of its own, with the reason, the date and who worded it.

| Place | Holds | In git |
|---|---|---|
| `~/.devloop/memory/` | Your habits, in every project | No, only on this computer |
| `.claude/devloop/memory/` | Rules of this project | Yes, for everyone who works on it |

- **Ways in.** `m` during a run, **Memory** on the first screen, `devloop memory add` and `/devloop:remember` save what you write, word for word. After a finished debate devloop proposes up to 3 notes from your answers in the plan and in the debate. Each one shows the answer it comes from, and you save it, reword it or refuse it. Without new answers there is no call.
- **Who gets them.** Every agent from its next call on, also `/code-review`, `/security-review` and the pentest. Only the researcher does not, because it is on the internet. In an ordinary Claude session `/devloop:plan` and `/devloop:start` read them.
- **Which one wins.** Your decision for the branch, then a rule of the project, then a habit. A note that contradicts `docs/RULES.md` or the other rule files becomes a question.
- **Only your words make a note.** The agent that proposes notes sees your answers and nothing of the code. A hook stops agents that try to change the files. During a run devloop also compares the files around every call and asks you about a change it did not make. The hook is a seatbelt, not a wall, and notes that came with a cloned repo are followed like its `CLAUDE.md`, so read them first.
- **Size.** Each place has room for 4,000 characters, because the notes go out with every call. From 80% the proposals after a debate also merge or remove old notes. Over the limit a note is still saved and sent, with a warning and a list of what you can remove.

## Config `.claude/devloop.json`

Every field is optional. Process values have defaults; project values have none and init sets them. The file holds only what the project set, so a new version of the plugin brings its new defaults; `config merge` rejects an unknown key, a wrong type and a regex that does not compile.

| Field | Default | Meaning |
|---|---|---|
| `mainBranch` | `main` | The main branch: no commits and pushes to it. The diff is against it, local or on origin, whichever is newer |
| `mvp` | `false` | A first version: the debates are short unless the settings say otherwise. A new project asks for it |
| `verify` | none | The command for the build, lint and tests; the debate does not start without it |
| `check` | none | A quick command for the implementer while it works; without it, `verify` |
| `docs.rules` | none | Files with the project's rules; without them the agents rely on `CLAUDE.md` |
| `docs.protections` | none | The protection table (every row has a test, lint, ADR or ops checklist) |
| `docs.adr` | none | The folder with ADRs |
| `docs.locked` | none | Paths the implementer does not change |
| `docs.roadmap` | `ROADMAP.md` | The file with the phases and branches for "New plan" |
| `plan.sections`, `plan.paths` | `Rules`, `Acceptance criteria`, `Paths`; `Paths` | The plan's required sections and the section with paths; a heading matches by its first word |
| `plan.model`, `plan.effort` | `opus`, `high` | For every agent that plans a branch or a project, in every profile |
| `plan.similar` | `false` | A new project also looks up similar products on the internet; the screen offers it before the start |
| `language.documents`, `language.questions` | none | The language of plans and rules, and of the questions the agents ask you; asked with the first plan or a new project |
| `questions.later` | none | What "answer later" does: `recommendation`, `leave-out`, or ask every time |
| `skills.base` | implementer: `devloop:code-quality`; critic: `devloop:security-privacy` and `devloop:code-quality`; reviewer-security: `devloop:security-privacy`; reviewer-arch: `devloop:quality-ops` and `devloop:code-quality` | Skills an agent always gets |
| `skills.byPath` | none | `[{ "pattern": "<regex>", "skills": [...] }]`: the implementer and the critic get skills by the paths in the plan and the diff |
| `debate.maxRounds`, `debate.budgetStepUsd` | `3`, `30` | Rounds per phase before the owner is asked; the cost step after which the script asks "Continue?", only with `debate.showCost` |
| `debate.showCost` | `false` | Show the estimated cost at API prices on the screen and in the report, and ask at every cost step. The settings before a run change it for this computer; `devloop stats` always shows the cost |
| `debate.profile` | `balanced` | The profile when `--profile` is not given |
| `debate.profiles` | the table above | `{ "balanced": { "critic": { "model": "opus", "effort": "xhigh" } } }` changes one value; `command` is for `/code-review` and `/security-review` |
| `debate.keepAwake` | `true` | Keep the computer awake during a debate |
| `debate.dir` | `.debate` | The folder for the state and the report; goes into `.gitignore` |
| `debate.diffExclude` | lock files and generated EF Core and TanStack Router files | Globs of generated files left out of the diff the agents get; your list replaces the default one |
| `review.lines`, `review.rejected` | `3000`, `5` | When devloop asks you to look at the code: lines since the last look, and rejected findings in one branch |
| `review.topics` | sign-in, payments, the data model, the public API, deployment | `{ "payments": "<regex>" }`: the paths of each topic, without regard to case; an empty one turns the topic off, and a new name adds a topic |
| `git.commitTypes`, `git.branch` | 10 Conventional Commits types; `feat\|fix\|chore/<area>-<description>` | The form of a commit message and a branch name. `[]` and `""` turn the check off, for a project with its own form |
| `git.hooksPath` | `.githooks` | The only allowed value for `core.hooksPath` |
| `pentest.hosts`, `pentest.suffixes` | localhost, 127.0.0.1, [::1]; `.localhost` | Allowed pentest targets; never production |
| `pentest.reports`, `pentest.effort` | `docs/pentest`; `xhigh` | The only folder the pentest agent writes to; the agent's effort |
| `migrations.label` | `migration:contract` | The PR label without which a destructive SQL migration does not pass |

A skill from the plugin is written `devloop:<name>`, a project skill by its bare name from `.claude/skills/`.

## What is in the plugin

- `agents/`: `devloop:implementer`, `critic`, `reviewer-security`, `reviewer-arch`, `judge`, `planner`, `docs-critic`, `researcher` (internet, no files), `note-taker` (only your answers), `pentest`.
- `skills/`: `start` and `plan` (their `references/documents.md` and `references/planning.md` are the one text about a new project and about a branch plan, for the terminal too); `remember` (a note for the agents); `init` and `new-skill` (the format of a project skill is in `new-skill/references/format.md`); `security-privacy`, `quality-ops` and `code-quality`, general rules with standard IDs (OWASP API Top 10 2023, ASVS 5.0, GDPR and ZZPL, OWASP CI/CD Top 10, OpenSSF Scorecard, 12-Factor, WCAG 2.2), each with evals and `trigger.json`. The project's rules come first. `init/`: the mechanics of init and new-skill (copies and writing the config).
- `hooks/`: git-guard (every session, also without a config), memory-guard (the agents and subagents, not your own session) and pentest-guard (only `devloop:pentest`).
- `checks/`: `config.mjs` (the only reader of the config) and the checks `commits`, `actions-pinned`, `migrations`; init copies them into the project's `tools/checks/`, so they work in CI without the plugin.
- `githooks/`: `commit-msg`, `pre-commit`, `pre-push`; init copies them into the project's `.githooks/`.
- `ci/`: the GitHub workflows `devloop.yml` (pinned actions, commits, branch name) and `devloop-migrations.yml`; init copies them into `.github/workflows/` if you choose so.
- `pentest/`: wrappers for curl, ZAP and nuclei; each checks the target before a request.
- `plan/`: a project from zero, branch plans, open questions, the roadmap and the notes. `debate/`: the debate loop script. `terminal/`: the full-screen terminal (Ink). `bin/devloop.mjs`: the command; it runs the built files from `dist/`.

## Tests

```bash
npm test
```

Skill evals (`claude plugin eval`, they cost money) run on the skill's folder; the CLI rejects an `--eval-dir` inside `skills/`. Evals write files, so they need the tools from `allowed_tools` through `--allow-tools`; without it the model only describes the code. Every case also runs without the skill for comparison, so there are twice as many calls; `--case <name>` runs one case:

```bash
claude plugin eval ~/Documents/devloop/skills/security-privacy --allow-tools Write Edit Bash
```

Optimization of the descriptions (triggers) through skill-creator on `evals/trigger.json` has not been run yet.
