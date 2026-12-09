const { tierOf, median, chooseRunner, buildCandidates, summaryTable } = require('./queue');

const c = (name, tier, jobsAhead, minutesAhead, busy = jobsAhead > 0) => ({ name, tier, jobsAhead, minutesAhead, busy });

describe('tierOf', () => {
  it('returns the first tier whose labels the runner all carries', () => {
    expect(tierOf(['self-hosted', 'role-dev', 'tz-paris'], [['role-qa'], ['role-dev', 'tz-paris']])).toBe(1);
  });

  // red if a runner in no tier is ranked before tiered runners
  it('puts a runner in no tier after every tier', () => {
    expect(tierOf(['self-hosted'], [['role-qa'], ['role-dev']])).toBe(2);
    expect(tierOf(['self-hosted'], [])).toBe(0);
  });
});

describe('median', () => {
  it('handles odd, even and empty lists', () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([])).toBeUndefined();
  });
});

describe('chooseRunner', () => {
  // red if the jobs threshold is ignored or compared with < instead of <=
  it('max-queue-jobs alone: shortest job queue at or under the threshold wins', () => {
    const { chosen } = chooseRunner(
      [c('mac-a', 0, 6, 60), c('mac-b', 1, 5, 50), c('mac-c', 2, 2, 90)],
      { maxQueueJobs: 5 },
    );
    expect(chosen.name).toBe('mac-c');
  });

  it('max-queue-jobs: 0 keeps only idle runners', () => {
    const { chosen } = chooseRunner([c('mac-a', 0, 1, 1), c('mac-b', 1, 0, 0)], { maxQueueJobs: 0 });
    expect(chosen.name).toBe('mac-b');
  });

  // red if minutes are not used to rank when that threshold is set
  it('max-wait-minutes alone: shortest expected wait wins, even with more jobs', () => {
    const { chosen } = chooseRunner(
      // mac-a has fewer jobs but a longer wait: ranking by jobs would pick it
      [c('mac-a', 0, 1, 18), c('mac-b', 1, 3, 9), c('mac-c', 2, 2, 31)],
      { maxWaitMinutes: 20 },
    );
    expect(chosen.name).toBe('mac-b');
  });

  // red if one threshold is enough instead of every threshold set
  it('both thresholds: a runner must be under both', () => {
    const { chosen, rows } = chooseRunner(
      [c('mac-a', 0, 6, 10), c('mac-b', 1, 2, 30), c('mac-c', 2, 3, 15)],
      { maxQueueJobs: 5, maxWaitMinutes: 20 },
    );
    expect(chosen.name).toBe('mac-c');
    expect(rows.find((r) => r.name === 'mac-a').why).toBe('6 jobs ahead > 5');
    expect(rows.find((r) => r.name === 'mac-b').why).toBe('30 min ahead > 20');
  });

  // red if the tier order does not break ties
  it('ties are broken by tier order', () => {
    const { chosen } = chooseRunner(
      [c('mac-dev', 2, 1, 8), c('mac-qa', 0, 1, 8), c('mac-author', 1, 1, 8)],
      { maxQueueJobs: 5 },
    );
    expect(chosen.name).toBe('mac-qa');
  });

  it('is deterministic when queue and tier are equal', () => {
    const { chosen } = chooseRunner([c('mac-b', 0, 0, 0), c('mac-a', 0, 0, 0)], { maxQueueJobs: 1 });
    expect(chosen.name).toBe('mac-a');
  });

  // red if the fallback is not signalled when every runner is over a threshold
  it('no runner under the thresholds: nothing chosen, reason says why', () => {
    const { chosen, reason } = chooseRunner([c('mac-a', 0, 6, 60)], { maxQueueJobs: 5 });
    expect(chosen).toBeUndefined();
    expect(reason).toBe('every runner is over a threshold');
  });

  it('no candidate at all: nothing chosen, reason says why', () => {
    const { chosen, reason } = chooseRunner([], { maxQueueJobs: 5 });
    expect(chosen).toBeUndefined();
    expect(reason).toMatch(/no online runner/);
  });

  it('tiers only (no threshold): every runner is eligible, idle first then tier', () => {
    const { chosen } = chooseRunner([c('mac-qa', 0, 2, 20), c('mac-dev', 1, 0, 0)], {});
    expect(chosen.name).toBe('mac-dev');
  });
});

describe('buildCandidates', () => {
  const now = new Date('2026-12-09T12:00:00Z');
  const runner = (name, busy, extra = []) => ({
    name,
    status: 'online',
    busy,
    labels: ['self-hosted', 'mac', name, ...extra].map((n) => ({ name: n })),
  });

  // red if queued jobs are not matched to their runner by its name label
  it('counts the running job and the queued jobs targeting each runner', () => {
    const { candidates, skipped } = buildCandidates({
      runners: [
        runner('mac-a', true, ['role-qa']),
        runner('mac-b', false, ['role-dev']),
        { name: 'mac-off', status: 'offline', busy: false, labels: [{ name: 'self-hosted' }, { name: 'mac' }, { name: 'mac-off' }] },
        { name: 'mac-nolabel', status: 'online', busy: false, labels: [{ name: 'self-hosted' }, { name: 'mac' }] },
        { name: 'linux-1', status: 'online', busy: false, labels: [{ name: 'self-hosted' }, { name: 'linux-1' }] },
      ],
      primaryRunnerLabels: ['self-hosted', 'mac'],
      tiers: [['role-qa'], ['role-dev']],
      queues: {
        queuedByLabel: { 'mac-a': [{ repo: 'o/web' }, { repo: 'o/ios' }], mac: [{ repo: 'o/web' }] },
        runningByRunner: { 'mac-a': { repo: 'o/web', startedAt: '2026-12-09T11:56:00Z' } },
        typicalMinutes: { 'o/web': 10, 'o/ios': 30 },
      },
      defaultJobMinutes: 12,
      now,
    });

    expect(skipped).toEqual(['mac-nolabel']);
    expect(candidates).toEqual([
      // running web job started 4 min ago (10 typical -> 6 left) + queued web 10 + queued ios 30
      { name: 'mac-a', tier: 0, busy: true, jobsAhead: 3, minutesAhead: 46 },
      // a job queued on the shared "mac" label belongs to no runner: not counted
      { name: 'mac-b', tier: 1, busy: false, jobsAhead: 0, minutesAhead: 0 },
    ]);
  });

  // red if a runner busy with an unwatched repo is counted as idle
  it('a runner busy outside the watched repos counts one default job', () => {
    const { candidates } = buildCandidates({
      runners: [runner('mac-a', true)],
      primaryRunnerLabels: ['self-hosted', 'mac'],
      tiers: [],
      queues: { queuedByLabel: {}, runningByRunner: {}, typicalMinutes: {} },
      defaultJobMinutes: 12,
      now,
    });
    expect(candidates[0]).toMatchObject({ jobsAhead: 1, minutesAhead: 12 });
  });

  it('a job running past its typical duration counts 0 minutes left', () => {
    const { candidates } = buildCandidates({
      runners: [runner('mac-a', true)],
      primaryRunnerLabels: ['self-hosted', 'mac'],
      tiers: [],
      queues: {
        queuedByLabel: {},
        runningByRunner: { 'mac-a': { repo: 'o/web', startedAt: '2026-12-09T11:00:00Z' } },
        typicalMinutes: { 'o/web': 10 },
      },
      defaultJobMinutes: 12,
      now,
    });
    expect(candidates[0].minutesAhead).toBe(0);
  });
});

describe('summaryTable', () => {
  it('marks the chosen runner and says why the others were not', () => {
    const { chosen, rows } = chooseRunner([c('mac-a', 0, 6, 60), c('mac-b', 1, 1, 5)], { maxQueueJobs: 5 });
    const table = summaryTable(rows, chosen);
    expect(table).toContain('| mac-b | 2 | yes | 1 | 5 | **chosen** |');
    expect(table).toContain('| mac-a | 1 | yes | 6 | 60 | 6 jobs ahead > 5 |');
  });
});
