# Runner Fallback Action

[![Tests](https://github.com/acatoire/runner-fallback-action/actions/workflows/test.yml/badge.svg)](doc/development.md)
[![Configuration](https://img.shields.io/badge/doc-configuration-blue)](doc/configuration.md)
[![How it decides](https://img.shields.io/badge/doc-how_it_decides-blue)](doc/how-it-decides.md)
[![Token](https://img.shields.io/badge/doc-token-blue)](doc/token.md)
[![Security](https://img.shields.io/badge/doc-security-orange)](doc/security.md)
[![Test plan](https://img.shields.io/badge/doc-test_plan-blue)](doc/test-plan.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

A GitHub Action that picks the runner for your next jobs: a self-hosted runner when one is
available, with the shortest queue, or a GitHub-hosted runner when they are all too busy.

```mermaid
flowchart TD
  A[Job to route] --> B{Runner list readable?}
  B -- no --> F[Fallback runner<br/>if fallback-on-error]
  B -- yes --> C{Queue mode?<br/>max-queue-jobs, max-wait-minutes or tiers set}
  C -- no --> D{Primary runner online<br/>and enough idle?}
  D -- yes --> P[Primary labels]
  D -- no --> F2[Fallback runner]
  C -- yes --> E{Runners under every<br/>threshold set?}
  E -- none --> F2
  E -- some --> G[Shortest queue<br/>ties: tier order]
  G --> H[Primary labels + that runner's name]
```

## Usage

```yaml
jobs:
  route:
    runs-on: ubuntu-latest
    outputs:
      runner: ${{ steps.route.outputs.use-runner }}
    steps:
      - id: route
        uses: acatoire/runner-fallback-action@main   # pin a commit SHA in real use
        with:
          github-token: ${{ secrets.RUNNERS_READ_TOKEN }}
          organization: my-org
          primary-runner: self-hosted,mac
          fallback-runner: macos-latest
          max-queue-jobs: 5          # optional: queue mode
          fallback-on-error: true

  build:
    needs: route
    runs-on: ${{ fromJson(needs.route.outputs.runner) }}
    steps:
      - run: echo "Running on ${{ needs.route.outputs.runner }}"
```

Without `max-queue-jobs`, `max-wait-minutes` or `tiers`, the action behaves exactly like
upstream: primary labels if a primary runner is online (and idle, with `primaries-required`),
the fallback otherwise.

## Run it locally

```bash
npm ci
npm test
```

Not deployed: workflows use it with `uses:`. After a code change, rebuild `dist/` with
`npm run prepare` and commit it ([development](doc/development.md)).

## Credit

Fork of [mikehardy/runner-fallback-action](https://github.com/mikehardy/runner-fallback-action),
the successor of [jimmygchen/runner-fallback-action](https://github.com/jimmygchen/runner-fallback-action),
based on the pattern [described by @ianpurton](https://github.com/orgs/community/discussions/20019#discussioncomment-5414593).
Organization and enterprise support by @O-Mutt. MIT licensed.
