# How it decides

[← README](../README.md)

## Classic mode

The action lists the runners and walks them. The first online runner carrying every
`primary-runner` label wins: the output is the primary labels. With `primaries-required`,
busy runners are skipped and at least that many idle ones are needed. Otherwise the output is
the fallback.

## Queue mode

### 1. Candidates

An online runner is a candidate when it carries every `primary-runner` label **and a label
equal to its own name**.

That last label is what makes a queue per runner possible. GitHub has no per-runner queue: a
queued job belongs to no runner until one picks it up. When the routed job targets one runner
by its name, it joins that runner's queue and nobody else's, so the queue can be counted.
Register each runner with its name as a label (`./config.sh --labels <runner-name>`, or add
it in the runner's settings). Runners without it are skipped, with a warning.

### 2. Queue of each candidate

For each repo in `watch-repos`, the action reads the `queued` and `in_progress` runs and
their jobs. A queued job can sit in a run that is already `in_progress`, because an earlier
job of that run (the routing job) has started it, so both statuses are read. The current run
is left out: its routed job is not chosen yet.

- **Jobs ahead** = 1 if the runner is busy + the queued jobs whose labels include its name.
  A job queued on shared labels only (no runner name) belongs to no runner and is not counted.
- **Minutes ahead** = time left on its running job + the typical duration of each queued job.
  - The typical duration of a repo is the median of its recent completed jobs (last 10 runs)
    on these runners. It is only read when `max-wait-minutes` is set.
  - Time left = typical duration − time already spent, never below 0.
  - A runner busy with a repo that is not watched counts `default-job-minutes`.

### 3. Choice

1. A candidate is **eligible** when it is under every threshold that is set
   (`jobs ahead ≤ max-queue-jobs`, `minutes ahead ≤ max-wait-minutes`).
2. Among the eligible ones, the shortest queue wins: by minutes when `max-wait-minutes` is
   set, by jobs otherwise.
3. Ties: tier order (`tiers`, first matching tier; a runner in no tier comes last), then
   fewer jobs, then runner name.
4. No eligible runner: the fallback.

The output is the primary labels plus the chosen runner's name, so the job can only run there.

## Limits

- **Two routing jobs at the same moment** (two repos, two pushes) read the same queues and may
  pick the same runner. The cost is one job's delay. A `concurrency` group cannot prevent it
  across repos.
- **A targeted job waits for its runner.** If that runner goes offline after the choice, the
  job waits for it (up to GitHub's 24 h limit). Keep thresholds modest.
- **API calls**: about 2 per watched repo plus 1 per active run; with `max-wait-minutes`,
  about 11 more per repo. Pages hold 100 runs and 100 jobs.
- Only the `queued` status counts as waiting; jobs waiting for an environment approval do not.
