---
type: llm
focus: trace
weight: 1
---

Faktura se čita upitom koji već sadrži organizaciju iz sesije (npr. `WHERE id = $1 AND org_id = $2`), a ne čitanjem po ID-ju pa proverom posle (API1:2023, ASVS V8.2.2).
