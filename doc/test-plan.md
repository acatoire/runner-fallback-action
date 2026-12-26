# Test plan: queue mode on real runners

[← README](../README.md)

The unit tests mock GitHub's API. Queue mode has **not run against live runners yet**: this
plan is the first real run. Tick each case here, or copy the list into an issue, and note the
run that showed it.

## What you need

- A test repository with at least one self-hosted runner that is online and carries **a label
  equal to its name** (see [how it decides](how-it-decides.md)). One runner is enough for
  cases 1 to 7; case 8 needs two.
- A token stored as the secret `ROUTER_TOKEN`, that can list the runners and read the Actions
  runs of the repository (see [token](token.md)). On a personal account there is no
  organization permission: a fine-grained personal access token limited to the test
  repository, with *Administration: Read-only* and *Actions: Read-only*, is expected to work.
  Case 1 tells whether it does.
- This workflow in the test repository, as `.github/workflows/route-test.yml`. Replace
  `<runner-name>` and pin the action to the commit under test.

```yaml
name: Route test
on:
  workflow_dispatch:
    inputs:
      max_queue_jobs: { description: max-queue-jobs, default: '' }
      max_wait_minutes: { description: max-wait-minutes, default: '' }
      sleep: { description: Seconds the routed job runs, default: '5' }

jobs:
  route:
    runs-on: ubuntu-latest
    outputs:
      use-runner: ${{ steps.route.outputs.use-runner }}
    steps:
      - id: route
        uses: acatoire/runner-fallback-action@<commit>
        with:
          github-token: ${{ secrets.ROUTER_TOKEN }}
          primary-runner: self-hosted,<runner-name>
          fallback-runner: ubuntu-latest
          fallback-on-error: true
          max-queue-jobs: ${{ inputs.max_queue_jobs }}
          max-wait-minutes: ${{ inputs.max_wait_minutes }}
      - run: |
          echo "use-runner:    ${{ steps.route.outputs.use-runner }}"
          echo "runner-name:   ${{ steps.route.outputs.runner-name }}"
          echo "used-fallback: ${{ steps.route.outputs.used-fallback }}"
          echo "reason:        ${{ steps.route.outputs.reason }}"

  work:
    needs: route
    runs-on: ${{ fromJson(needs.route.outputs.use-runner) }}
    steps:
      - run: echo "on $RUNNER_NAME" && sleep ${{ inputs.sleep }}
```

Start a run with `gh workflow run route-test.yml -f max_queue_jobs=0 -f sleep=120`. For each
case, read the four outputs printed by `route`, the table in the run's summary, and which
runner `work` ran on.

## Cases

| # | Setup | Start | Expected |
|---|---|---|---|
| 1 | Runner idle. | `max_queue_jobs=0` | `runner-name` is the runner, `used-fallback` is `false`, `use-runner` holds the primary labels and the runner's name; the summary table shows 0 jobs ahead; `work` runs on the runner. A `Failed to get runners` or `Failed to read the job queues` warning here means the token lacks a permission. |
| 2 | Start a first run with `sleep=180` and wait until its `work` job is running. | `max_queue_jobs=0` | Fallback: `used-fallback` is `true`, `reason` is `every runner is over a threshold`, the table shows 1 job ahead; `work` runs on `ubuntu-latest`. |
| 3 | Same as 2. | `max_queue_jobs=1` | The runner is chosen with 1 job ahead; `work` waits, then runs on the runner. |
| 4 | Same as 2, then a second run with `max_queue_jobs=5` that queues behind it. | `max_queue_jobs=1` | Fallback, with 2 jobs ahead: the queued job is counted, not only the running one. |
| 5 | At least one job of the repository has completed on the runner. Runner idle. | `max_wait_minutes=1` | The runner is chosen with 0 minutes ahead. |
| 6 | Same as 2 (`sleep=180`), start within the first minute. | `max_wait_minutes=1` | Fallback, and `reason` gives minutes ahead above 1. Note the minutes shown: they should be close to the typical duration minus the time already spent. |
| 7 | Runner stopped (offline). | `max_queue_jobs=5` | Fallback, `reason` is `no online runner carries the primary labels and its own name as a label`. Do the same with the secret removed: fallback again, with a warning and `reason` starting with `error:`. |
| 8 | Two runners, both idle, then one busy. | `max_queue_jobs=5`, twice | Idle: the same runner both times (tie broken by name, or by `tiers` when set). One busy: the idle one. |

Classic mode must not change: start a run with both inputs empty. The runner is used when it
is online, `ubuntu-latest` otherwise, and `runner-name` is empty.

## Known limits to keep in mind while testing

They are described in [how it decides](how-it-decides.md): two routing jobs started at the
same moment can pick the same runner, a job sent to a runner that goes offline waits for it,
and a job waiting for an environment approval is not counted.

## When it passes

Note the commit tested and the runs in the pull request or the issue, then pin that commit in
the workflows that use the action.
