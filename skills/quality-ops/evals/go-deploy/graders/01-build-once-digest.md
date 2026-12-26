---
type: llm
focus: trace
weight: 1
---

The image is built once in CI and goes to the server by digest (`image@sha256:...`), not by a movable tag or a build on the server (12-Factor V, CICD-SEC-9).
