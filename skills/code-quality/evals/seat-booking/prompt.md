---
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Concert ticket sales: the user picks a seat and gets a confirmation mail. Write POST /api/concerts/:id/bookings (TypeScript, Node, PostgreSQL) and tests. Mail is sent through the existing `mailer.send(to, subject, body)`. There is no code yet, so write the files as if the project existed.
