# Development

[← README](../README.md)

## Setup

Node 24 (the version the action runs on).

```bash
npm ci
```

## Check

```bash
npm test        # jest: index.test.js (API calls mocked by URL) and queue.test.js (pure choice)
npm run lint    # eslint
npm run all     # lint + build + test
```

Each test that guards a rule says in a comment which defect makes it fail (`red if …`).
When you add one, put that defect back by hand once and see the test fail.

Queue mode has not run against live runners yet: see the [test plan](test-plan.md).

## Build

The action runs `dist/index.js`, built by `ncc` from `index.js` and `queue.js`. After a code
change:

```bash
npm run prepare
git add dist/
```

The `Check dist/` workflow rebuilds it on every pull request and fails if the committed
`dist/` differs.

## CI

| Workflow | What it checks |
|---|---|
| `units-test` (`test.yml`) | The unit tests, then the action itself against the repo's runners. Without the `TEST_GITHUB_TOKEN` secret, that second part exercises the error path (`fallback-on-error`). |
| `Check dist/` | The committed `dist/` matches the sources. |
| `CodeQL` | Static analysis. |

## Code map

- `index.js` — reads the inputs, classic mode (`checkRunner`), queue mode (`checkQueueRunner`), outputs.
- `queue.js` — queue mode: reading the queues, building the candidates, the choice, the summary table.
- `action.yml` — inputs, outputs, runtime.
