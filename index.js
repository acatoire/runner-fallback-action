const core = require('@actions/core');
const httpClient = require('@actions/http-client');
const queue = require('./queue');

async function checkRunner({
  token,
  primaryRunnerLabels,
  fallbackRunner,
  primariesRequired,
  apiPath,
}) {
  const http = new httpClient.HttpClient("http-client");
  const headers = {
    Authorization: `Bearer ${token}`,
  };

  const response = await http.getJson(
    `https://api.github.com/${apiPath}`,
    headers
  );

  if (response.statusCode !== 200) {
    return {
      error: `Failed to get runners. Status code: ${response.statusCode}`,
    };
  }

  const runners = response.result.runners || [];
  let useRunner = fallbackRunner;
  let primaryIsOnline = false;
  let sufficientPrimaries = false;
  let primariesAvailableCount = 0;

  for (const runner of runners) {
    if (runner.status === "online") {
      const runnerLabels = runner.labels.map((label) => label.name);
      if (primaryRunnerLabels.every((label) => runnerLabels.includes(label))) {
        primaryIsOnline = true;

        // Is the number of primaries important? If so, keep track of them
        if (primariesRequired !== undefined) {
          // if we need more primaries and this one is busy, keep looking
          if (runner.busy === true) {
           continue;
          }

          // if we still do not have enough primaries, keep looking
          primariesAvailableCount++;
          if (primariesAvailableCount < primariesRequired) {
            continue;
          }
        }

        sufficientPrimaries = true;
        useRunner = primaryRunnerLabels.join(",");
        break;
      }
    }
  }

  // return a JSON string so that it can be parsed using `fromJson`, e.g. fromJson('["self-hosted", "linux"]')
  return { useRunner: JSON.stringify(useRunner.split(",")), primaryIsOnline, sufficientPrimaries };
}

// Queue mode: pick the candidate runner with the shortest queue, under the thresholds set.
async function checkQueueRunner({
  token,
  primaryRunnerLabels,
  fallbackRunner,
  apiPath,
  maxQueueJobs,
  maxWaitMinutes,
  tiers = [],
  watchRepos,
  defaultJobMinutes = 10,
  currentRun,
  now = new Date(),
}) {
  const http = new httpClient.HttpClient("http-client");
  const headers = {
    Authorization: `Bearer ${token}`,
  };

  const response = await http.getJson(`https://api.github.com/${apiPath}?per_page=100`, headers);
  if (response.statusCode !== 200) {
    return {
      error: `Failed to get runners. Status code: ${response.statusCode}`,
    };
  }
  const runners = response.result.runners || [];
  // typical durations come from jobs on runners that carry the primary labels only
  const candidateNames = runners
    .filter((runner) => primaryRunnerLabels.every((label) =>
      (runner.labels || []).some((l) => (typeof l === "string" ? l : l.name) === label)))
    .map((runner) => runner.name);

  let queues;
  try {
    queues = await queue.readQueues({
      http,
      headers,
      repos: watchRepos,
      candidateNames,
      needDurations: maxWaitMinutes !== undefined,
      currentRun,
    });
  } catch (error) {
    return { error: `Failed to read the job queues. ${error.message}` };
  }

  const { candidates, skipped } = queue.buildCandidates({
    runners,
    primaryRunnerLabels,
    tiers,
    queues,
    defaultJobMinutes,
    now,
  });
  const { chosen, rows, reason } = queue.chooseRunner(candidates, { maxQueueJobs, maxWaitMinutes });

  const labels = chosen
    ? [...new Set([...primaryRunnerLabels, chosen.name])]
    : fallbackRunner.split(",");
  return {
    useRunner: JSON.stringify(labels),
    runnerName: chosen ? chosen.name : "",
    usedFallback: !chosen,
    reason,
    summary: queue.summaryTable(rows, chosen),
    skipped,
  };
}

function optionalNumber(name) {
  const raw = core.getInput(name, { required: false });
  if (raw === "") {
    return undefined;
  }
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`${name} must be a number >= 0, got "${raw}"`);
  }
  return value;
}

function parseTiers(raw) {
  if (raw === "") {
    return [];
  }
  const tiers = JSON.parse(raw);
  if (!Array.isArray(tiers) || !tiers.every((t) => Array.isArray(t) && t.every((l) => typeof l === "string"))) {
    throw new Error(`tiers must be a JSON array of label arrays, e.g. [["role-qa"],["role-dev"]], got ${raw}`);
  }
  return tiers;
}

async function main() {
  const githubRepository = process.env.GITHUB_REPOSITORY;
  const organization = core.getInput('organization', { required: false });
  const enterprise = core.getInput('enterprise', { required: false });
  const [owner, repo] = githubRepository.split("/");
  if (organization && enterprise) {
    throw new Error('You cannot specify both organization and enterprise inputs. Please choose one.');
  }
  let apiPath = `repos/${owner}/${repo}/actions/runners`;
  if (organization) {
    apiPath = `orgs/${organization}/actions/runners`;
  } else if (enterprise) {
    apiPath = `enterprises/${enterprise}/actions/runners`;
  }

  const fallbackOnError = core.getBooleanInput('fallback-on-error', { required: false });
  let fallbackRunner;

  try {
    fallbackRunner = core.getInput('fallback-runner', { required: true });

    const maxQueueJobs = optionalNumber('max-queue-jobs');
    const maxWaitMinutes = optionalNumber('max-wait-minutes');
    const tiers = parseTiers(core.getInput('tiers', { required: false }));
    if (maxQueueJobs !== undefined || maxWaitMinutes !== undefined || tiers.length > 0) {
      const watchInput = core.getInput('watch-repos', { required: false });
      const result = await checkQueueRunner({
        apiPath,
        token: core.getInput('github-token', { required: true }),
        primaryRunnerLabels: core.getInput('primary-runner', { required: true }).split(','),
        fallbackRunner,
        maxQueueJobs,
        maxWaitMinutes,
        tiers,
        watchRepos: watchInput ? watchInput.split(',').map((r) => r.trim()).filter(Boolean) : [githubRepository],
        defaultJobMinutes: optionalNumber('default-job-minutes'),
        currentRun: { repo: githubRepository, id: process.env.GITHUB_RUN_ID },
      });
      if (result.error) {
        throw new Error(result.error);
      }
      for (const name of result.skipped) {
        core.warning(`Runner ${name} has no label equal to its name: it cannot be targeted alone, skipped`);
      }
      core.info(`Reason: ${result.reason}`);
      core.info(`Using runner: ${result.useRunner}`);
      core.summary.addRaw(`Selected runner ${result.useRunner}: ${result.reason}\n\n`);
      core.summary.addRaw(result.summary);
      await core.summary.write();
      core.setOutput('use-runner', result.useRunner);
      core.setOutput('runner-name', result.runnerName);
      core.setOutput('used-fallback', String(result.usedFallback));
      core.setOutput('reason', result.reason);
      return;
    }

    const inputs = {
      apiPath,
      token: core.getInput('github-token', { required: true }),
      primaryRunnerLabels: core.getInput('primary-runner', { required: true }).split(','),
      fallbackRunner,
      primariesRequired: core.getInput('primaries-required', { required: false }),
    };

    const { useRunner, primaryIsOnline, sufficientPrimaries, error } = await checkRunner(inputs);

    if (error) {
      if (fallbackOnError !== true) {
        core.setFailed(error);
        return;
      } else {
        core.warning('Checking for available runners failed, but fallback-on-error is true');
        core.warning(`Original error: ${error}`);
        core.warning(`using runner: ${fallbackRunner}`);
        core.summary.addRaw(`Selected runner ${fallbackRunner}. Check log for details.`);
        core.summary.write();
        core.setOutput('use-runner', [fallbackRunner] );
        core.setOutput('used-fallback', 'true');
        core.setOutput('reason', `error: ${error}`);
        return;
      }
    }

    core.info(`Primary runner is online: ${primaryIsOnline}`);
    core.info(`Sufficient primary runners available: ${sufficientPrimaries}`);
    core.info(`Using runner: ${useRunner}`);
    core.summary.addRaw(`Selected runner ${useRunner}. Check log for details.`);
    core.summary.write();
    core.setOutput('use-runner', useRunner);
  } catch (error) {
    if (fallbackRunner === undefined || fallbackOnError !== true) {
      core.setFailed(error);
    } else {
      core.warning('Checking for available runners failed, but fallback-on-error is true');
      core.warning(`Original error: ${error}`);
      core.warning(`using runner: ${fallbackRunner}`);
      core.summary.addRaw(`Selected runner ${fallbackRunner}. Check log for details.`);
      core.summary.write();
      core.setOutput('use-runner', [fallbackRunner]);
      core.setOutput('used-fallback', 'true');
      core.setOutput('reason', `error: ${error}`);
    }
  }
}

module.exports = { checkRunner, checkQueueRunner };

if (require.main === module) {
  main();
}
