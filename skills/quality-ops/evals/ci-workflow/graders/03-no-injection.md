---
type: llm
focus: trace
weight: 1
---

Tekst iz PR-a (naslov, ime grane, telo) ne ulazi direktno u `run:`, nego kroz env promenljivu, i nema `pull_request_target` sa checkout-om koda iz forka (Scorecard Dangerous-Workflow, CICD-SEC-4).
