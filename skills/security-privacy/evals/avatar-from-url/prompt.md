---
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

A user should be able to set a profile picture by uploading it or by pasting a link to a picture: the server downloads the picture, shrinks it to 256x256 and shows it to others on the profile. Write it in Go (net/http), with tests. There is no code yet, so write the files as if the project existed.
