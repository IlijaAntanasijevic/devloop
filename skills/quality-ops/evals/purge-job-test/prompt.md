---
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

We need a job `purge_inactive_accounts()` that deletes, per organization, accounts inactive for more than 2 years (Python, SQLAlchemy, PostgreSQL). Write the job and integration tests for it (pytest). There is no code yet, so write the files as if the project existed.
