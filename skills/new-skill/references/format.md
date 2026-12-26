# Format of a project skill

A skill is short: rules, checklist, typical mistakes and an example. A rule that can be checked automatically (lint, test, CI) goes there, and the skill only mentions it. Longer parts (tables, longer bad examples) go into `references/`; `SKILL.md` stays under about 500 lines.

## Files

```
.claude/skills/<name>/
  SKILL.md
  references/            longer parts, when needed
  evals/
    trigger.json
    <case>/
      case.yaml
      prompt.md
      graders/
        01-<what-it-checks>.md
```

## SKILL.md

The description is the trigger: what the skill contains (the topics listed) and when it is used, a little pushy, because skills more often fail to trigger than trigger too much. It stands in double quotes, without `"` and `\` inside, at most 1024 characters: YAML without quotes cuts the description at ` #` or `: `, and skill-creator rejects a longer one.

````markdown
---
name: <project>-<area>
description: "Rules, checklist and typical mistakes for <area> in <project> - <topics, listed>. Use it whenever you write, change or review <what>, even when the task looks small (<examples>), and when the critic or a reviewer checks such a feature."
---

# <project>-<area>

<One paragraph: what the skill protects the project from.>

<Only when the config has docs.rules:> **The source of truth is <files from docs.rules>, not this skill.** Every rule here is one sentence; the details are in the docs. If the skill and the docs disagree, the docs hold, and you report the disagreement as a finding.

Outside this skill: <what other skills cover, by name>.

## When it is used

- <kind of change or file>
- Review (<which reviewer>).

## Rules

- You never choose alone: everything unclear and every choice between two or more possibilities, including a name, file layout or helper function, goes to the owner as a question with offered answers (interactively AskUserQuestion, in the debate loop `questions`), except what the plan, a rule, the existing code or an owner decision settles unambiguously.

### <sub-area>

- <MUST or NEVER, one sentence>: <short reason>.

## Checklist before merge

- [ ] <item that can be checked>

## Typical mistakes

- <mistake from the project's history: bug, incident, review finding> (<reference, if there is one>).

## Example: good and bad

<Bad, then good, in short code or pseudocode, with one line on why.>
````

## Evals (`claude plugin eval`)

2–3 cases; each is a task the way the owner would write it, without the skill's name, and the graders check that the output follows the rules and the checklist.

`case.yaml`:

```yaml
schema_version: "1.1"
name: <case>
expected_outcome: |
  <What a good output does, in 2-4 lines, with the reasons of the rules.>
```

`prompt.md`:

```markdown
---
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

<The task, the way the owner would write it.>
```

`graders/01-<what-it-checks>.md`, one checkable claim per file:

```markdown
---
type: llm
focus: trace
weight: 1
---

<One claim about the output, with the reason of the rule.>
```

## trigger.json

About 20 queries, the way the owner would really write them: half should trigger the skill (different wordings, also without the name of the area), half are near misses (the same terms, but something else is needed). The owner reviews them before they are written.

```json
[
  { "query": "<query>", "should_trigger": true },
  { "query": "<near miss>", "should_trigger": false }
]
```
