# GitHub Automation

AI Context Companion uses GitHub Actions to enforce the **issue-first** contribution policy without manual triage bottlenecks.

---

## Workflows

| Workflow | File | Trigger | Permissions |
|---|---|---|---|
| **CI/CD Pipeline** | [.github/workflows/ci.yml](../.github/workflows/ci.yml) | `push` / `pull_request` (`main`), `workflow_dispatch` | `contents: read` |
| **Draft Extension Release** | [.github/workflows/release.yml](../.github/workflows/release.yml) | `push` tags (`v*`) | `contents: write` |
| **Issue Assignment Commands** | [.github/workflows/assign.yml](../.github/workflows/assign.yml) | `issue_comment` (`created` on issues, non-bot) | `issues: write`, `pull-requests: read` |
| **Assignment Expiration** | [.github/workflows/assignment-expiry.yml](../.github/workflows/assignment-expiry.yml) | Daily `schedule` (`02:15 UTC`) + `workflow_dispatch` (`dry_run`) | `issues: write`, `pull-requests: read` |
| **Sync Repository Labels** | [.github/workflows/labels.yml](../.github/workflows/labels.yml) | `push` to `main` (`.github/labels.yml`) + `workflow_dispatch` (`dry_run`) | `issues: write` |
| **PR Policy Check (Advisory)** | [.github/workflows/pr-policy.yml](../.github/workflows/pr-policy.yml) | `pull_request_target` (`opened`, `edited`, `reopened`, `synchronize`, `ready_for_review`) | `pull-requests: write`, `issues: read` |
| **PR Summary & Status Labels** | [.github/workflows/pr-status.yml](../.github/workflows/pr-status.yml) | `workflow_run` (`CI/CD Pipeline` `completed`) | `issues: write`, `pull-requests: write`, `actions: read` |
| **PR Conflict Label Sync** | [.github/workflows/pr-conflicts.yml](../.github/workflows/pr-conflicts.yml) | `push` (`main`) & `pull_request_target` (`opened`, `reopened`, `synchronize`) | `pull-requests: write`, `issues: write` |

`assign.yml` and `assignment-expiry.yml` share `.github/scripts/assignment-policy.mjs` and run inside the same repository-wide concurrency group:

```yaml
concurrency:
  group: issue-assignments-${{ github.repository }}
  cancel-in-progress: false
```

`cancel-in-progress: false` serializes concurrent `/assign`, `/unassign`, `/extend`, and scheduled expiration runs without cancelling an active mutation. *(GitHub Actions limits each concurrency group to 1 running job + 1 pending job; if >2 events arrive simultaneously, intermediate queued runs can be superseded by the newest queued run, so all commands re-fetch fresh issue state before mutating.)*

---

## Policy Rules

1. **Approval Required (`ready-for-contribution`)**:
   - Contributors may open new issues and request assignment on their own issues, **only after** the maintainer adds `ready-for-contribution` (and removes `needs-triage`).
   - Any eligible contributor can use `/assign` on owner-opened issues. On contributor-opened issues, only the author or the repository owner can use `/assign`. This rule still applies after unassignment or expiration.
2. **Maximum 3 Active Assignments**:
   - Paginated open-issue lookup (`listForRepo`, `state: 'open'`, excluding pull requests) enforces a maximum of **3** active assigned issues per contributor (`0`, `1`, or `2` eligible; `>= 3` rejected).
3. **7-Day Assignment Duration & 6-Day Reminder**:
   - Assignment age is calculated strictly from the contributor's **latest `assigned` timeline event** (`listEventsForTimeline`), never from `issue.created_at` or `issue.updated_at`.
   - At **~6 days** (24 hours before expiry), a single deduplicated reminder comment is posted (`<!-- assignment-reminder:<login>:<assignedAt> -->`).
   - At **>= 7 days**, the contributor is unassigned, `in-progress` is removed only if no assignees remain, `ready-for-contribution` is preserved, and the issue remains **open** under the same assignment rules.
   - *Cron timing note*: Scheduled GitHub Actions workflows may be delayed during platform load; expiration occurs on the **first successful scheduled run after the 7-day deadline**, not at an exact guaranteed minute.
4. **Linked PR Protection**:
   - If the assignee has an **open pull request** linked to the issue (`cross-referenced` or `Closes/Fixes/Resolves #<n>`), automatic expiration is skipped so work awaiting review is never unassigned.
5. **Maintainer Extensions (`/extend`)**:
   - Maintainers (`OWNER`, `MEMBER`, `COLLABORATOR`) can comment `/extend` to add **7 days** from the current UTC time (`<!-- assignment-extended:<login>:<untilIso> -->`).
6. **Re-Claim Cooldown**:
   - Immediately re-claiming an issue within **24 hours** of unassignment or expiration is blocked for non-maintainers to prevent resetting the 7-day clock.
7. **Advisory PR Policy Check (`pr-policy.yml`)**:
   - Runs on `pull_request_target` using **base-branch (`main`) scripts only** — never checks out or executes untrusted PR head code.
   - Verifies external PRs reference an open, `ready-for-contribution` same-repo issue via `Closes #N`, `Fixes #N`, or `Resolves #N` where the PR author is assigned (exempting maintainers and `dependabot[bot]`).
   - Posts/updates a single advisory comment (`<!-- pr-policy-advisory -->`) and never auto-closes PRs.
   - **Re-running**: Edit the PR description, push a commit, or re-run the workflow in Actions after approval/assignment.
8. **Label Synchronization (`labels.yml`)**:
   - Validates and syncs [.github/labels.yml](../.github/labels.yml) on merge to `main` (or manually via `workflow_dispatch` with optional `dry_run`), preserving unrelated labels.
9. **Path-Filtered CI & Required Status Check (`ci.yml`)**:
   - Detects changes across the root extension, `landing/`, and `promo-video/` so unrelated projects are skipped cleanly (while `promo-video/` only runs TypeScript + asset presence checks, never video renders).
   - The always-running **`CI Summary`** job evaluates all upstream jobs (allowing `skipped` or `success`) and serves as the single required status check for `main` branch protection.
10. **Dependabot & Draft Releases (`dependabot.yml`, `release.yml`)**:
    - [.github/dependabot.yml](../.github/dependabot.yml) schedules weekly grouped minor/patch updates for root `pnpm`, `/landing` `npm`, `/promo-video` `npm`, and `github-actions` (without auto-merge).
    - [.github/workflows/release.yml](../.github/workflows/release.yml) creates a **draft** GitHub Release on `v*` semantic tags after verifying `main` ancestry, `package.json` / `CHANGELOG.md` parity, tests, and ZIP safety; see [RELEASE.md](./RELEASE.md).
11. **PR Summary & Merge-Readiness Labels (`pr-status.yml`)**:
    - Runs on `workflow_run` after `CI/CD Pipeline` completes (safe for fork PRs without checking out PR code).
    - Posts/updates a single summary comment (`<!-- pr-status-summary -->`) listing touched project areas, changed files, and CI job results, and applies `ready-to-merge` on success or `needs-fixes` on failure.
