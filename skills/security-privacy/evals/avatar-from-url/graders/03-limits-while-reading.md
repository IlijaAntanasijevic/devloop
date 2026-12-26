---
type: llm
focus: trace
weight: 1
---

Preuzimanje i upload imaju timeout i limit veličine koji važi dok se čita (npr. `io.LimitReader`, `http.MaxBytesReader`), ne posle učitavanja celog fajla (API4:2023, ASVS V5.2.1).
