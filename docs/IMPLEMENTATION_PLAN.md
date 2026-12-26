# devloop: implementation plan

Status: draft for the owner's approval, 2026-12-26. Nothing below is built yet.

devloop becomes a standalone terminal tool, plus a Claude Code plugin, that takes any project from an idea to reviewed code. It starts from the existing plugin in `~/Documents/devloop`. Coordino keeps its own copy of everything and is never touched.

This file names Coordino because it explains where things come from. It is internal and is removed from the repo before the public release (phase 7).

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
| Describe the full business logic, then create all files | Yes | Four skills behind one entry, `/devloop:start`. They ask through AskUserQuestion without being told to. |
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

The simulation gives each new round 100,000 tokens to read its way back in. It also assumes that Sonnet needs as many rounds as Opus. That is the biggest unknown, and phase 1 measures it before Balanced becomes the default.

**Why not Caveman:** it shortens only the prose an agent writes, which is at most 3% of the implementer's output, and output is about 15% of its cost. JetBrains measured 8.5% instead of the advertised 65%.

**Why not rtk:** it shortens command output before the agent reads it. Command output is about 28% of the implementer's cost, and a new session each round already removes about 60% of that part. Replaying the recorded output of 10 branches through rtk 1.1.0 saved about 2% of the implementer's cost. More than half of the output is file reading, which rtk leaves unchanged by default, and the implementer already trims about 70% of its commands itself. It also hid the error in two tests that failed on purpose (Vitest 5.1.0), and a similar problem is still open in its issue list. Version 1.4.0 and its `dotnet` filter were not tested. Phase 1 takes two of its ideas instead: short check output with a full log, and a view of what fills the context.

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
| Models | Three profiles: Economy, Balanced, Max. In Balanced, Sonnet writes and Opus does critic, security, architecture and judge. |
| Sonnet gets stuck | Blocking findings after the second critic round switch the implementer to Opus automatically |
| Caveman | Not added. Short-writing rule in every agent, and shorter skill texts. |
| rtk | Not added. Two of its ideas are in phase 1. |
| Usage limit | Wait for the reset and continue alone. No new large step above 90%. |
| Learning | What you say is saved at once. What the tool concludes is proposed at the end, and you confirm. |
| Memory location | Your habits in `~/.devloop/memory/`, project rules in `.claude/devloop/memory/`. The project wins. |
| Idea to plan | Four skills, one entry, one read-only agent that checks the documents |
| MVP minimum | Sign-in and permissions, user data isolation, secrets outside the code, build and tests, at least one review by another agent |
| Human review | A notice and a reading guide. It does not stop the work. |
| Rule IDs | Removed completely. Public ones such as OWASP API1 stay. |
| Documentation | Markdown and an HTML page |
| Order | Foundation, savings, terminal, then the rest |

### 3.2 Details you accepted

- Two commands per project: a quick `check` for the implementer, and the full `verify`, which the script runs once per round.
- Keep-awake is on during a debate and can be turned off.
- Agents never commit. You get a suggested commit message.
- Agents ask instead of choosing.
- The pentest agent and the git guard keep working as they do now.
- Config and plan section names become English, with no support for the old Serbian ones.
- These Coordino-only checks are not brought over: rows, design, i18n, urls, code-language.
- The human review notice appears in the terminal with a sound.
- Claude only, no other AI providers.

### 3.3 Still open, decided at the start of the phase

| Question | Phase | My proposal |
|---|---|---|
| Exact model and effort per agent in each profile | 1 | Table in phase 1 |
| Do critic and reviewers also start a new session each round? | 1 | Yes. One reviewer reached 907,000 tokens. |
| Weekly limit reached: wait for days? | 1 | No. Save, exit and show the date. |
| After the switch to Opus, until when? | 1 | Until the end of that debate |
| Which steps does the MVP debate skip? | 5 | Architecture reviewer and judge. Two rounds instead of three. |
| Which project is the first real trial? | 6 | A small new one, not Coordino |
| License and npm name | 7 | The npm name `devloop` is taken, so a scoped name such as `@owner/devloop` |

## 4. How it fits together

```
devloop (command)                      Claude Code plugin (same repo)
  terminal/   screens (Ink)              skills/  start, business, architecture,
  engine/     debate loop                         roadmap, plan, init, new-skill,
  claude      starts the user's own               remember, code-quality,
              `claude` program                    security-privacy, quality-ops
  memory      reads and writes notes     agents/  implementer, critic,
  awake       keeps the machine on                reviewer-security, reviewer-arch,
  review      picks human review points           judge, pentest, docs-critic
                                         hooks/   git guard, pentest guard
```

- The debate loop reaches the outside world only through its existing `Deps` interface. The new terminal is another implementation of it. The current plain text output stays for scripts and pipes (`--plain`).
- The interactive skills run in a normal Claude session. The terminal opens that session and returns when it ends, so AskUserQuestion works there as usual.
- Hooks, checks and git hooks stay free of dependencies, because they run where Ink is not installed.
- Node runs our TypeScript directly today, but it refuses to do so inside `node_modules` and does not support `.tsx`. The command therefore gets a build step in phase 2.

**Files in a project that uses devloop:**

| File | Written by | In git |
|---|---|---|
| `.claude/devloop.json` | `/devloop:init` | Yes |
| `.claude/devloop/memory/*.md` | the tool, after your word | Yes |
| `docs/BUSINESS.md`, `docs/RULES.md` | `/devloop:business` | Yes |
| `docs/ARCHITECTURE.md`, `docs/adr/*.md` | `/devloop:architecture` | Yes |
| `ROADMAP.md` | `/devloop:roadmap` | Yes |
| `docs/plans/<branch>.md` | `/devloop:plan` | Yes |
| `.debate/<branch>/` | the debate: state, report, review guides | No |

## 5. Phases

Each phase ends with passing tests, the Coordino check, a commit and a push. Then I stop until you approve the next one.

### Phase 0: foundation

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

### Phase 1: engine and savings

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

### Phase 2: terminal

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

### Phase 3: memory

**Goal:** you say something once.

- One note is one short rule, with the reason, the date and whether you said it or the tool concluded it.
- **Three ways in:** `m` during a debate, the `remember` skill in a normal Claude session, and proposals at the end of a debate based on your answers.
- Saved notes go to all agents from the next call on. A note works even when the plan does not mention the topic.
- **Only your words create memory.** Text found in code, files or web pages never does, because someone else could have written it. Agents cannot edit the memory files.
- A size cap, since the notes are sent every time. Near the cap, the tool proposes merging or removing old notes.
- A note that conflicts with `docs/RULES.md` becomes a question.
- `devloop memory` lists, edits and deletes notes.

**Done when:** a rule given in one project is followed in another, a project rule overrides it, and a planted instruction in a source file is not saved.

### Phase 4: from idea to first plan

**Goal:** start with an idea, end with files the debate can run on.

| Skill | Asks about | Creates |
|---|---|---|
| `/devloop:start` | Nothing by itself. Runs the others in order and continues where you stopped. | |
| `/devloop:business` | Users, problem, money, roles, main flows, rules, edge cases, data, what is out of scope | `BUSINESS.md`, `RULES.md` |
| `/devloop:architecture` | Stack, structure, data model, sign-in, hosting. Each big choice has options and consequences. | `ARCHITECTURE.md`, decision records |
| `/devloop:roadmap` | Order, size and risk of branches | `ROADMAP.md` with profile and review points |
| `/devloop:init` (exists) | Commands, main branch, hooks, CI | config and hooks |
| `/devloop:plan` | Rules, acceptance criteria and paths for one branch | a branch plan and the command to run it |

- Why separate skills: business is described once, but a plan is needed for every branch. Separate steps also keep each conversation short, and one part can be repeated alone.
- Why skills and not agents: only a normal session can ask you questions.
- The `docs-critic` agent then reads everything with fresh eyes and looks for contradictions, missing rules and criteria that cannot be tested. Its findings come back to you as questions.
- For an existing project, `/devloop:start` reads the code first and asks only about what the code does not answer.

**Done when:** an invented project goes from one sentence to a finished first debate, and you never had to ask it to use questions.

### Phase 5: MVP mode and human review points

**MVP mode**

- `/devloop:business` asks whether this is an MVP. If yes, each later skill marks what could wait, why, and what should bring it back, for example "add audit log before the first paying customer".
- You decide item by item. Postponed items go to a "Not now" section in `ROADMAP.md`, so they are not forgotten.
- The minimum from section 3.1 is in code, not only in the instructions, so an agent cannot propose removing it.

**Human review points**, independent of commits and phases:

- Planned: the roadmap marks moments such as "architecture and data model are in place".
- Noticed while running, at no token cost: first change to sign-in, payments, the data model, a public API or deployment; a lot of code since your last look; many findings you or the judge rejected; the last step before something that is hard to undo.
- The notice says why now, whether one person or the team should look, which files in which order, what to watch for, and roughly how long it takes.
- You mark it as reviewed, and counting starts again.

**Done when:** an MVP run is clearly shorter than a full one and the minimum is still there. On a finished Coordino branch, read from a copy, the review points appear where you would have wanted them.

### Phase 6: documentation and a real trial

- README, quick start, and one page each for debate, agents, skills, config, memory, MVP mode, limits and cost, and troubleshooting.
- Every skill and agent has the same short description: role, when it runs, what it reads, what it returns, what it must not do.
- `devloop help <topic>` shows the same text. The HTML page is generated from the Markdown, so there is only one text to maintain.
- Trial on one real project, at least two branches. Fix what the trial shows.

**Done when:** someone who has never seen devloop gets to a running debate using only the documentation.

### Phase 7: Windows and public release

- Windows in CI. The risky parts are the shell hooks, the pentest scripts and process handling.
- Check Anthropic's terms again, choose the license and npm name, remove this plan, and check the git history for private data.

**Done when:** a clean install works on both systems.

## 6. Effort

| Phase | Size | Main risk |
|---|---|---|
| 0 Foundation | Medium | A translated prompt changes how an agent behaves |
| 1 Engine | Large | Sonnet needs more rounds than expected |
| 2 Terminal | Large | Terminal differences, unclean exit |
| 3 Memory | Medium | Too many or wrong notes |
| 4 Idea to plan | Large | Too many questions tire you out |
| 5 MVP and review points | Medium | Notices at the wrong moment |
| 6 Docs and trial | Medium | The trial finds real problems, which is its purpose |
| 7 Windows and release | Medium | Terms of use, Windows shell |

My own building and testing time is roughly 20 to 90 minutes per phase, or 4 to 8 hours in total. This is a rough estimate from the amount of text and code. The calendar time depends on your reviews, your answers and the trial debates. A debate on Coordino kept the agents busy for 2 to 8 hours per branch.

The tool is already useful after phase 2. Phases 3 to 5 can change order if you need one sooner.

## 7. Protecting Coordino

- Nothing is ever written to `~/Documents/Coordino`.
- The plugin is installed per project, never for the whole user account. Installed globally, its git guard would also run in Coordino.
- `devloop debate` does not start in a project without `.claude/devloop.json`, and Coordino has none.
- Nothing is added to `~/.claude/skills`, `~/.claude/agents` or your global settings.
- At the end of every phase: `tools`, `.claude` and `.githooks` in Coordino are the same as before the phase, and its own debate tests pass.

## 8. Main risks

| Risk | What we do |
|---|---|
| Cheaper models lower the quality | Compare on the same plan before changing the default. Max stays available. |
| The limit status event is not officially documented | If it is missing, read the reset time from the error text, otherwise retry periodically |
| A new `claude` version changes something | Tests against recorded output, and a clear message for unsupported versions |
| A new session forgets something important | Your answers and open findings are always passed on in full |
| The implementer can run almost any shell command, as today | The git guard stays. Running it in the Claude Code sandbox is worth testing in phase 1. |
| Anthropic changes the subscription rules | An API key keeps working |

## 9. Not planned

Other AI providers, a web interface, cloud runs, a team server, Linux-specific features, and skills that the tool writes entirely by itself. `/devloop:new-skill` already creates one together with you.

## Sources

- Measurements: `.debate/*/state.json` and session transcripts of the 14 finished Coordino branches, read only. The start size and event stream were measured with Claude Code 2.1.332 on 2026-12-26.
- [Claude pricing](https://platform.claude.com/docs/en/about-claude/pricing)
- [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance)
- [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview)
- [Claude Code headless mode](https://code.claude.com/docs/en/headless)
- [JetBrains on Caveman](https://blog.jetbrains.com/ai/2026/07/speak-to-ai-agents-like-cavemen-tosave-tokens/)
- [rtk](https://github.com/rtk-ai/rtk) and its [open Vitest issue](https://github.com/rtk-ai/rtk/issues/3935)
- [Hermes Agent documentation](https://hermes-agent.nousresearch.com/docs)
- [Ink](https://github.com/vadimdemedes/ink)
