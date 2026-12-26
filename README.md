# devloop

A Claude Code plugin for any project: a debate loop (implementer, critic, two reviewers, judge), a pentest agent and git protection of the main branch.

## Installation

Once, for the `devloop` command (Node 24 or newer):

```bash
cd ~/Documents/devloop && npm install && npm link
```

In a project, so that the skills, agents and hooks also work in that project's ordinary Claude sessions:

```bash
claude plugin marketplace add ~/Documents/devloop --scope project
claude plugin install devloop@devloop --scope project
```

Turn the plugin on per project. Turned on globally (`--scope user`), its git-guard runs in every project. `devloop debate` and `devloop pentest` also work without the installation, because they load the plugin themselves through `--plugin-dir`.

After the installation, in a Claude session of the project: `/devloop:init`.

## Commands

- `/devloop:init`: looks the project over, asks for the config values and writes `.claude/devloop.json`, copies the checks into `tools/checks/` and the git hooks into `.githooks/`, and optionally a CI workflow and `tools/verify.sh`. Only the owner starts it, the first time and after a new version of the plugin; for a file that differs it shows the difference and asks.
- `/devloop:new-skill`: a new project skill (rules, checklist, typical mistakes, example, evals and `trigger.json`) through skill-creator, which must be installed; adds it to the skill map after a confirmation.
- `devloop debate [options] <plan.md>`: the debate loop for the current feature branch, from the project folder. The plan is markdown with the sections from `plan.sections`; the lines in the paths section are `- path`. The state and the report are in `<debate.dir>/<branch>/`; the report is pasted into the PR. After a finished debate it prints a suggested commit message and the next steps.
  - `--effort <level>`: effort for every agent in this run (`low`, `medium`, `high`, `xhigh`, `max`).
  - `--security-effort <level>`: effort for `reviewer-security` and `/security-review`; wins over `--effort`.
  - `--help`: the options.
- `devloop pentest`: an interactive pentest agent against a target from the lists `pentest.hosts` and `pentest.suffixes`.
- `devloop init status|copy [--ci] [--replace a,b]` and `devloop config merge < patch.json`: the mechanics of init and new-skill; the skills call them.

## Config `.claude/devloop.json`

Every field is optional. Process values have defaults; project values have none and init sets them. The file holds only what the project set, so a new version of the plugin brings its new defaults; `config merge` rejects an unknown key, a wrong type and a regex that does not compile.

| Field | Default | Meaning |
|---|---|---|
| `mainBranch` | `main` | The main branch: no commits and pushes to it, the diff is against it |
| `verify` | none | The command for the build, lint and tests; the debate does not start without it |
| `docs.rules` | none | Files with the project's rules; without them the agents rely on `CLAUDE.md` |
| `docs.protections` | none | The protection table (every row has a test, lint, ADR or ops checklist) |
| `docs.adr` | none | The folder with ADRs |
| `docs.locked` | none | Paths the implementer does not change |
| `plan.sections`, `plan.paths` | `Rules`, `Acceptance criteria`, `Paths`; `Paths` | The plan's required sections and the section with paths; a heading matches by its first word |
| `skills.base` | implementer: `devloop:code-quality`; critic: `devloop:security-privacy` and `devloop:code-quality`; reviewer-security: `devloop:security-privacy`; reviewer-arch: `devloop:quality-ops` and `devloop:code-quality` | Skills an agent always gets |
| `skills.byPath` | none | `[{ "pattern": "<regex>", "skills": [...] }]`: the implementer and the critic get skills by the paths in the plan and the diff |
| `debate.maxRounds`, `debate.budgetStepUsd` | `3`, `30` | Rounds per phase before the owner is asked; the cost step after which the script asks "Continue?" |
| `debate.model`, `debate.effort` | `opus`; `xhigh`, judge `high` | Model and effort per agent (`command` is for `/code-review` and `/security-review`) |
| `debate.dir` | `.debate` | The folder for the state and the report; goes into `.gitignore` |
| `debate.diffExclude` | lock files and generated EF Core and TanStack Router files | Globs of generated files left out of the diff the agents get; your list replaces the default one |
| `git.commitTypes`, `git.branch` | 10 Conventional Commits types; `feat\|fix\|chore/<area>-<description>` | The form of a commit message and a branch name |
| `git.hooksPath` | `.githooks` | The only allowed value for `core.hooksPath` |
| `pentest.hosts`, `pentest.suffixes` | localhost, 127.0.0.1, [::1]; `.localhost` | Allowed pentest targets; never production |
| `pentest.reports`, `pentest.effort` | `docs/pentest`; `xhigh` | The only folder the pentest agent writes to; the agent's effort |
| `migrations.label` | `migration:contract` | The PR label without which a destructive SQL migration does not pass |

A skill from the plugin is written `devloop:<name>`, a project skill by its bare name from `.claude/skills/`.

## What is in the plugin

- `agents/`: `devloop:implementer`, `critic`, `reviewer-security`, `reviewer-arch`, `judge`, `pentest`.
- `skills/`: `init` and `new-skill` (the format of a project skill is in `new-skill/references/format.md`); `security-privacy`, `quality-ops` and `code-quality`, general rules with standard IDs (OWASP API Top 10 2023, ASVS 5.0, GDPR and ZZPL, OWASP CI/CD Top 10, OpenSSF Scorecard, 12-Factor, WCAG 2.2), each with evals and `trigger.json`. The project's rules come first. `init/`: the mechanics of init and new-skill (copies and writing the config).
- `hooks/`: git-guard (every session, also without a config) and pentest-guard (only `devloop:pentest`).
- `checks/`: `config.mjs` (the only reader of the config) and the checks `commits`, `actions-pinned`, `migrations`; init copies them into the project's `tools/checks/`, so they work in CI without the plugin.
- `githooks/`: `commit-msg`, `pre-commit`, `pre-push`; init copies them into the project's `.githooks/`.
- `ci/`: the GitHub workflows `devloop.yml` (pinned actions, commits, branch name) and `devloop-migrations.yml`; init copies them into `.github/workflows/` if you choose so.
- `pentest/`: wrappers for curl, ZAP and nuclei; each checks the target before a request.
- `debate/`: the debate loop script. `bin/devloop.mjs`: the command.

## Tests

```bash
npm test
```

Skill evals (`claude plugin eval`, they cost money) run on the skill's folder; the CLI rejects an `--eval-dir` inside `skills/`. Evals write files, so they need the tools from `allowed_tools` through `--allow-tools`; without it the model only describes the code. Every case also runs without the skill for comparison, so there are twice as many calls; `--case <name>` runs one case:

```bash
claude plugin eval ~/Documents/devloop/skills/security-privacy --allow-tools Write Edit Bash
```

Optimization of the descriptions (triggers) through skill-creator on `evals/trigger.json` has not been run yet.
