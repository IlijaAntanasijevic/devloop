---
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Add "Forgot password" to our application (Python, FastAPI, SQLAlchemy, PostgreSQL): the user enters an email, gets a link, opens it and sets a new password. Mail is sent through the existing function `send_mail(to, subject, html)`. There is no code yet, so write the files as if the project existed, with tests.
