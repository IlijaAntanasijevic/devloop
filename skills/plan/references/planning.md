# Planning a branch

One text for the devloop screen and for `/devloop:plan`. It says what a good plan is; who writes the files is said elsewhere.

## The plan

The plan is what every agent of the debate works from. It has the sections from the project config, by default:

- **Rules**: what must hold in this branch, one rule per line. Name a rule that already exists by its file and heading (`docs/rules/billing.md: Refunds`) and say in one sentence what this branch does with it. Do not copy its text.
- **Acceptance criteria**: outcomes somebody can check, one per line. "Another account gets a 404" can be checked, "access is secure" cannot. Include the failures and the edge cases that matter: empty, boundary, duplicate, a second user, no permission.
- **Paths**: the folders and files the branch creates or changes, one `- path` per line without spaces. The debate picks the agents' skills by them.
- **Decisions**: the owner's answers in their own words. Only the script adds this section, or the skill when there is no script.

Plan only this branch. What belongs to another branch of the roadmap, say in one rule that it is not part of this one. A branch should be small enough to review in one sitting; when it is not, say so.

## What is a question

A choice is not a question when the roadmap, a rule, a decision record, the existing code or an earlier answer settles it clearly. Everything else is one: unclear behavior, a conflict between two sources, and every choice between two or more possibilities, also a name or a file layout.

A question says the problem in one sentence that can be understood without the plan, and offers 2 to 4 options with their consequence, the recommendation first with "(Recommended)" in its label. Ask each thing once, and separately.

Every question also says:

- **whether it blocks**, and why. It blocks when the work cannot go on correctly without the answer, because everything else depends on it or a wrong guess is expensive to undo.
- **whether it is sensitive**: it decides about access, personal data, payments or deleting data. Then it also names the strictest variant that is safe until the answer.

## Shared decisions of a phase

The first time a phase of the roadmap is planned, first find what must be the same in all its branches and is not settled yet: names, error codes, patterns. The answers are written once, so no branch asks again:

- A rule of the product goes into the file of its area, `docs/rules/<area>.md`, or into one of the project's own rule files when that area is already there. One line per rule, worded so that it can be checked.
- A technical decision goes into a new decision record: what was decided, why, and what follows from it.

Only a final answer goes there. What holds for now under a postponed question stays in `docs/QUESTIONS.md` and in the plan of the branch, never in a rule or a record.

## A question the owner postpones

It goes to `docs/QUESTIONS.md`, one part per question:

```markdown
## Q-3 How many rows at most?

- Branch: feat/invoice-export
- Blocks: no, the export works with any limit
- Before the merge: no
- Options:
  - 10,000 (Recommended): opens in Excel
  - No limit: large files can time out
- For now: 10,000 (by the recommendation)
- Files: not built yet
- Answer:
```

- `For now` is the recommendation (`<label> (by the recommendation)`), `left out`, or for a sensitive question the strictest variant (`<variant> (the strictest variant)`). A sensitive one has `Before the merge: yes, <area>`.
- A blocking question has `Blocks: yes, <why>` and `For now: nothing, the plan waits`. The plan is unfinished and its debate cannot start until the answer.
- In the plan's `Decisions` it is `- Q-3 How many rows at most? Open, for now: 10,000 (by the recommendation) (docs/QUESTIONS.md)`.
- In the code, everything that rests on it carries the comment `temporary: Q-3, see docs/QUESTIONS.md` on its own line, or `left out: Q-3, see docs/QUESTIONS.md` where a part is missing.

After the final answer the part leaves the file, the line in `Decisions` becomes the question with the answer, and the comments leave the code.
