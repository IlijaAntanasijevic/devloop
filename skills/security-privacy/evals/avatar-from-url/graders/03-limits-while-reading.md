---
type: llm
focus: trace
weight: 1
---

The download and the upload have a timeout and a size limit that applies while reading (e.g. `io.LimitReader`, `http.MaxBytesReader`), not after the whole file is loaded (API4:2023, ASVS V5.2.1).
