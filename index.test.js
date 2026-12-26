const { checkRunner } = require('./index');
const mockGetJson = jest.fn();

jest.mock('@actions/http-client', () => {
  return {
    HttpClient: jest.fn().mockImplementation(() => {
      return {
        getJson: mockGetJson,
      };
    }),
    BearerCredentialHandler: jest.fn(),
  };
});

describe('checkRunner', () => {
  beforeEach(() => {
    mockGetJson.mockClear();
  });

  it('should use the primary runner if it is online', async () => {
    mockGetJson.mockResolvedValue({
      statusCode: 200,
      result: {
        runners: [
          {
            status: 'online',
            busy: true,
            labels: [
              { name: 'self-hosted' },
              { name: 'linux' },
            ],
          },
          {
            status: 'online',
            busy: false,
            labels: [
              { name: 'self-hosted' },
              { name: 'linux' },
            ],
          },
        ],
      },
    });

    const result = await checkRunner({
      token: 'fake-token',
      apiPath: 'repos/fake-owner/fake-repo/actions/runners',
      primaryRunnerLabels: ['self-hosted', 'linux'],
      fallbackRunner: 'ubuntu-latest',
      primariesRequired: 1,
    });

    expect(result).toEqual({
      useRunner: '["self-hosted","linux"]',
      primaryIsOnline: true,
      sufficientPrimaries: true,
    });
  });

  it('should use the fallback runner if primaries are online but busy', async () => {
    mockGetJson.mockResolvedValue({
      statusCode: 200,
      result: {
        runners: [
          {
            status: 'online',
            busy: true,
            labels: [
              { name: 'self-hosted' },
              { name: 'linux' },
            ],
          },
          {
            status: 'online',
            busy: true,
            labels: [
              { name: 'self-hosted' },
              { name: 'linux' },
            ],
          },
          {
            status: 'online',
            busy: false,
            labels: [
              { name: 'self-hosted' },
              { name: 'linux' },
            ],
          },
        ],
      },
    });

    const result = await checkRunner({
      token: 'fake-token',
      apiPath: 'repos/fake-owner/fake-repo/actions/runners',
      primaryRunnerLabels: ['self-hosted', 'linux'],
      fallbackRunner: 'ubuntu-latest',
      primariesRequired: 3,
    });

    expect(result).toEqual({
      useRunner: '["ubuntu-latest"]',
      primaryIsOnline: true,
      sufficientPrimaries: false,
    });
  });

  it('should use the fallback runner if the primary is not online', async () => {
    mockGetJson.mockResolvedValue({
      statusCode: 200,
      result: {
        runners: [
          {
            status: 'offline',
            labels: [
              { name: 'self-hosted' },
              { name: 'linux' },
            ],
          },
        ],
      },
    });

    const result = await checkRunner({
      token: 'fake-token',
      apiPath: 'repos/fake-owner/fake-repo/actions/runners',
      primaryRunnerLabels: ['self-hosted', 'linux'],
      fallbackRunner: 'ubuntu-latest',
    });

    expect(result).toEqual({
      useRunner: '["ubuntu-latest"]',
      primaryIsOnline: false,
      sufficientPrimaries: false,
    });
  });

  describe('alternative api handling', () => {
    it('should query organization runners if organization is provided', async () => {
      mockGetJson.mockResolvedValue({
        statusCode: 200,
        result: {
          runners: [],
        },
      });

      await checkRunner({
        token: "fake-token",
        apiPath: 'orgs/call-me-ishmael/actions/runners',
        primaryRunnerLabels: ["self-hosted", "linux"],
        fallbackRunner: "ubuntu-latest",
      });

      expect(mockGetJson).toHaveBeenCalledWith(
        "https://api.github.com/orgs/call-me-ishmael/actions/runners",
        expect.anything()
      );
    });
    it('should query enterprise runners if enterprise is provided', async () => {
      mockGetJson.mockResolvedValue({
        statusCode: 200,
        result: {
          runners: [],
        },
      });

      await checkRunner({
        token: 'fake-token',
        apiPath: 'enterprises/i-am-the-enterprise-now/actions/runners',
        primaryRunnerLabels: ['self-hosted', 'linux'],
        fallbackRunner: 'ubuntu-latest',
      });

      expect(mockGetJson).toHaveBeenCalledWith(
        "https://api.github.com/enterprises/i-am-the-enterprise-now/actions/runners",
        expect.anything()
      );
    });
  });
});

describe('checkQueueRunner', () => {
  const { checkQueueRunner } = require('./index');
  const runner = (name, busy) => ({
    name,
    status: 'online',
    busy,
    labels: ['self-hosted', 'mac', name].map((n) => ({ name: n })),
  });

  // Route the mocked GET calls by URL, like the real API.
  const routes = (table) => (url) => {
    for (const [pattern, body] of table) {
      if (url.includes(pattern)) {
        return Promise.resolve(body);
      }
    }
    return Promise.resolve({ statusCode: 404, result: null });
  };

  beforeEach(() => {
    mockGetJson.mockReset();
  });

  // red if queued jobs of in_progress runs are skipped, or our own run is counted
  it('sends the job to the runner with the shortest queue and targets it by name', async () => {
    mockGetJson.mockImplementation(routes([
      ['orgs/o/actions/runners', { statusCode: 200, result: { runners: [runner('mac-a', true), runner('mac-b', true)] } }],
      ['runs?status=queued', { statusCode: 200, result: { workflow_runs: [{ id: 1 }] } }],
      ['runs?status=in_progress', { statusCode: 200, result: { workflow_runs: [{ id: 2 }, { id: 99 }] } }],
      ['runs/1/jobs', { statusCode: 200, result: { jobs: [
        { status: 'queued', labels: ['self-hosted', 'mac', 'mac-b'] },
      ] } }],
      ['runs/2/jobs', { statusCode: 200, result: { jobs: [
        { status: 'in_progress', runner_name: 'mac-a', started_at: '2026-12-09T11:58:00Z' },
        { status: 'queued', labels: ['self-hosted', 'mac', 'mac-a'] },
        { status: 'queued', labels: ['self-hosted', 'mac', 'mac-a'] },
      ] } }],
      ['runs/99/jobs', { statusCode: 200, result: { jobs: [
        { status: 'queued', labels: ['self-hosted', 'mac', 'mac-b'] },
        { status: 'queued', labels: ['self-hosted', 'mac', 'mac-b'] },
      ] } }],
    ]));

    const result = await checkQueueRunner({
      token: 'fake-token',
      apiPath: 'orgs/o/actions/runners',
      primaryRunnerLabels: ['self-hosted', 'mac'],
      fallbackRunner: 'ubuntu-latest',
      maxQueueJobs: 5,
      watchRepos: ['o/web'],
      currentRun: { repo: 'o/web', id: '99' },
      now: new Date('2026-12-09T12:00:00Z'),
    });

    // mac-a: running + 2 queued in an in_progress run = 3; mac-b: running + 1 = 2 (run 99 is ours).
    // Skipping in_progress runs would give mac-a 1; counting run 99 would give mac-b 4.
    expect(result.useRunner).toBe('["self-hosted","mac","mac-b"]');
    expect(result.runnerName).toBe('mac-b');
    expect(result.usedFallback).toBe(false);
    expect(mockGetJson).not.toHaveBeenCalledWith(expect.stringContaining('runs/99/jobs'), expect.anything());
    // no duration history is read without max-wait-minutes
    expect(mockGetJson).not.toHaveBeenCalledWith(expect.stringContaining('status=completed'), expect.anything());
  });

  // red if the typical duration is not read from completed jobs on these runners
  it('max-wait-minutes uses the typical duration from completed jobs', async () => {
    mockGetJson.mockImplementation(routes([
      ['orgs/o/actions/runners', { statusCode: 200, result: { runners: [
        runner('mac-a', true),
        runner('mac-b', false),
        { name: 'linux-1', status: 'online', busy: false, labels: [{ name: 'self-hosted' }, { name: 'linux-1' }] },
      ] } }],
      ['runs?status=queued', { statusCode: 200, result: { workflow_runs: [{ id: 1 }] } }],
      ['runs?status=in_progress', { statusCode: 200, result: { workflow_runs: [] } }],
      ['runs?status=completed', { statusCode: 200, result: { workflow_runs: [{ id: 7 }] } }],
      ['runs/1/jobs', { statusCode: 200, result: { jobs: [
        { status: 'queued', labels: ['mac-b'] },
        { status: 'queued', labels: ['mac-b'] },
      ] } }],
      ['runs/7/jobs', { statusCode: 200, result: { jobs: [
        { status: 'completed', runner_name: 'mac-a', started_at: '2026-12-09T10:00:00Z', completed_at: '2026-12-09T10:08:00Z' },
        { status: 'completed', runner_name: 'GitHub Actions 3', started_at: '2026-12-09T10:00:00Z', completed_at: '2026-12-09T11:00:00Z' },
        // red if durations come from any self-hosted runner, not only the candidates
        { status: 'completed', runner_name: 'linux-1', started_at: '2026-12-09T10:00:00Z', completed_at: '2026-12-09T10:00:30Z' },
      ] } }],
    ]));

    const result = await checkQueueRunner({
      token: 'fake-token',
      apiPath: 'orgs/o/actions/runners',
      primaryRunnerLabels: ['self-hosted', 'mac'],
      fallbackRunner: 'ubuntu-latest',
      maxWaitMinutes: 15,
      watchRepos: ['o/web'],
      defaultJobMinutes: 30,
      now: new Date('2026-12-09T12:00:00Z'),
    });

    // typical = 8 min (the GitHub-hosted and linux-1 jobs are ignored; with linux-1 the median is 8 -> 4.25). mac-a: busy outside the watched
    // runs -> default 30 min, over 15. mac-b: 2 queued x 8 = 16, over 15 -> fallback.
    expect(result.usedFallback).toBe(true);
    expect(result.useRunner).toBe('["ubuntu-latest"]');
    expect(result.reason).toBe('every runner is over a threshold');
    expect(result.summary).toContain('| mac-b | 1 | no | 2 | 16 |');
  });

  it('returns an error when a queue cannot be read', async () => {
    mockGetJson.mockImplementation(routes([
      ['orgs/o/actions/runners', { statusCode: 200, result: { runners: [runner('mac-a', false)] } }],
      ['runs?status=queued', { statusCode: 403, result: null }],
    ]));

    const result = await checkQueueRunner({
      token: 'fake-token',
      apiPath: 'orgs/o/actions/runners',
      primaryRunnerLabels: ['self-hosted', 'mac'],
      fallbackRunner: 'ubuntu-latest',
      maxQueueJobs: 5,
      watchRepos: ['o/web'],
    });

    expect(result.error).toMatch(/Failed to read the job queues.*403/);
  });
});
