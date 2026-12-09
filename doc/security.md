# Security

[← README](../README.md)

## What the action can do

Read only: it lists runners and, in queue mode, reads workflow runs and jobs. It writes
nothing, and only sets its outputs and the job summary.

## The token is the risk

A secret given to `pull_request` runs can be read by anyone who can push a branch to the
repository: they can edit the workflow to print it. Decide what you accept to leak.

| Token | What a leak gives |
|---|---|
| PAT with `admin:org` | Write access to the whole organization. **Avoid.** |
| GitHub App, Self-hosted runners: Read | The list of your runners: names, labels, online and busy states. |
| + Actions: Read (queue mode) | Also the workflow runs, job logs and artifacts of the watched repos. |

With a GitHub App: if the key leaks, revoke it on the app's page, generate a new one and
update the secret.

## Good practice

- Mint the token in the routing job only (`actions/create-github-app-token`), never in a job
  that runs the pull request's code. The minted token expires after one hour.
- Set `fallback-on-error: true` so a missing secret (forks, Dependabot) sends the work to the
  fallback runner instead of failing the run.
- Pin the action to a commit SHA, not a branch.
- Self-hosted runners run the pull request's code: keep them off public repositories, or use
  ephemeral runners.
