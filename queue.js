// Queue-aware routing: pick the self-hosted runner with the shortest queue.
//
// GitHub has no per-runner queue: a queued job belongs to no runner until one picks it up.
// A queue per runner only exists when each routed job targets ONE runner, through a label
// equal to that runner's name. This module counts, for each candidate runner, the queued
// jobs that carry its name as a label, plus the job it is running.

const QUEUED_STATUSES = ['queued'];

function labelNames(runner) {
  return (runner.labels || []).map((label) => (typeof label === 'string' ? label : label.name));
}

// Index of the first tier whose labels the runner all carries; runners in no tier come last.
function tierOf(labels, tiers) {
  for (let i = 0; i < tiers.length; i++) {
    if (tiers[i].every((label) => labels.includes(label))) {
      return i;
    }
  }
  return tiers.length;
}

function median(values) {
  if (values.length === 0) {
    return undefined;
  }
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function minutesBetween(start, end) {
  return (new Date(end).getTime() - new Date(start).getTime()) / 60000;
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

// Pure choice. Each candidate: { name, tier, jobsAhead, minutesAhead }.
// A candidate is eligible when it is under every threshold that is set.
// Among eligible ones: shortest queue (minutes when that threshold is set, else jobs),
// then tier order, then fewer jobs, then name, so the choice is deterministic.
function chooseRunner(candidates, { maxQueueJobs, maxWaitMinutes }) {
  const rows = candidates.map((c) => {
    const reasons = [];
    if (maxQueueJobs !== undefined && c.jobsAhead > maxQueueJobs) {
      reasons.push(`${c.jobsAhead} jobs ahead > ${maxQueueJobs}`);
    }
    if (maxWaitMinutes !== undefined && c.minutesAhead > maxWaitMinutes) {
      reasons.push(`${c.minutesAhead} min ahead > ${maxWaitMinutes}`);
    }
    return { ...c, eligible: reasons.length === 0, why: reasons.join(', ') };
  });

  const byMinutes = maxWaitMinutes !== undefined;
  const eligible = rows
    .filter((r) => r.eligible)
    .sort((a, b) =>
      (byMinutes ? a.minutesAhead - b.minutesAhead : a.jobsAhead - b.jobsAhead) ||
      a.tier - b.tier ||
      a.jobsAhead - b.jobsAhead ||
      a.name.localeCompare(b.name));

  const chosen = eligible[0];
  let reason;
  if (chosen) {
    const queue = byMinutes ? `${chosen.minutesAhead} min` : `${chosen.jobsAhead} jobs`;
    reason = `${chosen.name}: shortest queue under the thresholds (${queue} ahead, tier ${chosen.tier + 1})`;
  } else if (rows.length === 0) {
    reason = 'no online runner carries the primary labels and its own name as a label';
  } else {
    reason = 'every runner is over a threshold';
  }
  return { chosen, rows, reason };
}

async function getJson(http, headers, path) {
  const response = await http.getJson(`https://api.github.com/${path}`, headers);
  if (response.statusCode !== 200) {
    throw new Error(`GET ${path} failed. Status code: ${response.statusCode}`);
  }
  return response.result || {};
}

// Read the queues of the watched repos: queued jobs per target label, running job per runner,
// and (only when needed) the typical job duration of each repo.
async function readQueues({ http, headers, repos, candidateNames, needDurations, currentRun }) {
  const queuedByLabel = {};   // label -> [{ repo }]
  const runningByRunner = {}; // runner name -> { repo, startedAt }
  const typicalMinutes = {};  // repo -> minutes | undefined

  for (const repo of repos) {
    const runs = [];
    for (const status of ['queued', 'in_progress']) {
      const page = await getJson(http, headers, `repos/${repo}/actions/runs?status=${status}&per_page=100`);
      runs.push(...(page.workflow_runs || []));
    }
    for (const run of runs) {
      if (currentRun && repo === currentRun.repo && String(run.id) === String(currentRun.id)) {
        continue; // our own run: its routed job is not chosen yet
      }
      const page = await getJson(http, headers, `repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
      for (const job of page.jobs || []) {
        if (QUEUED_STATUSES.includes(job.status)) {
          for (const label of job.labels || []) {
            (queuedByLabel[label] = queuedByLabel[label] || []).push({ repo });
          }
        } else if (job.status === 'in_progress' && job.runner_name) {
          runningByRunner[job.runner_name] = { repo, startedAt: job.started_at };
        }
      }
    }

    if (needDurations) {
      const done = await getJson(http, headers, `repos/${repo}/actions/runs?status=completed&per_page=10`);
      const durations = [];
      for (const run of done.workflow_runs || []) {
        const page = await getJson(http, headers, `repos/${repo}/actions/runs/${run.id}/jobs?filter=latest&per_page=100`);
        for (const job of page.jobs || []) {
          if (candidateNames.includes(job.runner_name) && job.started_at && job.completed_at) {
            durations.push(minutesBetween(job.started_at, job.completed_at));
          }
        }
      }
      typicalMinutes[repo] = median(durations);
    }
  }
  return { queuedByLabel, runningByRunner, typicalMinutes };
}

// Build the candidate rows from the runner list and the queues.
function buildCandidates({ runners, primaryRunnerLabels, tiers, queues, defaultJobMinutes, now }) {
  const skipped = [];
  const candidates = [];
  const typical = (repo) => {
    const value = queues.typicalMinutes[repo];
    return value === undefined ? defaultJobMinutes : value;
  };

  for (const runner of runners) {
    if (runner.status !== 'online') {
      continue;
    }
    const labels = labelNames(runner);
    if (!primaryRunnerLabels.every((label) => labels.includes(label))) {
      continue;
    }
    if (!labels.includes(runner.name)) {
      skipped.push(runner.name);
      continue;
    }

    const queued = queues.queuedByLabel[runner.name] || [];
    let runningMinutes = 0;
    if (runner.busy) {
      const running = queues.runningByRunner[runner.name];
      runningMinutes = running
        ? Math.max(0, typical(running.repo) - minutesBetween(running.startedAt, now))
        : defaultJobMinutes; // busy with a repo we do not watch
    }
    const minutesAhead = runningMinutes + queued.reduce((sum, job) => sum + typical(job.repo), 0);

    candidates.push({
      name: runner.name,
      tier: tierOf(labels, tiers),
      busy: Boolean(runner.busy),
      jobsAhead: (runner.busy ? 1 : 0) + queued.length,
      minutesAhead: round1(minutesAhead),
    });
  }
  return { candidates, skipped };
}

function summaryTable(rows, chosen) {
  const header = '| Runner | Tier | Busy | Jobs ahead | Minutes ahead | Choice |\n|---|---|---|---|---|---|\n';
  const lines = rows.map((r) => {
    const choice = chosen && r.name === chosen.name ? '**chosen**' : (r.eligible ? 'eligible' : r.why);
    return `| ${r.name} | ${r.tier + 1} | ${r.busy ? 'yes' : 'no'} | ${r.jobsAhead} | ${r.minutesAhead} | ${choice} |`;
  });
  return header + lines.join('\n') + '\n';
}

module.exports = {
  tierOf,
  median,
  chooseRunner,
  readQueues,
  buildCandidates,
  summaryTable,
};
