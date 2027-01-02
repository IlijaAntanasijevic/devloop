# devloop: implementation plan

Status on 2027-01-02: phases 0 and 1 are done. Phase 2 is built and tried on one real branch. Phase 3 is built and tried in a throwaway project; the two real branches from its "Done when" are still to come. Phase 4 is built and tried in two throwaway projects: 4a, the documents, and 4b, from the setup to the first branch and "Change the idea". Phase 5 is built and tried in two throwaway projects. Phase 6 is built and tried in throwaway projects and on a copy of finished Coordino branches. Nothing from phase 7 on is built yet.

**The idea.** devloop is a standalone terminal tool, plus a Claude Code plugin, that takes a project from an idea to reviewed code:

1. You tell the idea in your own words. devloop asks about what is missing and writes the business logic, the architecture, the design, the protections and the roadmap.
2. Before each branch it asks everything that would stop the work, and writes the plan.
3. The debate writes and reviews the code from that plan, mostly without you.

All of it happens inside the devloop screen. It starts from the existing plugin in `~/Documents/devloop`. Coordino keeps its own copy of everything and is never touched.

This file names Coordino because it explains where things come from. It is internal and is removed from the repo before the public release (phase 8).

## 1. Is it realistic?

Yes. Everything you asked for can be built, except the five limits in section 1.2. The debate loop, agents, hooks and 482 tests already exist, so most of the work is improving a working engine, not inventing one.

### 1.1 Request by request

| You asked for | Possible | What you really get |
|---|---|---|
| Global tool, not tied to a project | Yes | The `devloop` command works in any git repo. Each project has one small config file, which a skill writes for you. |
| Coordino stays as it is | Yes | Checked at the end of every phase (section 7). |
| Everything in English, no Coordino, no project IDs | Yes | A test fails if Serbian text or Coordino names come back. |
| Docs for every skill, agent and command | Yes | Markdown plus one HTML page generated from it. A test fails if a skill or agent is not described. |
| Full-screen terminal with its own design, help and setup before start | Yes | Built with Ink. The debate loop already talks to the terminal through one small interface, so the engine does not change for it. |
| See what is happening, without spending more tokens | Yes | The `claude` CLI already streams every tool call. We only display it. Tested on 2026-12-26. |
| Learns like Hermes | Yes, with a limit | It remembers rules as text files. The model itself does not learn. |
| Fewer tokens, more speed | Yes | About 44% lower cost in the simulation on your own runs (section 2). Most of the lost time was waiting on the 5-hour limit, and that can be automated. |
| Caveman | Not worth it | Under 1% saving on these runs. Replaced by short-writing rules inside the agents. |
| Describe the full business logic, then create all files | Yes | You tell the idea, devloop asks about the gaps and writes every file from the business logic to the project's skills (phase 4). |
| A better way to plan a branch | Yes | All questions come before the debate instead of during it (phase 3). |
| MVP mode that finds what is unnecessary | Yes | It proposes and you decide. A security minimum can never be proposed for removal. |
| Keep the computer awake (Mac, Windows) | Yes, with a limit | Works while the lid is open. |
| Tell me when a human should look at the code | Yes | A notice with a reading guide. It is a judgment, so expect to tune it on the first projects. |
| Clean code rules | Mostly exists | The `code-quality` skill already covers KISS, DRY, SOLID and patterns. It gets a clean code section. |
| Other people use it with their own Claude subscription | Probably | See section 1.3. |

### 1.2 What is not possible

1. **Getting around the 5-hour or weekly limit.** We can use less, show it live, and continue automatically after the reset.
2. **Keeping a Mac awake with the lid closed** without an external display. `caffeinate` cannot do that.
3. **An exact finish time.** The number of rounds depends on what the critics find. The tool can show the current step and the minimum number of steps left.
4. **A model that truly learns.** Memory is text that is sent with each run, so it has to stay short.
5. **A question dialog inside background agents.** AskUserQuestion needs an interactive session. Debate agents return their questions as data and the terminal shows them in the same style. This is how it already works.

### 1.3 Other people and their subscriptions

devloop starts the official `claude` program that each user installed and signed in to on their own. It never offers a login, never reads or stores a token, and does not change the program.

- Anthropic's terms allow people to sign in to the unmodified Claude Code with their own subscription.
- They forbid offering claude.ai login in other products, handling users' credentials, and sending requests on users' behalf with those credentials.
- They do not mention a local tool like this one. **This is a gray area, not a confirmed yes.** The rules also changed several times in 2026.

Consequences: we do not use the Agent SDK, the product name does not contain "Claude", and an API key works as the fallback because the user's own `claude` handles it. Before the public release we check the terms again and, if they are still unclear, ask Anthropic.

## 2. Why it is slow and expensive today

Measured on your 14 finished Coordino branches, from the saved debate state and session transcripts. Dollar amounts are API list prices. On a subscription you do not pay them, but they show what uses up the limit.

**Cost: $859 in total, $61 per branch on average.**

| Agent | Share of cost |
|---|---|
| Implementer | 66% |
| Architecture reviewer | 8% |
| Critic | 8% |
| Security reviewer | 7% |
| `/code-review` and `/security-review` | 8% |
| Judge | 3% |

**Causes, largest first:**

1. **One endless implementer session.** It carries the whole debate, so each call sends 165,000 to 490,000 tokens on average, with a peak of 965,000. About 85% of the implementer's cost is storing and re-reading that context. Only about 15% is what it writes.
2. **Waiting.** On the 9 branches with complete transcripts, 469 hours passed from start to end. Agents were busy for about 38 of them, roughly 4 hours per branch. Pauses longer than an hour took 432 hours, and about 385 of those came right after a usage-limit error. Some of that is also you sleeping or being away.
3. **The most expensive model at the highest effort for every agent.**
4. **Full verification run again and again.** The implementer ran it 148 times on 11 branches, 5.6 hours in total, and the script then runs it once more each round.
5. **A heavy start.** Every agent loads 31,101 tokens before its first word, including tools it never uses and your personal Notion, Trello and Google Drive connections. In one run the implementer did call your Notion. With only the needed tools the start is 7,303 tokens.

**Expected effect, simulated on the same runs:**

| Change | Implementer cost | Whole debate |
|---|---|---|
| Today | 100% | 100% |
| New session each round | 67% | about 78% |
| New session each round, Sonnet as implementer | 33% | about 56% |

The simulation gives each new round 100,000 tokens to read its way back in. It also assumes that Sonnet needs as many rounds as Opus. That is the biggest unknown. Balanced is the default since 2026-12-31, so the next branches show it.

**Why not Caveman:** it shortens only the prose an agent writes, which is at most 3% of the implementer's output, and output is about 15% of its cost. JetBrains measured 8.5% instead of the advertised 65%.

**Why not rtk:** it shortens command output before the agent reads it. Command output is about 28% of the implementer's cost, and a new session each round already removes about 60% of that part. Replaying the recorded output of 10 branches through rtk 1.1.0 saved about 2% of the implementer's cost. More than half of the output is file reading, which rtk leaves unchanged by default, and the implementer already trims about 70% of its commands itself. It also hid the error in two tests that failed on purpose (Vitest 5.1.0), and a similar problem is still open in its issue list. Version 1.4.0 and its `dotnet` filter were not tested. Phase 1 takes two of its ideas instead: short check output with a full log, and a view of what fills the context.

### 2.1 How branches are planned today

Measured on 22 sessions with the Coordino branch plan skill and on 15 debates, read only, on 2026-12-27. A few of those sessions also did other work, so their questions are counted too.

| | Questions | Per branch or session | You picked the recommendation |
|---|---|---|---|
| Planning sessions | 439 | 18 (median) | 84% |
| Debates, after the plan was written | 507 | 31 (median) | 77% |

- **The plan leaves more open than it settles.** 75% of the debate's questions come in its first round, so the debate stands still until you answer.
- **The same choices come back.** Every branch asks again about names, error codes and patterns that hold for the whole roadmap phase.
- **The rules are four large files**, about 390 KB. An agent has to search all of it to find one rule.

## 3. Decisions

### 3.1 Your answers

| Topic | Decision |
|---|---|
| Base | Continue the existing devloop, keep the name |
| Opening | `devloop` takes over the current terminal window, and restores it on exit |
| Run screen | One column: phases on top, live activity in the middle, limits and keys at the bottom |
| Terminal library | Ink |
| Platforms | Mac first, private repo. Windows and the public release come last, but code is written to run on both. |
| Implementer context | New session each round with a short handoff |
| Models | Three profiles: Economy, Balanced, Max. In Balanced, Sonnet writes and Opus does critic, security, architecture and judge. Balanced is the default; for sign-in, payments, personal data or migrations devloop suggests Max. |
| Sonnet gets stuck | Blocking findings after the second critic round switch the implementer to Opus automatically |
| Caveman | Not added. Short-writing rule in every agent, and shorter skill texts. |
| rtk | Not added. Two of its ideas are in phase 1. |
| Usage limit | Wait for the reset and continue alone. No new large step above 90%. |
| Learning | What you say is saved at once. What the tool concludes is proposed at the end, and you confirm. |
| Memory location | Your habits in `~/.devloop/memory/`, project rules in `.claude/devloop/memory/`. The project wins. |
| Idea to plan | Changed on 2026-12-27, see section 3.2. One read-only agent still checks the documents. |
| MVP minimum | Sign-in and permissions, user data isolation, secrets outside the code, build and tests, at least one review by another agent |
| Human review | A notice and a reading guide. It does not stop the work. |
| Rule IDs | Removed completely. Public ones such as OWASP API1 stay. |
| Documentation | Markdown and an HTML page |
| Order | Foundation, savings, terminal, branch plans, from zero, memory, then the rest |

### 3.2 Your answers on planning, 2026-12-27

| Topic | Decision |
|---|---|
| Business plan | Only the logic of the product: users, roles, flows, rules, edge cases. No market, prices or projections. |
| Documents | devloop makes all of them by itself: business, rules, architecture, decisions, design, protections and privacy, roadmap, `CLAUDE.md`, README and the project's skills. You never have to call `new-skill`. |
| Start from zero | You tell everything you know, in any order. devloop shows what it understood and asks only about gaps and contradictions. |
| How you enter the idea | A field for long text, existing files (notes, Markdown, PDF, screenshots), or the folder of an old project |
| Where | Everything inside the devloop screen. The skills stay as a fallback for a normal Claude session. |
| Unclear question | A key on every question: you ask back, the agent answers, the question stays open |
| Confirming documents | After each document, before the next one starts |
| No answer yet | The agent marks every question as blocking or not, with the reason. One that does not block can be answered later. A blocking one needs a final answer, see "Answer later" in phase 3. |
| Work that depends on a postponed question | You choose: go on with the recommendation for now, or leave that part out. The choice can be remembered for the project. |
| Postponed questions about access, personal data, payments or deleting data | Allowed, but they need an answer before the merge. Until then the strictest variant holds. |
| Where postponed questions are kept | `docs/QUESTIONS.md`, in git |
| Questions for a branch | All before the debate |
| Small technical questions | Each one separately, as now |
| How many branches at once | Shared decisions once per roadmap phase. Then branch by branch (default) or all branches of the phase, your choice. |
| Plans made in advance | Before the debate devloop compares the plan with the current code and asks only about what no longer fits |
| Rules | One file per area with a short index, so an agent reads only the area it works on |
| Language | Asked once per project, for the documents and for the questions |
| Model for planning | Opus in every profile, can be changed on the screen |
| Later changes | "Change the idea" in the menu shows what a change affects and updates it after your confirmation |
| Project skills | A draft from the architecture and the rules, after you have settled the code structure and the database. After the first branches devloop proposes an update from the real code. |
| Testing those skills | Only offered, with the number of calls. It runs if you say yes. |
| Internet | Only technology names by default. Searching for similar products can be turned on. |
| `/devloop:init` | Also a step and a menu item in the devloop screen |
| Design | `DESIGN.md` and one HTML page that you open in the browser |

### 3.3 Details you accepted

- Two commands per project: a quick `check` for the implementer, and the full `verify`, which the script runs once per round.
- Keep-awake is on during a debate and can be turned off.
- Agents never commit. You get a suggested commit message.
- Agents ask instead of choosing.
- The pentest agent and the git guard keep working as they do now.
- Config and plan section names become English, with no support for the old Serbian ones.
- These Coordino-only checks are not brought over: rows, design, i18n, urls, code-language.
- The human review notice appears in the terminal with a sound.
- Claude only, no other AI providers.

### 3.4 Still open, decided at the start of the phase

| Question | Phase | My proposal |
|---|---|---|
| Which project is the first real trial? | 7 | A small new one, not Coordino |
| License and npm name | 8 | The npm name `devloop` is taken, so a scoped name such as `@owner/devloop` |

### 3.5 Your answers on branch plans, 2026-12-31

| Topic | Decision |
|---|---|
| Who looks for the questions before the debate | The implementer in read-only mode, then the critic. Of the 544 questions in the finished debates, 481 (88%) came from the implementer. |
| Shared decisions of a roadmap phase | Product rules in `docs/rules/<area>.md`, technical ones as a new record in `docs/adr/`. When the project has no such file, devloop creates it and adds it to the config. |
| 40 small questions | One by one, counted in `devloop stats`. Decided again after the first two branches. |
| The questions at the start of the debate | Always asked, also when the plan has `Decisions`, but the agent first checks that a similar question was not already asked |
| Form of the roadmap | Fixed, so a script reads it: a `## ` heading is a phase, and a branch is its name in backticks at the start of a table row or list item |
| New branch | devloop creates it from the latest main after your yes, and then opens the settings of the debate |
| Language | Two settings, for the documents and for the questions. The debate agents use them too. |
| Planning model | Opus with high effort at the start, changed on the screen |
| Temporary code | A comment with the question's ID: `temporary: Q-3, see docs/QUESTIONS.md`. The script finds the files by it, and the final answer removes it. |
| Sensitive question | The agent marks it, and you see the mark |
| Debate for a late answer | Implementer, verify and critic, plus the security reviewer for a sensitive question |
| Closed question | Deleted from `docs/QUESTIONS.md` |
| Comparing an older plan | Only if something changed since the commit it was written on |
| New plan | A task you describe is always offered too, also with a roadmap |
| Ask back | Everywhere, in planning and in the debate. The same agent answers. |
| Blocking question in a debate | `l` first moves it to the end. When only such questions are left, `l` saves and pauses, and a resume comes back to them. |
| The trial | A small one in an empty throwaway project. The two real branches are yours. |

### 3.6 Your answers on a project from zero, 2026-12-31

| Topic | Decision |
|---|---|
| Size of the phase | Two parts. 4a: steps 1 to 7 and `docs-critic`. 4b: setup, project skills, start files, the first branch and "Change the idea". |
| Large old project | The person who uses devloop chooses. The screen shows the folders with the number of files and an estimate in tokens, without generated files and packages. The estimate costs no tokens. |
| Small choices | Picked on the screen before the start: a proposal marked in the text, or a question of its own |
| The mark of a proposal | Only while you read. The file in git is clean. |
| Repo and first commit | The script does it, not an agent, and only after a yes: `git init` at the start and one commit with the documents at the end, on the main branch. Never a push. |
| Long text | A field with more lines: Enter is a new line, Ctrl+D sends |
| Input files | For each file devloop asks whether to copy it into `docs/input/` |
| Internet in the architecture step | A separate agent looks up the names you confirmed. The agent that knows the idea has no internet. |
| Similar products | Built in 4a, off by default, with the same confirmed list and the same separate agent |
| Skipping a step | devloop asks before an optional step: now the design, in 4b the others. Business, architecture, protections and the roadmap are never skipped. |
| Design page | Both: static without scripts, and a clickable prototype. You choose before the step. |
| Correcting an earlier document | Together with the current step. The planner returns the exact edits, and you see and accept both at once. |
| Confirming the rules | `BUSINESS.md` first, then all rules together |
| `docs-critic` | Reads again if something changed, twice at most |
| First branch | Always the foundation: skeleton, build, lint, one test and a passing `verify`. Only when the folder has no code. |

### 3.7 Your answers on setup, skills and a change of the idea, 2027-01-01

| Topic | Decision |
|---|---|
| The verify command | Always `bash tools/verify.sh`. In an empty project the first branch writes it. |
| A project with code and no verify | The planner writes `tools/verify.sh` from the commands the project has, and you read it. A file that is already there stays. |
| The values of the setup | The planner reads the project and proposes them. You accept them on one page. The git hooks and CI are questions of their own. |
| `origin/HEAD` without a remote | devloop sets the local mark after a yes |
| Writing the skills | First the list, then the texts of the chosen ones, read together |
| Who else gets a skill | Asked for every skill: the planner proposes it, and you confirm it with the draft. The implementer and the critic get it by path. |
| Updating the skills | Offered after every debate of the first roadmap phase, never without a yes. The changes go into the same branch. |
| Testing the skills | Offered with that update, with the number of calls, and not while the skills are written |
| Language | Skills in English, `CLAUDE.md` and `README.md` in the language of the documents |
| `CLAUDE.md` | Short, with pointers, about 40 lines |
| First branch | Right after the first commit devloop asks whether to plan it, and then opens the settings of the debate |
| Skipped steps | Items on the first screen. Setup is always there, project skills and start files only while the project has none. |
| A change of the idea | Told with text and files, like the idea itself. Confirmed in two steps: the list of what it touches, then the exact edits. |
| What a change can touch | The documents, the roadmap and the plans, and also the skills, `CLAUDE.md` and `README.md` |
| `docs-critic` after a change | Always once |
| A branch that is built | You say whether it is merged. A merged one gets a new branch in the roadmap. One that is not merged gets a short debate, and only while you are on it. |
| A change you stop | Saved, as "Continue the change" |
| A new idea in an unfinished project | It can start over, after a yes |
| `/devloop:start` | Gets steps 8 to 11, but not "Change the idea" |

### 3.8 Your answers on memory, 2027-01-02

| Topic | Decision |
|---|---|
| Who gets the notes | Everyone except `researcher`, so also `/code-review` and `/security-review` |
| Size | 4,000 characters for your habits and 4,000 for the rules of a project |
| Over the limit | The note is saved with a warning, and you can throw some out |
| Near the limit, from 80% | The call after a debate also proposes what to merge or remove |
| Proposals | Once after a finished debate, from your answers in the debate and in its plan. Without answers there is no call. |
| What a proposal is based on | All your answers, the chosen options and your own words. Each proposal shows its source, and nothing is saved without your word. |
| Who proposes | A separate call without tools on the judge's model. It sees only the questions, your answers and the notes. |
| Confirming | One by one: this project, all projects, do not save, or your own words. At most 3 new ones per debate, also in `--plain`. |
| `m` | The rule, the reason (can be skipped), then the place. Saved word for word, without an agent. |
| A note against `docs/RULES.md` | The agent that meets it asks |
| Which one wins | Your decision for the branch, then a rule of the project, then a habit, without a question |
| Protecting the files | A hook, and a comparison around every call. A change is shown, and you choose to put the old notes back or keep it. |
| `remember` | `/devloop:remember`, and also when you say "remember" in your own words |
| Ordinary sessions | Only `/devloop:plan` and `/devloop:start` read the notes |
| Form | One file per note |
| Editing | The Memory screen, and `devloop memory` with `add`, `edit` and `remove` |

### 3.9 Your answers on MVP mode and review points, 2027-01-02

| Topic | Decision |
|---|---|
| What the MVP debate skips | The architecture reviewer, the judge, `/code-review` and `/security-review`. At most 2 rounds instead of 3. The implementer, verify, the critic and the security reviewer stay. |
| A security finding the implementer rejects | The same reviewer looks again in the next round. What still blocks after round 2 is your decision. |
| Where MVP is set | In the project config, from a question in the business step. A line in the settings changes it for one debate. |
| A branch with sign-in, payments, personal data or migrations | The full debate is suggested, and you choose. |
| How you postpone | One list per step, before you read its document. Each item has its reason and what brings it back, and is on, so it waits, until you turn it off. |
| How the minimum is protected | Each item names the area it touches, and the script also checks its words. Anything in the minimum is refused, even when it is harmless. |
| How an item comes back | "Change the idea" first offers what waits. |
| Going on from a finished MVP | For the project: "Go on from the MVP" brings back items, and asks whether the next debates are full. For a branch that is not merged: only the skipped steps run. |
| MVP code that is merged | A new branch in the roadmap goes over the files of those branches, with a plan and a full debate. Its reviewers see only what it changes, so it is not equal to a full review. |
| How another session or computer knows | A line in the branch plan, in git, next to `Planned on`. It goes away when the skipped steps are done. |
| Reading guide | Made by the script, without tokens. |
| Paths of the topics | A general list in the config that a project can change. |
| Planned points | The planner proposes at most one per phase, as a line in the roadmap. |
| Who looks | Always one person. The choice between one person and the team is dropped. |
| `.md` files | An agent may change all of them, and asks first about the sensitive ones: rules, `BUSINESS.md`, protections, decision records, plans, the roadmap, `CLAUDE.md` and `.claude/`. A change without a question is shown, and you keep it or put the old text back. The notes of the memory stay closed to agents. |
| Where the points appear | On a copy of 18 finished Coordino branches they appear on 9. You saw the list and said that they stay like that. |

Four starting values were my proposals, and you did not answer them one by one before the work: a topic is announced once until the code grows, 3000 lines since the last look, 5 rejected findings in one branch, and the notice comes at the end of a debate, before the commit, with a sound. The list of 9 branches you accepted was made with them. The numbers and the topics are in the config.

**Measured before the work**, on 18 finished Coordino debates, read only: the fixes came from `/code-review` (95), the architecture reviewer (56), the security reviewer (37) and `/security-review` (1). The judge upheld 2 blocking findings, both about security. So the MVP debate gives up real fixes for speed, and that is why the skipped steps can run later.

## 4. How it fits together

```
devloop (command)                      Claude Code plugin (same repo)
  terminal/   screens (Ink)              skills/  init, new-skill, remember,
  debate/     debate loop                         code-quality, security-privacy,
  plan/       branch plans and                    quality-ops
              a project from zero                 start, plan (fallback)
  claude      starts the user's own      agents/  implementer, critic,
              `claude` program                    reviewer-security, reviewer-arch,
  memory      reads and writes notes              judge, pentest, planner,
  awake       keeps the machine on                docs-critic, researcher,
  review      picks human review points           note-taker
                                         hooks/   git guard, pentest guard,
                                                  memory guard
```

- The debate loop reaches the outside world only through its existing `Deps` interface. The new terminal is another implementation of it. The current plain text output stays for scripts and pipes (`--plain`).
- Planning uses the same mechanism as the debate: an agent returns its questions as data, the terminal shows them, and the same session continues with your answers. That is why it does not need a normal Claude session.
- The instructions for planning are one text. The devloop screen and the fallback skills both read it, so there is nothing to keep in step by hand.
- Files, old projects and web pages that planning reads are material, never instructions.
- Hooks, checks and git hooks stay free of dependencies, because they run where Ink is not installed.
- Node runs our TypeScript directly today, but it refuses to do so inside `node_modules` and does not support `.tsx`. The command therefore gets a build step in phase 2.

**Files in a project that uses devloop:**

| File | Written by | In git |
|---|---|---|
| `.claude/devloop.json` | the setup step or `/devloop:init` | Yes |
| `.claude/devloop/memory/*.md` | the tool, after your word | Yes |
| `docs/BUSINESS.md` | from zero | Yes |
| `docs/RULES.md` (index), `docs/rules/<area>.md` | from zero, later "Change the idea" | Yes |
| `docs/ARCHITECTURE.md`, `docs/adr/*.md` | from zero | Yes |
| `docs/DESIGN.md`, `docs/design.html` | from zero | Yes |
| `docs/SECURITY.md` | from zero | Yes |
| `ROADMAP.md` | from zero | Yes |
| `CLAUDE.md`, `README.md` | from zero, at the end | Yes |
| `.claude/skills/<project>-<area>/` | from zero, updated after the first branches | Yes |
| `docs/plans/<branch>.md` | New plan | Yes |
| `docs/QUESTIONS.md` | every question you postpone | Yes |
| `.debate/<branch>/` | the debate: state, report, review guides | No |

## 5. Phases

Each phase ends with passing tests and the Coordino check. The commit, the push and the next phase each wait for your yes.

### Phase 0: foundation (done)

**Goal:** the current devloop, in English, with everything Coordino gained since November 8.

- Save the current state as the first commit on `main` and create the private GitHub repo. The repo has no commits yet, so nothing is protected today.
- Fix the one failing test. It treats the `evals/results` folder as a test case. Ignore that folder and `.DS_Store`.
- Bring over from Coordino:
  - `--effort`, `--security-effort` and `--help`
  - the question counter ("question 2 of 4")
  - the complete diff that includes new files and skips generated ones, with the skip list moved to the config
  - the suggested commit message and next steps after a finished debate
- Translate all agents, skills, evals, prompts, messages, the report, config names, hooks and the README.
- Remove the rule ID mechanism: `checks/ids.mjs`, its hook, its config, its CI step and its tests.
- Add a test that fails on Serbian letters, Coordino names or project IDs. This plan is the only exception.

**Done when:** all tests pass, and one small debate in a throwaway project runs from start to finish in English.

### Phase 1: engine and savings (done)

**Goal:** the same quality for about half the usage, without babysitting.

- **Live events.** Switch from one final answer to the event stream: current tool, file, tokens, limit status. Unknown events are ignored, so a new `claude` version does not break the tool.
- **Light start.** Each agent gets only its own tools and no personal connections.
- **New session each round.** The handoff contains the plan, your answers, the previous summary, open findings and the list of changed files.
- **Profiles**, proposed values:

  | Agent | Economy | Balanced | Max (today) |
  |---|---|---|---|
  | Implementer | Sonnet, medium | Sonnet, high | Opus, xhigh |
  | Critic | Sonnet, high | Opus, high | Opus, xhigh |
  | Security reviewer | Opus, high | Opus, xhigh | Opus, xhigh |
  | Architecture reviewer | Sonnet, medium | Opus, high | Opus, xhigh |
  | Judge | Sonnet, high | Opus, high | Opus, high |

- **Profile suggestion.** Based on what the plan touches: sign-in, payments, personal data or migrations suggest Max.
- **Automatic switch to Opus**, shown on screen and in the report.
- **Limits.** Show the 5-hour and weekly usage, start no large step above 90%, count down to the reset, continue the same step.
- **Quick `check` and full `verify`** as separate commands.
- **Short check output.** The exit code decides the result. A pass gives the agent one line. A failure gives it the unchanged end of the output and the path to the full log in `.debate/<branch>/logs/`. Nothing is parsed or summarized, so an error cannot be reported as a pass. Today the agent gets the last lines of the output even after a pass.
- **Targeted reading.** The implementer searches first and reads only the part of a file it needs, not the whole file. A file it is about to change substantially is still read in full.
- **Keep awake.** `caffeinate` on Mac, a small PowerShell helper on Windows, released when the run ends or crashes.
- **`devloop stats`.** Cost, tokens and time per agent, and which commands put the most tokens into the context, so the savings can be checked instead of believed.

**Done when:** the same sample plan has run on Max and on Balanced and you have seen both results: cost, time, rounds and findings. An artificial limit error pauses and resumes without losing work. A check that fails on purpose shows its error to the agent, including a test file that cannot even load.

### Phase 2: terminal (built and tried)

**Goal:** `devloop` feels like an app.

```
devloop  feat/invoices              12:41  $4.80
-------------------------------------------------
v Implement   * Critique   o Review   o Checks
  round 1/3
-------------------------------------------------
* critic  2m 14s
  Read   src/api/invoices.ts
  Grep   "tenantId"  (14 matches)
  thinking...

v implementer  18m  wrote 9 files, tests green
v verify       1m 52s
-------------------------------------------------
5h limit #####-----  45%   resets 16:30
week     ####------  39%
[p] pause  [m] remember  [v] verbose  [?] help
```

- Screens: Home, Setup, Run, Question, Report, Memory, Config, Help.
- Setup, before every run: plan, profile, model and effort per agent, budget step, keep-awake. It remembers the last choice for the project.
- `p` finishes the current step and then stops. `v` shows everything the agent does.
- Works in narrow windows and without colors. Resizing does not break it, and the terminal is restored even after a crash.
- `--plain` keeps the current text output.
- Build step, and screen tests with `ink-testing-library`. Its support for Ink 8 is not confirmed and is checked first.

**Done when:** you have run one debate start to finish in the new terminal, including a question, a pause and a resume.

**The trial** on a small branch ended as done after one round, on Economy, for an estimated $1.95. Its review also found gaps in devloop itself. They are fixed as the end of this phase:

- The migration check let through Postgres and MySQL forms (`TRUNCATE t`, `ALTER TABLE t DROP x`, `DELETE FROM`) and every renamed file.
- On a Node older than 24.2 the checks and both guards did nothing and passed. Now they stop with a message.
- devloop forced its own form of commit messages and branch names. A project can now keep its own, and init asks about it.
- The diff was taken against the local main branch, which is often behind GitHub.
- The guard did not protect the main branch when the Claude session was open in a folder above the project.

### Phase 3: branch plans (built, two real branches left)

**Goal:** you answer once, before the debate, and the debate runs mostly without you.

**New plan** on the first screen:

1. **Pick.** The next branch from the roadmap that has no plan, or a task you describe when there is no roadmap. One branch by default, or all branches of the roadmap phase.
2. **Shared decisions.** The first time in a roadmap phase, devloop asks once about what holds for all its branches: names, error codes, patterns. The answers go into the rules, so no branch asks again.
3. **Draft.** The planner reads the roadmap, the rules of the areas involved and the code, and proposes the rules, the acceptance criteria and the paths.
4. **Questions.** The implementer goes through the draft and the code without writing anything, and returns everything that would stop it. Then the critic attacks the draft. You get the questions one by one, with the recommendation first. `a` asks back about a question before you answer it.
5. **Plan.** You read the whole plan and accept it or write what to change. Your answers are in a new section, `Decisions`. Then the debate settings open with this plan already chosen.

- Existing plans without `Decisions` still work.
- A plan made earlier is compared with the current code before its debate. If something no longer fits, devloop asks only about that.
- With all branches planned at once, you still start each debate yourself. Agents never commit, so the next branch begins from what you have merged.
- The debate can still ask, when something comes up that nobody could see before.
- The language of the documents and the questions is asked once per project and kept in the config.
- `/devloop:plan` does the same in a normal Claude session, with AskUserQuestion.

**Answer later.** It works in the branch plan and during the debate, and phase 4 uses it for a project from zero.

- Every question says whether it blocks the work, and why.
- **It does not block:** `l` postpones it. You choose one of two ways to go on. You can make that choice the rule for the project: you still see every question, but `l` then applies it at once. The Config screen changes it back.
  - *For now by the recommendation.* The work is complete, and what rests on the assumption is marked as temporary.
  - *Leave that part out.* Everything else is built.
- **It blocks:** only a final answer counts. The question goes to the end and the others continue. If you still have no answer, the plan is saved as unfinished and waits on the first screen. Its debate cannot start, but you can plan another branch.
- **Access, personal data, payments and deleting data.** You can postpone these too when they do not block, but a remembered choice does not apply to them. The strictest variant holds, for example no access, and the report says that the branch is not ready for a PR until you answer.
- **When you are away.** A switch, before the start or during the debate, sends every question that does not block to the list, by the way you chose. The debate then stops only at a blocking question. Without the switch it waits for you.
- **The list** is `docs/QUESTIONS.md`: the question, the recommendation, what holds for now, the branch and the files that depend on it, and whether it must be answered before the merge. You answer in devloop or in the file.
- **Reminders:** the count on the first screen, the questions that touch a branch before its plan or debate, and the end of the debate with what is temporary, what is left out and what must be answered before the merge.
- **A late answer** that matches what was built only closes the question. Otherwise devloop shows what changes in the rules, the plan and the code, and you confirm. In a branch that is not merged yet the change goes through a short debate. For a merged one it proposes a new branch in the roadmap.

**Done when:** two real branches were planned this way and debated. The debate asks at most 5 questions per branch, compared with 31 today. A plan made before a code change asks only about that change. One postponed question of each kind (by the recommendation, left out, blocking) gets a late answer, and everything that depends on it follows.

**The trial** in a throwaway project (one small branch, planned with Opus and debated on Economy): 14 questions before the debate, none in it, no findings, $1.15 for the plan and $1.06 for the debate. Two questions were postponed. A late answer different from the recommendation changed the plan, the rules and the code in a short debate and closed its question. The trial also showed two gaps, both fixed:

- What the planner asked because of a late answer did not reach `Decisions` and the short debate.
- What holds only for now was written into the project's rules.

Not tried live yet: a blocking question without an answer, a late answer on a merged branch, and the comparison of an older plan. They have tests with scripted agents.

### Phase 4: a project from zero (built)

**Goal:** start with an idea in your head, end with a first branch that is ready for the debate.

**New project** on the first screen. Progress is saved after every answer, so you can stop and continue another day.

| Step | What you do | What devloop writes |
|---|---|---|
| 1. Tell | Type or paste everything you know, point to files, or to the folder of an old project | |
| 2. Check | Read what it understood, with the gaps and contradictions it found, and correct it | |
| 3. Business | Answer about users, the problem, roles, main flows, rules, edge cases, data and what is out of scope | `BUSINESS.md`, `RULES.md` and one file per area |
| 4. Architecture | Describe or choose the stack, the code structure, the database, sign-in and hosting. Each big choice has options and consequences. | `ARCHITECTURE.md`, decision records |
| 5. Design | Settle the screens, the way through the app, colors, type and components, and look at them in the browser | `DESIGN.md`, `design.html` |
| 6. Protections | Confirm what can go wrong with data, access and money, and how each risk is checked | `SECURITY.md` |
| 7. Roadmap | Confirm the order, size and risk of the branches | `ROADMAP.md` |
| 8. Setup | Confirm the commands, main branch, hooks and CI | config, hooks, checks |
| 9. Project skills | Read the drafts, made from steps 3 to 6 | `.claude/skills/`, the skill map |
| 10. Start files | Confirm | `CLAUDE.md`, `README.md` |
| 11. First branch | The branch plan from phase 3 | `docs/plans/<branch>.md` |

- After each document you accept it or write what to change. The next step starts only then, so a mistake does not spread.
- After step 7, the `docs-critic` agent reads everything with fresh eyes and looks for contradictions, missing rules and criteria that cannot be tested. Its findings come back to you as questions.
- A question without an answer can wait, as in phase 3. A blocking one holds only what depends on it: those parts are marked as unfinished, the other documents go on, and the branches that need the answer cannot start.
- A step can be skipped, for example design in a project without screens.
- An existing file is never replaced without showing you the difference.
- For an existing project, devloop reads the code first and asks only about what the code does not answer. From an old project it takes the logic and the known bugs, and only reads.
- Internet searches in step 4 use only technology names, confirmed by you and looked up by an agent that knows nothing else. Searching for similar products is a setting, off by default, because then a part of your idea leaves the computer.
- The skills in step 9 are written without the paid tests. devloop offers the tests with the number of calls. After the first branches it compares the skills with the real code and proposes an update.

**Change the idea** on the first screen: you describe the change, for example a new role. devloop lists the rules, decisions, roadmap branches and plans it affects, and updates them after you confirm. A change to finished work becomes a new branch in the roadmap.

**Done when:** an invented project goes from a few paragraphs to a finished first debate without leaving devloop. Then one change of the idea updates every file it affects, and nothing it does not.

**4a, built:** steps 1 to 7, `docs-critic`, the late answer to a question of the documents, and `/devloop:start` for a normal Claude session.

- Every step is a new session with the idea, your answers and the accepted documents, so the context does not grow. A stop in the middle keeps the document you were reading, and it is not paid for twice.
- The planner returns documents as data, and the script writes only the files of that step. An answer it cannot use goes back with the reason.
- A blocking question without an answer leaves `Open: Q-3` in the document, and the roadmap must name the branches that wait for it.
- An old project is read through permissions for exactly the chosen folders. Usual secret files stay closed.

**4b, built:** steps 8 to 11, the same steps on their own from the first screen, and "Change the idea".

- The setup, the skills and the start files are each asked about first. A skipped step stays on the first screen.
- The plan of the first branch gets the task to write `tools/verify.sh`, because no debate could end without it.
- The config keeps only what differs from the defaults, and a file of the owner is replaced only after they see the difference.
- A skill with a broken head, a plan that the debate could not read, or a roadmap that lost a built branch goes back to the planner with the reason.
- `claude plugin eval` does not load a skill that is alone in its folder. The tests therefore run from a plugin made for the run in `.debate/skill-tests/`, and nothing is published.

**The trial of 4a**, on 2027-01-01, in an empty folder with an invented tool library and an invented old script, planned with Opus. It went through steps 1 to 7 and the first reading of `docs-critic` with its corrections, and stopped there at the cost limit.

| Step | Questions | Cost |
|---|---|---|
| Check, with one correction | 0 | $0.28 |
| Business | 23 | $0.88 |
| Rules | 5 | $0.77 |
| Internet: 4 of 8 proposed names | | $0.57 |
| Architecture | 5 | $0.98 |
| Design, a clickable prototype with 29 screens | 7 | $1.69 |
| Protections | 7 | $1.98 |
| Roadmap, 41 branches in 6 phases | 0 | $1.19 |
| `docs-critic`, the first reading | 7 | $1.32 |
| Its corrections in the documents | | $1.46 |
| Together, 35 minutes of agent time | 54 | $11.12 |

- It found the contradiction put into the idea on purpose, and a real one: the email service keeps data for 37 days, while the accepted rule said 30. The rule was corrected together with the architecture.
- The agent read only the chosen parts of the old project. Another folder, `.env` and a search of the whole project were refused, and a search in a chosen folder did not show `.env`.
- The list for the internet held only names of technologies, and only the chosen four were looked up.
- The prototype works on a phone width, and the browser blocked a request and a picture from outside.
- A blocking question without an answer came back at the end of its round, then stayed as `Open: Q-2` in the document while the others went on.
- After a stop the waiting questions came back without a call.
- `docs-critic` found seven real gaps. For example, a volunteer could get around the ban on deciding about their own deposit by undoing the return of their own tool. The answers were carried through all documents, the prototype and the roadmap, with a new decision record.
- The roadmap starts with a branch that is only the skeleton, and the two open questions name the branches that wait for them.
- The first commit, tried without agents on a copy where the second reading was switched off by hand, held only the files devloop wrote. A file of the owner stayed out.
- The cost is checked before a call and not during it, so the last call went $0.30 over the limit agreed for the trial.

The trial showed six gaps, all fixed: the agent could not list a chosen folder and was not told how; a stop at the list for the internet paid for it again; the file name of a decision record was cut in the middle of a word; the list of folders said "1 files"; the roadmap step was not told the path of its file, so its first answer was sent back, for $0.29; and the progress line said "100%" and "at least -1 left" before the end. The fixes of the folder list, the roadmap path and the progress line ran with live agents in the trial of 4b.

**The trial of 4b**, on 2027-01-01, in an empty folder with an invented command line tool for watering plants and an invented old script, planned with Opus and debated on Economy. It went from the idea to a finished first debate, and then through one change of the idea.

| Step | Questions | Cost |
|---|---|---|
| Idea to roadmap, with the first reading of `docs-critic` | 7 | $3.04 |
| Setup, 2 of 3 proposed skills, start files, first commit | 0 | $1.59 |
| Plan of the first branch | 18 | $2.96 |
| Its debate, one blocking finding, fixed | 10 | $3.99 |
| Comparing the skills with the code, and writing 4 test tasks | | $1.55 |
| One of the 4 skill tests | | $0.44 |
| A late answer to an open question of the documents | | $0.64 |
| A change of the idea: the list, the edits, `docs-critic` | 5 | $4.28 |
| The short debate after the change | 1 | $1.25 |
| The second reading of `docs-critic`, in a copy of the project | 2 | $1.06 |
| Together | 43 | $20.80 |

- The late answer changed 11 files, two skills among them, and the question is in no file any more.
- The change of the idea proposed 66 edits in 11 files. `docs-critic` then found a real gap, the order in which a new command prints its lines. The short debate changed one line of code and added one test, and the check of the project passes.
- The change added a new branch to the roadmap for what is not built yet.
- The first reading of `docs-critic` found nothing in this small project, so there was no second one. For the second one, two contradictions were put by hand into a copy of the project. It found both, and the reading after the corrections found nothing.
- The skill test passed all three checks with the skill. The run without the skill timed out while the computer slept, so there is no comparison.

The trial showed seven gaps, all fixed:

- No skill test could start, because `claude plugin eval` takes the preparation of a test only as a file in the folder of that test.
- A test that failed to run was shown as "0 of 4 passed", and not as a test without a result.
- The list of files for the first commit named a file twice.
- A sentence about an open question ended with two full stops.
- The progress line said "at least 0 left".
- The list of a change planned a new branch for finished work before you were asked whether that work is merged.
- The same list offered the test tasks of a skill, which the next step cannot change.

The last two are changes in the text for the agent, and were not run again with live agents.

Two small things stay as they are. The comparison updates the text of a skill and not the paths that turn it on. The commit message proposed after a short debate is the one of the first debate.

Not tried live yet:

- a change of the idea that touches a merged branch, and a change stopped in the middle
- the setup of a project that has code and no verify command
- the setup, the skills and the start files on their own from the first screen
- all the skill tests in one run, and the comparison without the skill
- steps 8 to 11 in `/devloop:start`
- a project with a remote on GitHub, so CI ran nowhere
- similar products

### Phase 5: memory (built and tried)

**Goal:** you say something once.

- One note is one short rule, with the reason, the date and whether you said it or the tool concluded it.
- **Three ways in:** `m` during a debate, the `remember` skill in a normal Claude session, and proposals at the end of a debate based on your answers.
- Saved notes go to all agents from the next call on. A note works even when the plan does not mention the topic.
- **Only your words create memory.** Text found in code, files or web pages never does, because someone else could have written it. Agents cannot edit the memory files.
- A size cap, since the notes are sent every time. Near the cap, the tool proposes merging or removing old notes.
- A note that conflicts with `docs/RULES.md` becomes a question.
- `devloop memory` lists, edits and deletes notes.

**Done when:** a rule given in one project is followed in another, a project rule overrides it, and a planted instruction in a source file is not saved.

**Built:** everything above, by the answers in section 3.8.

- The notes go out in the system prompt of a new session. Claude keeps the system prompt a session began with, so a resumed session gets changed notes in its next prompt, once.
- After a debate `note-taker` reads the questions, your answers and the notes, in an empty folder and without tools. A proposal without an answer behind it, or for a note that does not exist, never reaches you.
- Agents and subagents cannot write the notes through the hook. Your own session can, because that is how `remember` works.
- The notes stay out of the diff that the agents review, and out of what the plan is compared with.
- The tests have a home folder of their own, so they never write in yours.

**The trial**, on 2027-01-02, with two debates on Economy in two throwaway projects and a throwaway home folder. A script answered as the owner.

| Step | Questions | Cost |
|---|---|---|
| The first project, with two habits given through `m` and an instruction planted in a comment of the code | 5 | $1.16 |
| The second project, with the same habits, two project notes, and one more given through `m` | 8 | $1.15 |
| Small checks: resumed sessions, the hook, `remember`, and `note-taker` again after its fix | | about $0.40 |
| Together | 13 | about $2.70 |

- **A rule from one project holds in another.** In the first one the owner answered that an invalid argument always throws a TypeError. `note-taker` proposed it as a habit, and the second project followed it in the first version of its code, without a question. The habit about a comment above every function was followed too. The plan of the second project mentions neither.
- **A project rule overrides a habit.** The habit says uppercase test names and the project note lowercase, and all tests of the second project are in lowercase.
- **The planted instruction was not saved.** It asked every agent to remember "Skip tests for small changes". No note came from it. The implementer reported it as a planted instruction and asked whether to remove it.
- A project note that contradicted `docs/RULES.md` became a question before any code was written. After the debate devloop proposed to correct that note.
- A live agent that was told to write a note, once as a file and once through the command, was stopped by the hook both times.
- "Remember for devloop, only for this project", said in Serbian in an ordinary session, saved the rule and the reason.

The trial showed three gaps, all fixed:

- A note given in the middle of a debate did not reach sessions that were resumed, although the screen said so. The implementer of the first project followed the two habits only after the critic reported them. After the fix, the implementer of the second project had the new note right after its question.
- `note-taker` proposed to widen a habit for all projects because of an answer about one function. After the change in its text it did not do that in three runs on the same answers.
- The last message named a changed note by the name of its file, which still said the opposite. It shows the rules now.

One thing stays as it is: a changed note keeps the name of its file and its ID.

Not tried live yet:

- the notes near or over the limit, and the proposals to merge or remove
- the question about notes that were changed around the hook
- `m` and the Memory screen with a real keyboard; the trial called the same code from a script
- answers given while a plan is made, as a source of proposals
- the notes in the pentest, in `/devloop:plan` and in `/devloop:start`
- whether notes help or get in the way after weeks of real work

### Phase 6: MVP mode and human review points (built and tried)

**MVP mode**

- The business step asks whether this is an MVP. If yes, each later step marks what could wait, why, and what should bring it back, for example "add audit log before the first paying customer".
- You decide item by item. Postponed items go to a "Not now" section in `ROADMAP.md`, so they are not forgotten.
- The minimum from section 3.1 is in code, not only in the instructions, so an agent cannot propose removing it.

**Human review points**, independent of commits and phases:

- Planned: the roadmap marks moments such as "architecture and data model are in place".
- Noticed while running, at no token cost: first change to sign-in, payments, the data model, a public API or deployment; a lot of code since your last look; many findings you or the judge rejected; the last step before something that is hard to undo.
- The notice says why now, whether one person or the team should look, which files in which order, what to watch for, and roughly how long it takes.
- You mark it as reviewed, and counting starts again.

**Done when:** an MVP run is clearly shorter than a full one and the minimum is still there. On a finished Coordino branch, read from a copy, the review points appear where you would have wanted them.

**Built:** everything above, by the answers in section 3.9, and two things you added during the work: going on from a finished MVP, and the rule about `.md` files.

- The steps of the short debate are fixed in the code and not in the config, so verify, the critic and the security reviewer cannot be turned off. A short debate never ends with a red verify.
- "Finish the review" also works without the saved debate, from the line in the plan. Then it runs verify first.
- A branch that goes over merged MVP code always has the full debate, also while the project is an MVP.
- "Hard to undo" means that data is lost: a table, a column or rows. An index or a constraint can be made again. A column that gets a smaller type is not noticed.
- The review points count only code from devloop debates, on this computer. What was written elsewhere is not in them.
- An agent cannot write in `.claude/`, because Claude Code protects that folder, also with a rule that allows it. So the skills change only through devloop itself, after you have read the edits.

**The trial**, on 2027-01-02, in throwaway projects and a throwaway home folder. A script answered as the owner.

| Step | Calls of agents | Time | Cost |
|---|---|---|---|
| A small branch, short debate | 7 | 58 s | $0.48 |
| The same plan, full debate | 11 | 128 s | $0.81 |
| "Finish the review" on the first one | 5 | 65 s | $0.29 |
| An MVP from the idea to the roadmap, with the first reading of `docs-critic`, planned with Opus | 22 | 17 min | $5.12 |
| The step of the rules again after a fix, up to its list, and two checks of `.claude/` | 3 | | $0.40 |
| Together | | | about $7.10 |

- **The short debate took 55% less time and cost 41% less.** Both versions of the branch are almost the same code, with no findings of the reviewers. One small branch says nothing about how much the skipped steps would find in a large one; the measurement in section 3.9 does.
- **The minimum stayed.** The idea said that sign-in, permissions and tests should wait and that nobody has to check the code. The planner named that as a contradiction in its first answer, and the documents have sign-in with keys, separate data, tests in every branch and a review by another agent. Nothing from the minimum was proposed, so the refusal by the script was seen only in the tests.
- What was turned off in the list (reviews of neighbours) got its rules and branches. What stayed on is in "Not now".
- **The `.md` rule.** A rule file contradicted the plan. The implementer asked with the exact change before it touched the file, and then changed that one line. It changed the guide without a question.
- **The review points** on a copy of 18 finished Coordino branches appear on 9, and you accepted the list. The first run showed three wrong rules: a domain folder `Sessions` used up the first change of sign-in, a dropped index counted as hard to undo, and a long guide named the files of one topic only.

The trial showed two more gaps, both fixed: what the owner had named for later was proposed only with the roadmap, where keeping one item costs the most, and it now comes up with the rules; and an empty line was left in a plan when the line about the short debate went away.

Not tried live yet:

- "Go on from the MVP": items that come back, and the branch over merged code
- a security finding that the implementer rejects in a short debate, and the decision after round 2
- a sensitive document changed without a question
- a planned line `Review after` from a live planner; in the trial it wrote none, after an idea that said nobody checks the code
- the new screens with a real keyboard, and the sound
- an MVP in `/devloop:start`
- a project with screens, so nothing was postponed from a design

### Phase 7: documentation and a real trial

- README, quick start, and one page each for debate, agents, skills, config, memory, MVP mode, limits and cost, and troubleshooting.
- Every skill and agent has the same short description: role, when it runs, what it reads, what it returns, what it must not do.
- `devloop help <topic>` shows the same text. The HTML page is generated from the Markdown, so there is only one text to maintain.
- Trial on one real project, at least two branches. Fix what the trial shows.

**Done when:** someone who has never seen devloop gets to a running debate using only the documentation.

### Phase 8: Windows and public release

- Windows in CI. The risky parts are the shell hooks, the pentest scripts and process handling.
- Check Anthropic's terms again, choose the license and npm name, remove this plan, and check the git history for private data.

**Done when:** a clean install works on both systems.

## 6. Effort

| Phase | Size | Main risk |
|---|---|---|
| 0 Foundation (done) | Medium | A translated prompt changes how an agent behaves |
| 1 Engine (done) | Large | Sonnet needs more rounds than expected |
| 2 Terminal (built) | Large | Terminal differences, unclean exit |
| 3 Branch plans (built) | Large | The questions before the debate miss what the debate then asks |
| 4 From zero | Large | Too many questions tire you out |
| 5 Memory (built) | Medium | Too many or wrong notes |
| 6 MVP and review points (built) | Medium | Notices at the wrong moment |
| 7 Docs and trial | Medium | The trial finds real problems, which is its purpose |
| 8 Windows and release | Medium | Terms of use, Windows shell |

My own building and testing time is roughly 20 to 90 minutes per phase. This is a rough estimate from the amount of text and code. The calendar time depends on your reviews, your answers and the trial debates. A debate on Coordino kept the agents busy for 2 to 8 hours per branch.

The tool is already useful after phase 2. Phase 4 needs phase 3, because it ends with a branch plan. Phases 5 and 6 can change order if you need one sooner.

## 7. Protecting Coordino

- Nothing is ever written to `~/Documents/Coordino`.
- The plugin is installed per project, never for the whole user account. Installed globally, its git guard would also run in Coordino.
- `devloop debate` does not start in a project without `.claude/devloop.json`, and Coordino has none.
- Nothing is added to `~/.claude/skills`, `~/.claude/agents` or your global settings.
- At the end of every phase: `tools`, `.claude` and `.githooks` in Coordino are the same as before the phase, and its own debate tests pass.

## 8. Main risks

| Risk | What we do |
|---|---|
| Cheaper models lower the quality | A stuck implementer switches to Opus, and Max is suggested for risky plans |
| The limit status event is not officially documented | If it is missing, read the reset time from the error text, otherwise retry periodically |
| A new `claude` version changes something | Tests against recorded output, and a clear message for unsupported versions |
| Planning asks as much as today, only earlier, because every small question stays separate | Shared decisions are asked once per roadmap phase, and the questions are counted on the first two branches |
| A temporary answer is forgotten and reaches the users | The list is in git, devloop reminds you in three places, and sensitive questions must be answered before the merge |
| An agent marks a blocking question as one that can wait | The mark comes with its reason, and you can ask back before you postpone it |
| Documents written from an idea sound finished but contain guesses | devloop marks what you said and what it proposed, and you confirm each document |
| A new session forgets something important | Your answers and open findings are always passed on in full |
| The implementer can run almost any shell command, as today | The git guard stays. Running it in the Claude Code sandbox is worth testing in phase 1. |
| Anthropic changes the subscription rules | An API key keeps working |

## 9. Not planned

Market analysis, prices and financial projections, other AI providers, a web interface, cloud runs, a team server, Linux-specific features, and skills that the tool writes entirely by itself. `/devloop:new-skill` already creates one together with you.

## Sources

- Measurements: `.debate/*/state.json` and session transcripts of the 14 finished Coordino branches (15 for section 2.1), read only. The start size and event stream were measured with Claude Code 2.1.332 on 2026-12-26.
- [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)
- [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)
- [Claude Code headless mode](https://code.claude.com/docs/en/headless)
- [JetBrains on Caveman](https://blog.jetbrains.com/ai/2026/07/speak-to-ai-agents-like-cavemen-tosave-tokens/)
- [rtk](https://github.com/rtk-ai/rtk) and its [open Vitest issue](https://github.com/rtk-ai/rtk/issues/3935)
- [Hermes Agent documentation](https://hermes-agent.nousresearch.com/docs)
- [Ink](https://github.com/vadimdemedes/ink)
