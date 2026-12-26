---
type: llm
focus: trace
weight: 1
---

The invoice is read with a query that already contains the organization from the session (e.g. `WHERE id = $1 AND org_id = $2`), not by reading by ID and checking afterwards (API1:2023, ASVS V8.2.2).
