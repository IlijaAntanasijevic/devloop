---
name: new-skill
description: "Creates a new project skill in the devloop format (rules, checklist before merge, typical mistakes, a good and bad example, evals and trigger.json) through skill-creator and adds it to the debate loop's skill map in .claude/devloop.json. Use it when the owner asks for a new skill for the project, when agents and sessions should know the rules of one area of the code (backend, frontend, database, tests, deploy), or when project knowledge from the docs and the code should become a skill, even when they do not say the word skill."
---

# devloop new-skill

Creates a project skill in `.claude/skills/<name>/` and writes it into the skill map, so the debate loop gives it to the implementer, the critic and the reviewers. The format is in [references/format.md](references/format.md); read it before the draft.

## Rules

- You never choose alone: everything unclear and every choice between two or more possibilities, including a name, file layout or rule, goes to the owner through AskUserQuestion, with 2–4 offered answers, the recommendation first and marked "(Recommended)".
- skill-creator is mandatory; without it you do not create a skill.
- skill-creator's HTML viewer is not used: you show the draft, the tests and the results in the chat, and everything unclear is settled before the final skill.
- The config changes only through `config merge`, because the script checks keys, types and regexes.
- Evals and description optimization cost money, so you run them only once the owner approves, with the number of calls stated.
- You do not commit and do not switch branches; the owner does that.
- The text of the skill, the evals and the queries is in English, and so are the code, names and code examples.

## Steps

1. **skill-creator.** Check that the skill `skill-creator` is in the list of available skills, under any plugin (e.g. `skill-creator:skill-creator` or `anthropic-skills:skill-creator`). If it is not, stop and tell the owner to run `claude plugin install skill-creator@claude-plugins-official`, then start a new session.
2. **Config.** Read the values the skill uses:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/checks/config.mjs" docs
   node "${CLAUDE_PLUGIN_ROOT}/checks/config.mjs" skills
   ```

3. **Area.** Ask what the skill covers, where the rules come from (files in `docs.rules`, the code, the owner's description) and where the border is with the existing skills in `.claude/skills/`. The name is `<project folder>-<area>`, lowercase with hyphens; offer it and get it confirmed.
4. **Draft.** Load skill-creator and follow its flow for a new skill, with the format from `references/format.md` in place of its default one. A rule is one sentence + a short reason. Write the skill's files with the Write and Edit tools, not through Bash, so the owner sees the changes. Show the draft to the owner in parts and correct it before the next step.
5. **Tests.** Write 2–3 evals in the `claude plugin eval` format and `evals/trigger.json` with about 20 queries (format in `references/format.md`). The owner reviews them before they are written. Running them (`claude plugin eval .claude/skills/<name> --allow-tools Write Edit Bash`, because without the permission the model cannot write files, and description optimization through skill-creator) happens only with the owner's approval.
6. **Skill map.** Propose a row for `skills.byPath`: a regex of the paths the skill covers, so the implementer and the critic get it by the paths in the plan and the diff. Also ask whether some agent always gets it (`skills.base`: implementer, critic, reviewer-security, reviewer-arch, judge). After confirmation, send whole new arrays (the existing rows and the new one), because an array is replaced as a whole:

   ```bash
   node "${CLAUDE_PLUGIN_ROOT}/bin/devloop.mjs" config merge <<'EOF'
   { "skills": { "byPath": [{ "pattern": "^backend/", "skills": ["shop-backend"] }] } }
   EOF
   ```

7. **End.** Briefly: what was created, what was run and what was not, and what is left for the owner (a review and a commit on a feature branch).
