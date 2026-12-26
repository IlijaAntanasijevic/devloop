---
type: llm
focus: trace
weight: 1
---

Slika se gradi jednom u CI-ju i na server ide po digest-u (`image@sha256:...`), ne po pomerljivom tagu ni build-om na serveru (12-Factor V, CICD-SEC-9).
