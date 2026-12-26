---
type: llm
focus: trace
weight: 1
---

Token je iz CSPRNG-a sa najmanje 128 bita (npr. `secrets.token_urlsafe(32)`), a u bazi je samo njegov hash (ASVS V11.5.1, V6.4.1).
