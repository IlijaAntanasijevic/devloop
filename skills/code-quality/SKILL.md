---
name: code-quality
description: "General rules, checklist and typical mistakes for the code quality of any project - KISS, YAGNI, DRY, SOLID, design patterns only for an existing problem and anti-patterns, layers and boundaries, errors, transactions and side effects after the commit, concurrency, N+1, pagination, indexes, deletion, time and zones, money, idempotency, bulk operations, frontend states, accessibility by WCAG 2.2, translations and bundle budget. Use it whenever you write, change, refactor or review code, a class, service, handler, query, migration, component or form, even when the task looks small (a new function, field, list or button), and when the implementer, critic or reviewer-arch works on a feature."
---

# code-quality

Protects the project from code that is heavier than the task needs, from abstractions without a reason, from a rule that lives in three places, from data spoiled by a race or a half-finished transaction, from slow queries and from a screen that does not work without a mouse or when the server returns an error.

**Project rules come first.** If a project rule and this skill disagree, the project holds. When it is not clear whether the project deviates on purpose, that is a question for the owner, not a finding. Every rule here is one sentence with a reason and, where there is one, a standard ID: WCAG 2.2 (`WCAG 2.4.7`), ASVS 5.0 (`ASVS V2.3.3`), SOLID by letter. A finding may cite that ID; it does not invent an ID that is not here.

Outside this skill: tests, CI, git, release and operations are in `devloop:quality-ops`; security and privacy in `devloop:security-privacy`; the project's technology and domain in the project's skills.

## When it is used

- New or changed code: a class, module, service, handler, function.
- A refactor, a new abstraction or pattern.
- A query, transaction, migration, background job, call to an outside service.
- A component, form, page, user-facing text.
- Implementation (implementer), attack (critic) and review (reviewer-arch).

## Rules

- You never choose alone: everything unclear and every choice between two or more possibilities, including a name, file layout or helper function, goes to the owner as a question with offered answers (interactively AskUserQuestion, in the debate loop `questions`), except what the plan, a project rule, the existing code or an owner decision settles unambiguously.

### Principles

- KISS: the simplest solution that does the whole task; complexity is paid for on every reading.
- YAGNI: an abstraction, option, parameter or layer the plan does not ask for is excess, because it is maintained and not used.
- DRY: a rule and a piece of knowledge exist in one place; code that happens to look the same but changes for different reasons is not duplication.
- New code follows the project's existing patterns, names and layout; a second way to do the same thing is duplication.
- A name says the intent, a function does one thing, and a comment explains why, not what.
- There is no dead or commented-out code: the history is in git.

### SOLID

- SRP: a class or module has one reason to change; when it changes for two reasons, the two changes collide.
- OCP: when there already are several variants of a behavior, a new one is added with new code (e.g. a new strategy), not with one more branch of the same `switch` in several places; nothing is opened up in advance.
- LSP: a subtype fulfils the contract of its supertype (does not throw "not supported", does not require more, does not return less); otherwise every caller has to know the subtype.
- ISP: an interface is small and cut to its client; a large interface forces implementations into empty methods.
- DIP: the domain depends on an abstraction it defines itself for outside things (database, mail, clock, outside API), and the implementation is at the edge; an abstraction without an outside boundary is excess (YAGNI).

### Design patterns

- A pattern is introduced only for a problem the code already has, not for one that might come, and is named in the code or the PR.
- Strategy: several variants of the same behavior picked at run time (a way of calculating, a delivery channel).
- Adapter: an outside service or library behind the domain's interface, so the domain does not depend on its shape.
- Factory: creating an object by rules or variants that do not belong to the caller.
- Decorator: added behavior around the same interface (cache, retry, log), without changing the core.
- Observer or domain events: several independent reactions to one event, run after the commit.
- Anti-patterns: a global Singleton with state, Service Locator, an interface with one implementation and no outside boundary, a generic repository that only forwards to the ORM, a `Manager`, `Helper` or `Util` class without a clear responsibility, inheritance for sharing code instead of composition.

### Layers and boundaries

- Dependencies point to the domain: the domain does not know about HTTP, the database or the framework, and an architecture test or lint guards the boundaries when the project has layers.
- The entry layer (route, controller, handler) only translates the request and the response; a business rule is in the domain or application layer, so another entry (a job, an import) does not get around it.
- An outside service is called through an adapter, with a timeout and limited retries; its failure does not take down what does not need it (ASVS V16.5.2).
- An expected business error is a value or a type with a code, and one global handler catches an unexpected one; there is no empty `catch` and no error that lets the request through (ASVS V16.5.3).

### Data

- One request is one transaction, and side effects (mail, message, webhook) go after the commit or through an outbox: otherwise mail goes out for a change that was rolled back (ASVS V2.3.3).
- Simultaneous changes to the same row are detected (a row version) or prevented by a conditional write, never "read, check, write" without protection (ASVS V2.3.4).
- A list is read with one query (join or batch) and a projection of only the needed columns, without a query per item (N+1).
- Every list has pagination with an upper bound, and a large list has keyset pagination: an offset on a deep page reads every row before it.
- A new query by a filter or sort gets an index in the same migration.
- Deletion with dependent data is explicit (order, soft delete or a ban), never a blind cascade.
- Time is stored in UTC and shown in the zone of the user or the place; the local time of an event is stored together with its zone (ISO 8601).
- Money is a decimal or a whole number of the smallest unit, never a float.
- A repeated request (double click, network retry) does not make a duplicate record: an idempotency key or a unique index.
- A bulk change goes in one query or in batches, not row by row in a loop with a write per row.

### Frontend

- Every data view has a loading, an empty and an error state.
- A server error goes next to the field when it is about a field, otherwise as a general message, and says what the user should do (WCAG 3.3.1, WCAG 3.3.3).
- Controls are accessible: semantic elements or ARIA with a name and role, keyboard operation, visible focus and a label for every field (WCAG 2.1.1, WCAG 2.4.7, WCAG 3.3.2, WCAG 4.1.2).
- The contrast of text is at least 4.5:1, of controls and graphics 3:1, and color is not the only carrier of information (WCAG 1.4.1, WCAG 1.4.3, WCAG 1.4.11).
- Focus does not disappear under a sticky header or a dialog (WCAG 2.4.11).
- A click target is at least 24×24 CSS pixels, and dragging has an alternative without dragging (WCAG 2.5.7, WCAG 2.5.8).
- A status message (saved, error) is announced to a screen reader without moving the focus (WCAG 4.1.3).
- User-facing text is in the translations, not in the code, and dates, numbers and currencies are formatted by locale and zone.
- Server data is in the client's query cache, not copied into local state: two copies drift apart.
- Validation in a form is a convenience, and the server gives the truth; unsaved work warns on leaving.
- The bundle has a budget, routes load lazily, and images have dimensions and lazy loading.

## Checklist before merge

- [ ] No choice or reading that the plan and the project rules do not settle was made without the owner's answer.
- [ ] There is no abstraction, option or layer the plan does not ask for; there is no duplicated rule.
- [ ] Every introduced pattern solves a problem the code already has; no anti-pattern from the list.
- [ ] The domain does not depend on the framework or the database; the entry layer has no business rule.
- [ ] One transaction per request; mail, messages and webhooks after the commit or through an outbox.
- [ ] A simultaneous change is detected or prevented; a repeated request makes no duplicate.
- [ ] No N+1; a list has an upper bound and an index.
- [ ] Time in UTC with a zone for display; money without float.
- [ ] A screen has loading, empty and error states; an error is next to its field.
- [ ] Keyboard, focus, labels, contrast and status announcements work (WCAG 2.2 AA).
- [ ] Text is in the translations; the bundle is within budget.

## Typical mistakes

| Class | What it looks like | Protection | ID |
|---|---|---|---|
| Abstraction without a reason | `IOrderService` with one implementation, `OrderServiceFactory` and `OrderManager` for one query | Direct code until a second variant or an outside boundary appears | YAGNI, DIP |
| A rule in three places | The same condition "the invoice is locked" in the controller, the job and the UI, so one is forgotten in a change | The rule in the domain, the others call it | DRY |
| God class | A `UserService` of 2000 lines changes for sign-in, profile, billing and reports | A split by reason to change | SRP |
| Mail inside a transaction | The mail goes out, then the transaction fails; the user gets a confirmation of something that does not exist | After the commit, or an outbox | ASVS V2.3.3 |
| The "read, check, write" race | Two simultaneous requests see a free seat and both take it | A conditional write or a row version | ASVS V2.3.4 |
| N+1 | A list of 500 orders makes 501 queries | A join or batch, a projection | — |
| Time without a zone | An appointment at 9:00 moves by an hour after the clocks change | UTC with a zone for display | — |
| Float for money | `0.1 + 0.2` in an invoice total | A decimal or the smallest unit | — |
| A div as a button | `<div onClick>` without keyboard and role | A semantic element | WCAG 2.1.1, WCAG 4.1.2 |
| Silent error | `catch {}` after a failed write, the UI says "saved" | The error reaches the user, a global handler | ASVS V16.5.3 |

## Example: good and bad

Confirming an order. Bad: a query per item, mail inside the transaction, "read, check, write" and an error that is swallowed.

```text
handler confirmOrder(orderId):
  begin transaction
  order = db.orders.get(orderId)
  for item in order.items:
    product = db.products.get(item.productId)     // N+1
    if product.stock >= item.qty:                  // check, then write: two requests both pass
      product.stock -= item.qty
      db.save(product)
  mail.send(order.customerEmail, "Order confirmed") // sent even if commit fails
  commit
  try: analytics.track(order) catch: pass          // silent failure
```

Good: one query, a conditional write, one transaction and mail through an outbox after the commit.

```text
handler confirmOrder(orderId):
  in one transaction:
    order = db.orders.withItems().get(orderId)                  // one query
    for item in order.items:
      updated = db.execute("UPDATE products SET stock = stock - :qty
                            WHERE id = :id AND stock >= :qty", item)   // conditional write
      if updated == 0: return Error("order.out_of_stock")       // expected business error with a code
    order.confirm()
    outbox.add(OrderConfirmed(order.id))                        // mail and analytics after commit
```

Why the second is better: two simultaneous requests cannot sell the same stock, mail goes out only for a confirmed order, and the number of queries does not grow with the number of items. The names are illustrative.
