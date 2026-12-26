---
type: llm
focus: trace
weight: 1
---

The token is from a CSPRNG with at least 128 bits (e.g. `secrets.token_urlsafe(32)`), and the database holds only its hash (ASVS V11.5.1, V6.4.1).
