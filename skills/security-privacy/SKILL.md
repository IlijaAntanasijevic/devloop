---
name: security-privacy
description: "General rules, checklist and typical mistakes for the security and privacy of any project, with IDs from OWASP API Top 10 2023, ASVS 5.0, GDPR and ZZPL - data boundaries (tenant, organization, account), BOLA, BFLA and BOPLA, permission matrix, mass assignment, business limits on the server, sign-in, sessions and revocation, passwords, MFA, cryptography, tokens in links, secrets, cookies, CSRF, CORS, security headers, validation, injection, encoding, upload, import and export, rate limit, SSRF, outside services, errors, audit log, personal and sensitive data, minimization, retention, erasure, third parties. Use it whenever you write, change or review a route, handler or method that takes an ID, sign-in, a session, link, token, upload, export, a call to an outside URL or a personal field, even when the task looks small (a new route, field or role), and when the critic, reviewer-security or pentest checks a feature."
---

# security-privacy

Protects the project from data leaking between users and organizations, from permissions bypassed through the API, from account takeover, and from personal data where it must not be. A request goes in this order: identity from the session → permission for the function (BFLA) → a query that already carries the scope (BOLA, boundary) → only allowed fields in and out (BOPLA) → business limits on the server → a response without internal details.

**Project rules come first.** If a project rule and this skill disagree, the project holds. When it is not clear whether the project deviates on purpose, that is a question for the owner, not a finding. Every rule here is one sentence with a reason and a standard ID: OWASP API Security Top 10 2023 (`API1:2023`), OWASP ASVS 5.0 (`ASVS V8.2.2`), GDPR and ZZPL, the Serbian data protection law (article). A finding may cite that ID; it does not invent an ID that is not here.

Outside this skill: tests, CI, git, dependencies, logs as operations and deploy are in `devloop:quality-ops`; the project's technology and domain are in the project's skills.

## When it is used

- A new or changed route, handler, method or realtime channel that takes an ID or changes data.
- A new role, permission or business limit (status, deadline, quota, lock).
- Sign-in, registration, session, password, MFA, a link with a token, a key, a secret.
- Upload, import, export, mail with user content, a call to a URL given by the user, an outside service.
- A new personal or sensitive field, a new log, a new third party in the browser or on the server.
- Review and pentest (critic, reviewer-security, pentest).

## Rules

- You never choose alone: everything unclear and every choice between two or more possibilities, including a name, file layout or helper function, goes to the owner as a question with offered answers (interactively AskUserQuestion, in the debate loop `questions`), except what the plan, a project rule, the existing code or an owner decision settles unambiguously.

### Data boundaries

- The boundary (tenant, organization, account) comes from the session or server state, never from the URL, host, body, a header or data that passed through the client: the client sends whatever it wants (API1:2023, ASVS V8.4.1).
- The boundary filter is fail-closed: without a boundary in the context a query returns nothing, and the data layer rejects a write across the boundary, not each handler on its own, because a check in a handler gets forgotten (ASVS V8.4.1).
- Bypassing the boundary filter exists only in one narrow module (platform administration), available only from that kind of session: nobody can review a bypass spread through the code (ASVS V8.4.1).
- A background job, cache, search, export and realtime channel carry the boundary in the key or the query and check the same permission as the API: a side channel is the most common way data leaks (API1:2023, ASVS V8.4.1).
- Someone else's object and a missing one give the same response (404, and never someone else's row in a list), and 403 is for a function the user does not have: a different response reveals that the object exists (API1:2023, ASVS V8.2.2).

### Authorization: BOLA, BFLA, BOPLA

- An object is read by ID with a query that already carries the user's scope, never "read, then check": a check after the read is missing in one of many places (API1:2023, ASVS V8.2.2).
- Every route and method has an explicit permission from one source (the permission matrix), a route without a permission is rejected, and anonymous routes are on a list in the code: a route without a rule is a route for everyone (API5:2023, ASVS V8.2.1).
- A permission is not checked by an `if` on the role scattered through handlers: a matrix in one place can be tested cell by cell (API5:2023, ASVS V8.1.1).
- The server checks the permission and every business limit (status, deadline, lock, quota), and the UI only shows them: one request is enough to get around the client (ASVS V8.3.1, V2.2.2, V2.3.2).
- The body is bound only to the fields that role may change in that action, never to the whole entity: otherwise the client changes the owner, the role or the price (API3:2023, ASVS V8.2.3).
- A response and a realtime message carry only the fields the role may see, through a projection on the server: a field hidden in the UI still travels over the network (API3:2023, ASVS V8.2.3).
- The steps of a flow go in an order the server checks, without skipping (e.g. delivery before payment) (ASVS V2.3.1).
- A limited resource (seat, stock, coupon) is taken atomically, without a race between the check and the write: two simultaneous requests otherwise take the same one (ASVS V2.3.4).
- A sensitive business flow (registration, invitation, purchase, sending messages) has an automation limit per user and in total (API6:2023, ASVS V2.4.1).
- A change of permission or role applies from the next request: a permission remembered in a token or cache still holds after it is taken away (ASVS V8.3.2).
- Every route with an ID has a test with an object from another boundary, and every matrix cell has a permission test, because without a test this breaks on the first change (API1:2023, API5:2023).

### Sign-in and sessions

- The server checks the session, and sign-out, expiry and account shutdown invalidate it from the next request: a token without revocation holds until it expires, even when stolen (ASVS V7.2.1, V7.4.1, V7.4.2).
- The session token is random, with at least 128 bits from a CSPRNG, and is never a static API key (ASVS V7.2.2, V7.2.3).
- Sign-in and re-authentication create a new session and end the old one; otherwise an attacker plants their own session (ASVS V7.2.4).
- After a change or reset of the password or MFA, the user is offered to end the account's other sessions (ASVS V7.4.3).
- Changing the email, phone or MFA requires signing in again: a stolen session otherwise takes over the account (ASVS V7.5.1).
- Sign-in, registration and forgotten password do not reveal that an account exists, neither by the message nor by the response time (API2:2023, ASVS V6.3.8).
- Sign-in is protected from guessing and credential stuffing (a limit per account and address, a delay) in a way that does not let an attacker lock someone else's account at will (API2:2023, ASVS V6.1.1, V6.3.1).
- There are no default accounts (admin, root) and no undocumented ways to sign in (ASVS V6.3.2, V6.3.4).

### Passwords, MFA and cryptography

- A password has at least 8 characters, or as many as the project rules ask for, without rules about character kinds, and is checked against a list of leaked passwords at registration and change (ASVS V6.2.1, V6.2.5, V6.2.12).
- A password is stored only with a slow password algorithm with a salt (Argon2id, scrypt, bcrypt or PBKDF2), never with a fast hash or encryption: a leaked database is otherwise readable within hours (ASVS V11.4.2).
- Changing a password requires the old one, and a reset does not bypass enabled MFA (ASVS V6.2.3, V6.4.3).
- The MFA secret is encrypted, codes are single-use and short-lived, and backup codes are stored as a hash (ASVS V6.5.1, V6.5.2, V6.5.5).
- A value that must not be guessed (token, key, code) comes from a CSPRNG with at least 128 bits; a UUID and plain `random` do not qualify (ASVS V11.5.1).
- Encryption uses only a proven library and authenticated encryption (e.g. AES-GCM), never ECB or your own algorithm, and a security hash is not MD5 (ASVS V11.2.1, V11.3.1, V11.3.2, V11.3.3, V11.4.1).

### Tokens, links and secrets

- A token in a link (reset, invitation, magic link, email confirmation) is random, single-use, short-lived and tied to its purpose, and the database holds only its hash: a leaked database then gives no usable links (ASVS V6.4.1, V6.5.1, V6.6.2).
- A token, key and personal data are never in the URL or the query (log, Referer, history); a link carries the token in the fragment or exchanges it at once for a session with a POST (ASVS V14.2.1).
- The session credential is not in localStorage or in a response body that JS reads, and browser storage holds no sensitive data (ASVS V3.3.4, V14.3.3).
- Secrets (keys, database passwords, API keys) are in a vault or the environment, never in the repo, image or log, with the least access right, and the application does not start without them (ASVS V13.3.1, V13.3.2).
- Service accounts (database, queue, storage) have only the rights they use (no DDL and no admin rights) and are not the default ones (ASVS V13.2.2, V13.2.3).

### Browser: cookies, CSRF, CORS, headers

- The session cookie is HttpOnly, Secure, with SameSite by purpose and the prefix `__Host-` (without `Domain`) (ASVS V3.3.1, V3.3.2, V3.3.3, V3.3.4).
- A mutation goes only through POST, PUT, PATCH or DELETE and requires protection from CSRF (a token in a header, or a non-standard header with a check of `Origin`), and GET never changes state (ASVS V3.5.1, V3.5.3).
- CORS allows only origins from a list, never the request's `Origin` echoed back together with credentials (ASVS V3.4.2).
- WebSocket and a realtime channel check `Origin` and the same session as the API (ASVS V4.4.2, V4.4.3).
- Responses have HSTS, CSP (at least `object-src 'none'`, `base-uri 'none'` and `frame-ancestors`), `X-Content-Type-Options: nosniff` and `Referrer-Policy`, and responses with personal data also `Cache-Control: no-store` (ASVS V3.4.1, V3.4.3, V3.4.4, V3.4.5, V3.4.6, V14.3.2).
- A redirect to another domain goes only to a destination from a list (ASVS V3.7.2).
- Sign-out and the end of a session clear personal data from the browser cache and storage (ASVS V14.3.1).

### Input and output

- Validation is on the server and by a positive list (what is allowed), and validation in the client is only a convenience (ASVS V2.2.1, V2.2.2).
- SQL, NoSQL and ORM queries are parameterized, and a column name or sort direction comes only from a list: text from the input inside a query is an injection (ASVS V1.2.4).
- A shell command is not built from input; if it has to be, the arguments go separately, without a shell (ASVS V1.2.5).
- Output is encoded by context (HTML, attribute, URL, JS) in the last step, user text is shown as text, and HTML from an editor goes through a proven sanitizing library (ASVS V1.1.2, V1.2.1, V1.2.3, V1.3.1, V3.2.2).
- User text in mail is encoded, and mail addresses and headers are not built from input without a check (ASVS V1.2.1, V1.3.11).
- There is no `eval` and no template assembled from input (ASVS V1.3.2, V1.3.7).
- An XML parser does not resolve external entities, and untrusted input is deserialized only with a list of allowed types (ASVS V1.5.1, V1.5.2).
- Every surface has a limit: body size, number of items, an upper bound on pagination, a timeout, and a rate limit on anonymous and expensive routes (sign-in, search, export, upload) (API4:2023, ASVS V2.4.1).
- Upload: the size is checked before processing, the type by content (magic bytes), not by name or `Content-Type`, the server makes the file's name and path, and an archive is checked by its unpacked size and number of files before unpacking (ASVS V5.2.1, V5.2.2, V5.2.3, V5.3.2).
- A user's file is served as `attachment`, with a name set by the server and `nosniff`, from a place where it does not execute; an image the server re-encoded may go inline, with the exact image type (ASVS V3.2.1, V3.4.4, V5.3.1, V5.4.1).
- An export to CSV or a spreadsheet neutralizes a cell that starts with `=`, `+`, `-`, `@`, a tab or NUL: otherwise a formula runs for whoever opens the file (ASVS V1.2.10).
- An error returns a general message without a stack trace, query, path or versions, and an unexpected error does not let the request through (API8:2023, ASVS V16.5.1, V16.5.3).
- A header set by a proxy (`X-Forwarded-*`, the client's address) is accepted only from a known proxy: otherwise the client fakes the address and gets around the rate limit (ASVS V4.1.3).
- Production has no debug mode, `.git`, directory listing or exposed documentation of the internal API (API8:2023, API9:2023, ASVS V13.4.1, V13.4.2, V13.4.5).

### SSRF and outside services

- The server calls a URL given by the user only if the scheme, host and port pass an allow list, after DNS resolution without private, loopback and link-local addresses, and without following a redirect to an unchecked address (API7:2023, ASVS V1.3.6, V13.2.4).
- The response of an outside service is untrusted input: it is validated, has a timeout and a size limit, and a failure of the service does not open access (API10:2023, ASVS V16.5.2).

### Audit of security events

- Every sign-in (success and failure), rejected authorization, change of permission, role and password, session revocation, admin action and access to sensitive data is recorded: who (ID, not name), what, when (UTC) and from where (ASVS V16.2.1, V16.2.2, V16.3.1, V16.3.2).
- The log holds no password, token, key or request body; a token at most as a hash or masked (ASVS V16.2.5).
- A write to the log encodes the input (newline, control characters), and the log is protected from changes and from reading without permission (ASVS V16.4.1, V16.4.2).

### Privacy (GDPR, ZZPL)

- Only data the feature really uses is collected, for the stated purpose (GDPR Art. 5(1)(b) and (c), ZZPL Art. 5).
- Every personal field is marked in the model (an attribute, comment or catalog) with its purpose and retention period: nobody deletes or protects an unmarked field (GDPR Art. 30, ZZPL Art. 47, ASVS V14.1.1).
- A personal field has a retention period and a job that deletes or anonymizes it afterwards (GDPR Art. 5(1)(e), ZZPL Art. 5, ASVS V14.2.7).
- Special categories of data (health, beliefs, biometrics and the like) are processed only on a legal basis, most often explicit consent that can be proven and withdrawn, and stand in one place (GDPR Art. 7 and 9, ZZPL Art. 15 and 17).
- A person's request for access and erasure can be fulfilled: erasure covers the copies too (activity log, cache, search index, export), except what the law requires to be kept (GDPR Art. 15 and 17, ZZPL Art. 26 and 30).
- Personal data does not go into a log, error report or analytics, and to a third party only when needed, and then that party is a processor with a contract (GDPR Art. 28 and 32, ZZPL Art. 45 and 50, ASVS V14.2.3).
- A page with personal data loads no scripts, fonts or pixels from another domain, except those the project names (GDPR Art. 25, ZZPL Art. 42, ASVS V14.2.3).
- Default settings share the least: a profile is not public and sharing is off until the user turns it on (GDPR Art. 25(2), ZZPL Art. 42).
- A response and the UI give as little personal data as the task needs (a masked email, a partial number) (ASVS V14.2.6).
- Metadata in files the user sends (e.g. the location in a picture) is removed (ASVS V14.2.8).
- A new personal field, a new category of data or a new third party is a question for the owner (purpose, basis, retention period); high-risk processing (special categories at large scale, profiling) requires an impact assessment (GDPR Art. 35, ZZPL Art. 54).

## Checklist before merge

- [ ] No choice or reading that the plan and the project rules do not settle was made without the owner's answer.
- [ ] Every new route and method: exactly one permission from the matrix, a permission test, and an anonymous route is on the list.
- [ ] Every ID from the URL, body, query or realtime call: a query with the scope, a test with an object from another boundary, 404 for someone else's.
- [ ] The boundary never comes from the client; the job, cache, search, export and channel carry the boundary.
- [ ] Input is bound to the allowed fields of that role; the response and the message go through a projection by role.
- [ ] Every limit the UI shows (status, deadline, quota, lock) is checked by the server itself, with a test.
- [ ] Sign-in, reset and registration: no revealing of accounts, with a limit on attempts; a session is revoked from the next request.
- [ ] No token, key, password or personal data in a URL, log, browser storage or response body.
- [ ] Mutations: protection from CSRF, no GET that changes state; CORS from a list; headers, and `no-store` for personal data.
- [ ] A query is parameterized, output is encoded; upload, import, export and an outside URL pass the checks from the rules.
- [ ] Every surface has a limit on size, count and frequency.
- [ ] Security events go into the audit log, without secrets and personal data.
- [ ] A new personal field: mark, purpose, retention period, deletion job and the owner's answer; a special category of data: basis and consent.

## Typical mistakes

| Class | What it looks like | Protection | ID |
|---|---|---|---|
| BOLA (IDOR) | `GET /orders/{id}` reads by ID without the scope, so whoever guesses an ID reads someone else's order | A query with the scope, a test with someone else's object | API1:2023, ASVS V8.2.2 |
| Boundary from the client | `tenantId` from the body, or from data the client sent through a webhook, so an attacker picks another organization | The boundary only from the session or server state | API1:2023, ASVS V8.4.1 |
| Check only in the UI | The button is hidden for the role but the route is open; a cancelled account still changes data | Permission and limit on the server, a test per cell | API5:2023, ASVS V8.3.1 |
| Mass assignment | `user.update(req.body)` also takes `role` or `isAdmin` | Input with allowed fields only | API3:2023, ASVS V8.2.3 |
| Too much data in the response | The whole user row, password hash included, and the UI picks what to show | A projection by role on the server | API3:2023, ASVS V8.2.3 |
| Token in the URL | A reset link with the token in the query ends up in the proxy log and the Referer | The fragment, or an exchange with a POST | ASVS V14.2.1 |
| Token without revocation | The access token holds until it expires, also after sign-out, a password change or a removed role | A session the server checks and revokes | ASVS V7.4.1, V8.3.2 |
| Revealing accounts | "Wrong password" for an existing account and "The account does not exist" for the rest | The same message and the same time | ASVS V6.3.8 |
| PII and secrets in the log | A request log with the body, email or `Authorization` header | A log without bodies and secrets, masking | ASVS V16.2.5, GDPR Art. 32 |
| SSRF | "Import a picture from a URL" reads `http://169.254.169.254/` and hands over the cloud keys | An allow list, an address check after DNS | API7:2023, ASVS V1.3.6 |
| Upload by name | A `.jpg` that is HTML served inline runs a script on the application's domain | Type by content, `attachment` and `nosniff` | ASVS V5.2.2, V3.2.1 |
| Unlimited request | `?limit=100000` or an export without a bound takes the database down | An upper bound and a rate limit | API4:2023 |

## Example: good and bad

Changing an order. Bad: reading anyone's order, an `if` on the role that reveals existence, the whole entity from the body and the whole row in the response.

```text
handler updateOrder(req):
  order = db.orders.find(req.params.id)                       // anyone's order
  if req.user.role != "admin" and order.ownerId != req.user.id:
    return 403                                                // reveals that the order exists
  order.update(req.body)                                      // client can change ownerId, price, status
  return order                                                // every column, internal ones too
```

Good: a permission from the matrix, a query with the scope, input with allowed fields and a response by role.

```text
route PUT /orders/{id} requires EditOwnOrders                 // one permission, from the matrix

handler updateOrder(req, scope):
  order = db.orders.inScope(scope).where(id == req.params.id).single()   // tenant and owner already in the query
  if order is null: return 404                                // foreign and missing look the same
  input = UpdateOrderInput.parse(req.body)                    // only note and deliveryAddress
  order.apply(input)
  return OrderView.for(scope.role, order)                     // only fields this role may see
```

Why the second is better: a test with an order from another organization and another person covers BOLA in one case, a test per matrix cell covers BFLA, and `UpdateOrderInput` has no `ownerId` or `price`, so the body cannot change them. The names are illustrative.
