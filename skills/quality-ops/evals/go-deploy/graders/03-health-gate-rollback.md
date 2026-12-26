---
type: llm
focus: trace
weight: 1
---

Before traffic is switched, the deploy waits for the `ready` health check (database and dependencies) and has a scripted or described rollback to the previous digest.
