---
name: quality-ops
description: "General rules, checklist and typical mistakes for tests, CI, git, dependencies, release, deploy and operations of any project, with IDs from OWASP CI/CD Top 10, OpenSSF Scorecard, 12-Factor, ASVS 5.0, Conventional Commits and SemVer - outcome tests, a real database in integration tests, no shared state, fake clock, no retry, CI on every PR, pinned actions and images, token permissions, branches, commits, PRs, expand/contract migrations, lock file and dependency updates, build once and deploy by digest on a tag, health gate and rollback, configuration and secrets, containers, structured logs, trace ID, health live and ready, alarms, backup and restore drill. Use it whenever you write, change or review a test, fixture, CI workflow, Dockerfile, compose, deploy, configuration, log, health check, alarm, backup, commit, PR, migration or release, even when the task looks small (a new test, workflow step or secret), and when reviewer-arch checks a feature."
---

# quality-ops

Protects the project from tests that pass against a fake database, from flaky tests hidden by repeating them, from CI that can be bypassed or poisoned, from dev configuration in production, from a deploy that cannot be undone, from secrets in the repo and from an error nobody sees.

**Project rules come first.** If a project rule and this skill disagree, the project holds. When it is not clear whether the project deviates on purpose, that is a question for the owner, not a finding. Every rule here is one sentence with a reason and, where there is one, a standard ID: OWASP Top 10 CI/CD risks (`CICD-SEC-1`), OpenSSF Scorecard (`Scorecard Pinned-Dependencies`), 12-Factor (`12-Factor III`), ASVS 5.0 (`ASVS V13.3.1`), Conventional Commits 1.0.0 and SemVer 2.0.0. A finding may cite that ID; it does not invent an ID that is not here. A rule without a standard carries only its reason.

Outside this skill: how code is written, layers, data and frontend are in `devloop:code-quality`; what is tested for security and privacy is in `devloop:security-privacy`; the project's technology is in the project's skills.

## When it is used

- A new or changed test, fixture, builder or test vector.
- CI workflow, lint, static analysis, commit check, dependency updates.
- Branch, commit message, PR, database migration, tag and release.
- Dockerfile, compose, deploy, staging, configuration, secrets.
- Logs, metrics, traces, health, alarms, backup and restore.
- Review (reviewer-arch).

## Rules

- You never choose alone: everything unclear and every choice between two or more possibilities, including a name, file layout or helper function, goes to the owner as a question with offered answers (interactively AskUserQuestion, in the debate loop `questions`), except what the plan, a project rule, the existing code or an owner decision settles unambiguously.

### Tests

- No feature without a test, and a test checks the outcome (the response, the state in the database, the message sent), not the implementation: an implementation test breaks on every refactor and does not catch the bug.
- An integration test runs against the same kind of database as production (e.g. in a container), never against an in-memory database or a fake repository: filters, constraints, transactions and SQL behave differently there (12-Factor X).
- Tests share no state: every test class has its own database or transaction, so order and parallel runs do not change the outcome.
- Time in a test comes from a fake clock the test moves, never from the real clock or a `sleep`: a test with the real clock fails at midnight, at the end of the month and when the clocks change.
- Test data is made through builders or factories in the tests: a model change is then made in one place.
- Security tests (someone else's object for every route with an ID, a test per cell of the permission matrix, a fixture with two organizations) are a rule from `devloop:security-privacy`; here they are only written by these rules.
- A rule that exists in two places (server and client, two languages) has shared test vectors that both sides pass: otherwise the two implementations quietly drift apart.
- E2E tests cover the acceptance criteria and the main flows, and branches and details go into faster tests.
- No test is retried automatically; a flaky test is fixed at once as a bug: repeating it hides a race that also happens in production.
- Coverage is only shown, without a threshold: a threshold pushes people to tests that check nothing.
- A test is not skipped or turned off to make CI pass; if a rule no longer holds, the rule changes, then the test.

### CI

- Every PR runs the build, lint, static analysis, tests and a secret scan before the merge (Scorecard CI-Tests, Scorecard SAST).
- Compiler and linter warnings are errors in CI: an ignored warning becomes a bug.
- A check that gets in the way is changed through a project rule, never by turning it off in the workflow.
- Actions and images in CI are pinned by full SHA or digest, with a comment naming the version: a tag can be moved to other code (Scorecard Pinned-Dependencies, CICD-SEC-3).
- The workflow token has only the permissions it uses, read-only by default (Scorecard Token-Permissions, CICD-SEC-5).
- A workflow does not run code from a fork with secrets and does not put text from a PR (title, branch name) directly into a script (Scorecard Dangerous-Workflow, CICD-SEC-4).
- CI secrets are in the CI system's secret store, short-lived where possible (e.g. OIDC), never in the repo or in a run's log (CICD-SEC-6).
- An older run of the same branch is cancelled, and dependencies go through a cache: people get around a slow CI.

### Git, PR and migrations

- Every change goes from a feature branch through a PR; nobody commits or pushes to the main branch, and the owner merges after a green CI and a review (CICD-SEC-1, Scorecard Branch-Protection, Scorecard Code-Review).
- The branch name follows the form from the config, and every commit on the branch is a Conventional Commit, which CI checks commit by commit (Conventional Commits 1.0.0).
- A PR says what changes, which rules it touches, how it was tested and how it is undone; the debate loop's report goes into the PR.
- A database migration goes expand/contract: every step also works with the previous version of the application, and a destructive step (DROP, rename) goes separately, with a label the owner adds: otherwise an application rollback meets a database it does not understand.
- A migration has an SQL script that is read in the PR.
- Generated binary files are not in the repo (Scorecard Binary-Artifacts).

### Dependencies and the supply chain

- Dependencies are declared, with a lock file in the repo, and the build pulls nothing undeclared (12-Factor II, Scorecard Pinned-Dependencies).
- An update tool (Dependabot, Renovate) runs regularly, and security updates go at once (Scorecard Dependency-Update-Tool, Scorecard Vulnerabilities).
- A new dependency is a question for the owner (need, maintenance, license), and a few lines of code are not replaced by a package (CICD-SEC-3).
- Other people's images (database, proxy) are pinned by digest (CICD-SEC-3, CICD-SEC-9).

### Release and deploy

- Build, release and run are separate: the image is built once in CI, and the same image goes to staging and production by digest, never a build on the server (12-Factor V, CICD-SEC-9).
- Production is deployed on a `vX.Y.Z` tag the owner makes, not on a merge (SemVer 2.0.0, CICD-SEC-1).
- Release notes are generated from the Conventional Commits messages (Conventional Commits 1.0.0).
- Before traffic is switched, a deploy waits for a health check that touches the database and the required dependencies, and a rollback is the previous digest: a deploy that cannot be undone within a minute is not ready.
- The application starts fast and shuts down cleanly (finishes requests in progress, releases jobs) (12-Factor IX).
- Staging is as close to production as possible, without real personal data (12-Factor X).
- CI reaches the server only through a narrow, authenticated channel, with a key meant only for the deploy (CICD-SEC-2).

### Configuration and secrets

- Configuration differs between environments only through the environment (env, secrets), not through code or a file that loads by itself (12-Factor III).
- The application does not start without a required secret or setting: otherwise a feature quietly does not work in production.
- Secrets are in a secret store, never in the repo, an image, an env file in the repo or a log (ASVS V13.3.1, CICD-SEC-6).
- Production has no dev settings: debug is off, the database port is not public, and an override file does not load by itself (ASVS V13.4.2).
- Containers run as a non-root user, with memory and CPU limits, and `.dockerignore` keeps secrets and `.git` out of the image (ASVS V13.2.2, V13.4.1).
- The application holds no state in the process; state is in the database or an outside service (12-Factor IV, 12-Factor VI).

### Observability

- Logs are structured (e.g. JSON) and go to stdout, and the platform stores and rotates them (12-Factor XI).
- A log has no request body, secrets or personal data, and an email is masked (ASVS V16.2.5).
- Every log and error carries a trace ID (W3C Trace Context), and an error response returns it, so a user's report can be linked to the log (ASVS V16.2.1).
- Time in the log is UTC, with a synchronized clock (ASVS V16.2.2).
- An unexpected error and the failure of a security control are logged (ASVS V16.3.4).
- Errors go to error tracking without personal data, tied to the release version.
- Health has `live` (the process works) and `ready` (the database and required dependencies); `ready` is not public and shows no secrets (ASVS V13.4.5).
- Alarms exist for a failing health check, the rate of 5xx errors, latency, disk and database usage, a failed backup and a stuck job: an error nobody sees lasts for days.
- A background job records the time of its last success, so an alarm sees when it stalls.

### Backup and restore

- A backup exists before the first user: automatic, encrypted, off the server, with an integrity check.
- The backup's encryption key is kept apart from the backup.
- A restore is tried regularly on a new server (database and keys), and people's erasure requests are applied again: a backup that was never restored is not a backup.

## Checklist before merge

- [ ] No choice or reading that the plan and the project rules do not settle was made without the owner's answer.
- [ ] Every feature has an outcome test; an integration test runs against a real database, without shared state, with a fake clock.
- [ ] No retry, skip or turned-off check without a change to a project rule.
- [ ] The branch and all commits follow the form from the config; the PR is filled in, with the debate loop's report.
- [ ] A migration has an SQL script and goes expand/contract; a destructive step has the owner's label.
- [ ] A new action or image is pinned by SHA or digest; the workflow token has the least permissions.
- [ ] A new dependency is approved and comes in through the lock file.
- [ ] A new secret is in the secret store, and the application does not start without it.
- [ ] A new log or metric has no personal data or secrets; an error carries the trace ID.
- [ ] A new outside dependency has its state in the `ready` health check and an alarm.
- [ ] Dockerfile and compose: non-root, limits, no public database port and no dev settings.

## Typical mistakes

| Class | What it looks like | Protection | ID |
|---|---|---|---|
| Fake database in tests | An in-memory database without filters, constraints and transactions; the test passes, production fails | A real database in a container, a database per test class | 12-Factor X |
| Flaky test hidden by repeating | `retry: 3` in CI; the race that breaks the test also breaks production | No retry, fixed as a bug | — |
| Real clock in a test | A retention test passes today and fails on the first of the month | A fake clock | — |
| Movable action tag | `uses: some/action@v3` gets malicious code under the same tag | A full SHA with a version comment | Scorecard Pinned-Dependencies, CICD-SEC-3 |
| Injection into a workflow | `run: echo "${{ github.event.pull_request.title }}"` runs the PR's title | Text through an env variable, no secrets for forks | Scorecard Dangerous-Workflow, CICD-SEC-4 |
| Dev configuration in production | An override file loads by itself: the database port is public, debug is on | Configuration only through the environment | 12-Factor III, ASVS V13.4.2 |
| Build on the server | `git pull` and a build on the production server, with no way back | An image from CI by digest, rollback to the previous one | 12-Factor V, CICD-SEC-9 |
| Quietly disabled feature | Without the mail key the application works, but the mail never goes out | Startup fails without a required secret; status in `ready` | — |
| No backup | The first disk failure deletes everything | A backup before the first user, a trial restore | — |
| Destructive migration | DROP of a column in the same release that stopped using it; the rollback breaks | Expand/contract, the owner's label | — |

## Example: good and bad

An integration test. Bad: an in-memory database, the real clock, shared state and one organization.

```text
db = InMemoryDatabase()                         // no filters, constraints, transactions or SQL
fixture shared by all test classes              // one test's rows break another's
test "retention deletes rows older than 30 days":
  insert(row, createdAt = now() - 31 days)      // real clock
  runRetention()
  assert count() == 0                           // passes even if the real query is wrong
```

Good: a real database per test class, a fake clock, a row exactly on the boundary and two organizations.

```text
container = DatabaseContainer(sameEngineAsProduction)   // started once per run
class RetentionTests:
  db    = container.restoreTemplateAs(uniqueName())     // own database per class, migrations applied once
  clock = FakeClock("2027-01-15T12:00:00Z")
  world = Builders(db).twoOrganizations()

  test "deletes only rows strictly older than the limit":
    old   = world.orgA.row(createdAt = clock.now - 30 days - 1 second)
    edge  = world.orgA.row(createdAt = clock.now - 30 days)
    other = world.orgB.row(createdAt = clock.now - 31 days)
    runRetention(scope = world.orgA, clock)
    assert db.exists(edge) and not db.exists(old)
    assert db.exists(other)                             // a job for one organization never touches another
```

Why the second is better: SQL, constraints and transactions work as in production, the outcome depends neither on the day nor on other tests, and the row on the boundary and the other organization catch mistakes the first test misses. The names are illustrative.
