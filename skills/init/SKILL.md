---
name: init
description: "Sets up devloop in a project: looks the project over, asks the owner for the config values and writes .claude/devloop.json, copies the checks into tools/checks and the git hooks, and optionally a CI workflow and tools/verify.sh. The owner starts it with /devloop:init, the first time and after a new version of the plugin."
disable-model-invocation: true
---

# devloop init

Sets up devloop in this session's project. You look the project over and ask the owner; the plugin's script writes the config and copies the files:

```bash
node "${CLAUDE_PLUGIN_ROOT}/bin/devloop.mjs" <command>
```

## Rules

- You never choose alone: every value, name and path goes to the owner through AskUserQuestion, with 2–4 offered answers, the recommendation first and marked "(Recommended)", at most 4 questions at once. What you find in the project is an offer, not a decision.
- The config is written only through `config merge`, and files are copied only through `init copy`: the script rejects an unknown key, a wrong type and a regex that does not compile, which a write by hand would not catch.
- An error from the script means you correct the value with the owner, not that you work around it.
- You do not commit and do not switch branches; the owner does that.
- Talk to the owner in the language they use; what goes into files is in English.

## Steps

1. **Check.** The project is the root of a git repo (`git rev-parse --show-toplevel`); Node 24.2 or newer is needed (`node --version`). If something is missing, say what and stop.
2. **Overview.** Read `.claude/devloop.json` if it exists (then you ask only about what the owner changes). Look at:
   - the main branch: `git symbolic-ref --short refs/remotes/origin/HEAD` and the local branches;
   - commands: `scripts` in `package.json`, `Makefile`, `*.sln`, `pyproject.toml`, `go.mod`, `Cargo.toml`, an existing `tools/verify.sh`;
   - rules: `CLAUDE.md`, `docs/`, the folder with ADRs, the protection table;
   - the project's skills: name and description from `.claude/skills/*/SKILL.md`, and the layout of the code folders;
   - the form of commit messages and branch names: what the project's rules say, `git log --format=%s -30` and `git branch -a`;
   - `.github/`, `git remote -v`, `git config --get core.hooksPath` (without `--get`, git-guard sees the command as a change and blocks it).
3. **Project values.**
   - `mainBranch`.
   - `verify`: the commands that already exist and, as one of the offers, a new `tools/verify.sh` (step 8); then `verify` is `bash tools/verify.sh`. The debate runs it once after every round.
   - `check`: a quick command the implementer runs while it works (types, lint, unit tests; no slow integration tests). Offer what the project has; if there is no quick part, it stays empty and `verify` is used.
   - `docs.rules`, `docs.protections`, `docs.adr`, `docs.locked`. Without docs they stay empty and the agents rely on `CLAUDE.md`.
   - `docs.roadmap`, only if the project has a roadmap that is not `ROADMAP.md`. In it a `## ` heading is a phase, and a branch is its name in backticks at the start of a table row or a list item; say so if its form is different, and do not change it.
   - `language.documents` and `language.questions`: the language of plans and rules, and of the questions the agents ask the owner.
   - `git.commitTypes` and `git.branch`, if the project does not already use `type(scope): description` and `feat|fix|chore/<area>-<description>`: keep the project's own form (`[]` turns the message check off, `""` the branch check, or a regex for its branches) or move to the devloop form. Say that the hook and CI reject what does not match.
   - `skills.byPath`: for every project skill, offer a path regex based on its description and the folder layout. A project skill is written by its bare name, a plugin skill as `devloop:<name>`. Without project skills it stays empty; `/devloop:new-skill` adds new ones.
4. **Process values.** One question: does the owner change any default value (rounds, budget, profile, model and effort per agent, model and effort for planning, what "answer later" does, keep-awake, files left out of the diff, commit types, branch name form, `git.hooksPath`, pentest hosts and report folder, migration label; the table is in `${CLAUDE_PLUGIN_ROOT}/README.md`). Only if they say yes, ask which ones (multiSelect), then each value separately.
5. **Writing the config.** Show the whole JSON you are about to write, only the values the owner set, and ask for confirmation. Then:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/bin/devloop.mjs" config merge <<'EOF'
   { "mainBranch": "main", "verify": "npm test" }
   EOF
   ```

   Objects merge with the existing file key by key, and an array is replaced as a whole.
6. **CI.** If the project uses GitHub (`.github/` exists or the remote is on github.com), ask whether to add `.github/workflows/devloop.yml` (pinned actions, commits, branch name) and `devloop-migrations.yml` (destructive SQL migrations). If it does not, only list the commands for CI: `node tools/checks/actions-pinned.mjs`, `node tools/checks/commits.mjs --range BASE..HEAD`, `node tools/checks/commits.mjs --branch <branch>` and `node tools/checks/migrations.mjs` (with `BASE`, `HEAD` and `LABELS` in the environment).
7. **Copies.** `init status` (with `--ci` if CI was chosen) returns JSON: for every file `path`, `from` and `state` (`new`, `same` or `differs`). For every `differs`, show `git diff --no-index <path> <from>` and ask whether to replace or keep it; recommend replacing when the difference is only a newer version from the plugin, and keeping when the project changed the file. Then:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/bin/devloop.mjs" init copy --ci --replace tools/checks/commits.mjs,.githooks/pre-push
   ```

   Without `--ci` if CI was not chosen, without `--replace` if nothing is replaced. The script copies new files, makes the hooks executable and adds the debate folder to `.gitignore`.
8. **verify.sh**, if it was chosen: write `tools/verify.sh` (`#!/usr/bin/env bash`, `set -euo pipefail`, a change to the repo root) with the build, lint and tests of the parts you found, each part only if it exists, and at the end `node tools/checks/actions-pinned.mjs`; then `chmod +x tools/verify.sh`. Show it to the owner before you write it.
9. **Git hooks.** Ask whether to run `git config core.hooksPath <git.hooksPath>`. If `core.hooksPath` is already something else (e.g. `.husky`), say what would stop working and ask before any change.
10. **End.** Briefly: what was written and copied, what was kept or skipped, and what is left for the owner: a review and a commit on a feature branch, and `npm install && npm link` in the plugin folder if the `devloop` command does not exist (`command -v devloop`), because `devloop debate` needs it.
