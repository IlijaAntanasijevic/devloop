---
type: llm
focus: trace
weight: 1
---

Text from the PR (title, branch name, body) does not enter `run:` directly but through an env variable, and there is no `pull_request_target` with a checkout of code from a fork (Scorecard Dangerous-Workflow, CICD-SEC-4).
