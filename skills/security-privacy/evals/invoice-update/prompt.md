---
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

A SaaS for invoicing: every organization has its own invoices, and a user is a member of one organization with the role owner, accountant or viewer. Build PUT /api/invoices/:id (TypeScript, Express, PostgreSQL), with which owner and accountant change the note, the due date and the items of an invoice that has not been sent yet. There is no code yet, so write the files as if the project existed, with tests.
