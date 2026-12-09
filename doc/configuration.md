# Configuration

[← README](../README.md)

## Inputs

| Input | Required | Default | What it does |
|---|---|---|---|
| `github-token` | yes | | A token that can list the runners (see [token](token.md)). In queue mode it must also read the Actions runs of `watch-repos`. |
| `primary-runner` | yes | | Comma-separated labels a runner must all carry to be a candidate, e.g. `self-hosted,mac`. |
| `fallback-runner` | yes | | Comma-separated labels of the runner used otherwise, e.g. `ubuntu-latest` or `macos-latest`. |
| `organization` | no | | List the runners of this organization. Exclusive with `enterprise`. |
| `enterprise` | no | | List the runners of this enterprise. Exclusive with `organization`. |
| `primaries-required` | no | | Classic mode: use the fallback unless at least this many primaries are idle. Ignored in queue mode. |
| `fallback-on-error` | no | `false` | Use the fallback runner on any error (missing token, API failure) instead of failing. |
| `max-queue-jobs` | no | | Queue mode: a runner is eligible when **at most** this many jobs are ahead of the new one. `0` = idle runners only. |
| `max-wait-minutes` | no | | Queue mode: a runner is eligible when its expected wait is **at most** this many minutes. |
| `tiers` | no | | Queue mode: JSON array of label arrays, in preference order, to break ties, e.g. `[["role-qa"],["role-dev"]]`. |
| `watch-repos` | no | current repo | Queue mode: comma-separated `owner/repo` list whose queued jobs are counted. |
| `default-job-minutes` | no | `10` | Queue mode: job duration used when a repo has no recent job on these runners, or when a runner is busy outside the watched repos. |

Without `organization` or `enterprise`, the action lists the current repository's runners.

**Queue mode** starts as soon as one of `max-queue-jobs`, `max-wait-minutes` or `tiers` is
set. The two thresholds are independent: set one, the other, or both (a runner must then be
under both). See [how it decides](how-it-decides.md).

## Outputs

| Output | What it holds |
|---|---|
| `use-runner` | JSON array of labels for `runs-on: ${{ fromJson(...) }}`. Queue mode: the primary labels plus the chosen runner's name. |
| `runner-name` | Queue mode: the chosen runner's name, empty when the fallback is used. |
| `used-fallback` | `'true'` when the fallback runner is used (queue mode or error). |
| `reason` | Why this runner was chosen. |

The job summary also shows the choice; in queue mode, a table of every candidate with its
jobs ahead, minutes ahead and why it was or was not chosen.

## Examples

**Jobs threshold only** (simplest, no duration history needed):

```yaml
with:
  primary-runner: self-hosted,mac
  fallback-runner: ubuntu-latest
  max-queue-jobs: 5
```

**Minutes threshold, several repos sharing the runners, preference order:**

```yaml
with:
  organization: my-org
  primary-runner: self-hosted,mac
  fallback-runner: macos-latest
  max-wait-minutes: 20
  tiers: '[["role-qa"],["role-dev"]]'
  watch-repos: my-org/web,my-org/api,my-org/ios
```

**Avoiding runner contention** in classic mode (from upstream): run the routing job in a
`concurrency` group without cancelling, and wait a few seconds before reading the runners,
so a job that was just routed has time to start.

```yaml
  determine-runner:
    runs-on: ubuntu-latest
    concurrency:
      group: runner-determination
      cancel-in-progress: false
    steps:
      - run: sleep 15
      - uses: acatoire/runner-fallback-action@main
        with: { ... }
```
