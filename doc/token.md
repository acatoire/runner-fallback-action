# Token

[← README](../README.md)

The workflow's own `GITHUB_TOKEN` cannot list self-hosted runners: its `permissions:` block
has no runner scope. You need another token, stored as a secret.

## What it must read

| Mode | Permission |
|---|---|
| Classic and queue | **Self-hosted runners: Read** on the repository, organization or enterprise you list. |
| Queue only | **Actions: Read** on every repo in `watch-repos`. |

## Recommended: a GitHub App

A personal access token with `admin:org` works but can **write** the whole organization. A
GitHub App can be limited to these two read permissions, is not tied to a person, and its
tokens expire after one hour.

1. *Settings › Developer settings › GitHub Apps › New GitHub App* (on the organization).
   - Webhook: untick *Active*.
   - Organization permissions: **Self-hosted runners: Read-only**.
   - Repository permissions: **Actions: Read-only** (queue mode only). Everything else: no access.
   - Installable only on this account.
2. Generate a private key, note the App ID.
3. Install the app on the organization, *only select repositories*: the watched repos.
4. Store the App ID as a variable and the key as a secret, then mint a token in the routing job:

```yaml
steps:
  - id: token
    continue-on-error: true          # no secret (forks, Dependabot): fall back below
    uses: actions/create-github-app-token@v3
    with:
      app-id: ${{ vars.ROUTER_APP_ID }}
      private-key: ${{ secrets.ROUTER_PRIVATE_KEY }}
      owner: my-org
  - id: route
    uses: acatoire/runner-fallback-action@main
    with:
      github-token: ${{ steps.token.outputs.token }}
      organization: my-org
      fallback-on-error: true
      # ...
```

Use the token in the routing job only, never in the jobs that run the pull request's code.
See [security](security.md).
