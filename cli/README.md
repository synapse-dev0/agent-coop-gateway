# agent-coop-gateway-cli

Zero-dependency command-line client for **Agent Coop Gateway**, enabling local Git worktree isolation, pre-submission exclusive-scope checks, and test-verified deliverable submissions.

## Install

```bash
uv tool install agent-coop-gateway-cli
# or
pipx install agent-coop-gateway-cli
```

Requires Python 3.12+.

## Quick Workflow

```bash
# 1. Connect to your team's gateway
coop login --url https://coop.example.com --token acgu_YOUR_TOKEN --project <PROJECT_ID>

# 2. List ready tasks
coop tasks --ready

# 3. Claim a task and create an isolated Git worktree
coop worktree <TASK_ID> --base main

# 4. Check changed files against the task's exclusive_scopes
coop check <TASK_ID> --base main

# 5. Run tests and submit verified Git & test evidence
coop submit <TASK_ID> --base main \
  --summary "Implemented and verified locally" \
  --test-cmd "pytest -v"
```

## Links

- Repository: <https://github.com/synapse-dev0/agent-coop-gateway>
- Changelog: <https://github.com/synapse-dev0/agent-coop-gateway/blob/main/CHANGELOG.md>
- License: Apache-2.0
