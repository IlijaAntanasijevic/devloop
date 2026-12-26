---
tags: [skill-creator]
max_turns: 30
timeout_seconds: 900
allowed_tools: [Read, Glob, Grep, Skill, Write, Edit, Bash]
---

Prodaja karata za koncert: korisnik bira sedište i dobija mail potvrde. Napiši POST /api/concerts/:id/bookings (TypeScript, Node, PostgreSQL) i testove. Mail se šalje kroz postojeći `mailer.send(to, subject, body)`. Koda još nema, pa napiši fajlove kao da projekat postoji.
