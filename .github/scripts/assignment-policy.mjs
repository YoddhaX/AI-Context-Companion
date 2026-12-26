export const MAX_ACTIVE_ASSIGNMENTS = 3;
export const REMINDER_DAYS = 6;
export const EXPIRY_DAYS = 7;
export const EXTENSION_DAYS = 7;
export const REASSIGN_COOLDOWN_HOURS = 24;

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

export function formatUtcDate(dateOrIso) {
  const d = typeof dateOrIso === 'string' ? new Date(dateOrIso) : dateOrIso;
  return d.toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
}

export function parseCommand(body) {
  const firstLine = (body || '').trim().split(/\r?\n/)[0].trim().toLowerCase();
  if (firstLine === '/assign' || firstLine.startsWith('/assign ')) return 'assign';
  if (firstLine === '/unassign' || firstLine.startsWith('/unassign ')) return 'unassign';
  if (firstLine === '/extend' || firstLine.startsWith('/extend ')) return 'extend';
  return null;
}

export function isMaintainerAssociation(association) {
  return association === 'OWNER' || association === 'MEMBER' || association === 'COLLABORATOR';
}

/**
 * Counts open issues (excluding PRs) currently assigned to `username` using paginated API results.
 */
export async function countOpenAssignedIssues(github, owner, repo, username) {
  const items = await github.paginate(github.rest.issues.listForRepo, {
    owner,
    repo,
    assignee: username,
    state: 'open',
    per_page: 100,
  });
  return items.filter((item) => !item.pull_request);
}

/**
 * Finds the latest `assigned` and `unassigned` timeline timestamps for `username` on an issue.
 * Never falls back to `issue.created_at` or `issue.updated_at`.
 */
export function extractAssignmentTimestamps(events, username) {
  let latestAssignedAt = null;
  let latestUnassignedAt = null;

  for (const ev of events) {
    const target = ev.assignee?.login || ev.user?.login;
    if (ev.event === 'assigned' && target === username && ev.created_at) {
      if (!latestAssignedAt || ev.created_at > latestAssignedAt) {
        latestAssignedAt = ev.created_at;
      }
    }
    if (ev.event === 'unassigned' && target === username && ev.created_at) {
      if (!latestUnassignedAt || ev.created_at > latestUnassignedAt) {
        latestUnassignedAt = ev.created_at;
      }
    }
  }

  return { latestAssignedAt, latestUnassignedAt };
}

/**
 * Checks if `comments` contain a maintainer extension marker newer than `assignedAt`.
 * Marker format: `<!-- assignment-extended:<login>:<untilIso> -->`
 */
export function getExtensionDeadline(comments, login, assignedAtIso) {
  const prefix = `<!-- assignment-extended:${login}:`;
  let bestUntil = null;
  for (const c of comments) {
    if (c.created_at && assignedAtIso && c.created_at < assignedAtIso) continue;
    const body = c.body || '';
    const idx = body.indexOf(prefix);
    if (idx === -1) continue;
    const endIdx = body.indexOf('-->', idx + prefix.length);
    if (endIdx === -1) continue;
    const iso = body.slice(idx + prefix.length, endIdx).trim();
    if (!Number.isNaN(Date.parse(iso)) && (!bestUntil || iso > bestUntil)) {
      bestUntil = iso;
    }
  }
  return bestUntil;
}

export function hasReminderComment(comments, login, assignedAtIso) {
  const marker = `<!-- assignment-reminder:${login}:${assignedAtIso} -->`;
  return comments.some((c) => (c.body || '').includes(marker));
}

/**
 * Detects whether an open PR linked to `issueNumber` (authored by `login` or referencing Fixes/Closes #<n>)
 * is currently open and awaiting review.
 */
export async function hasOpenLinkedPullRequest(github, owner, repo, issueNumber, login, timelineEvents) {
  for (const ev of timelineEvents) {
    const srcIssue = ev.source?.issue;
    if (
      ev.event === 'cross-referenced' &&
      srcIssue?.pull_request &&
      srcIssue.state === 'open' &&
      (!login || srcIssue.user?.login === login)
    ) {
      return true;
    }
  }

  // Fallback check via open PRs list for explicit Closes/Fixes/Resolves #<issueNumber>
  const prs = await github.paginate(github.rest.pulls.list, {
    owner,
    repo,
    state: 'open',
    per_page: 100,
  });
  const refRe = new RegExp(`(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\\s+#${issueNumber}\\b`, 'i');
  return prs.some((pr) => (!login || pr.user?.login === login) && refRe.test(pr.body || ''));
}

export async function handleIssueCommentCommand({
  github,
  owner,
  repo,
  issueNumber,
  requester,
  authorAssociation,
  commentBody,
  now = new Date(),
}) {
  const cmd = parseCommand(commentBody);
  if (!cmd) return { action: 'ignored' };

  // Re-fetch fresh issue state before any mutation
  const { data: issue } = await github.rest.issues.get({
    owner,
    repo,
    issue_number: issueNumber,
  });

  if (issue.pull_request) return { action: 'ignored' };

  const contributingUrl = `https://github.com/${owner}/${repo}/blob/main/CONTRIBUTING.md`;

  if (cmd === 'extend') {
    if (!isMaintainerAssociation(authorAssociation)) {
      await github.rest.issues.createComment({
        owner,
        repo,
        issue_number: issueNumber,
        body: `@${requester} Only maintainers can grant assignment extensions (\`/extend\`). Please comment explaining your progress so the maintainer can review.`,
      });
      return { action: 'rejected', reason: 'not_maintainer' };
    }
    const assignees = (issue.assignees || []).map((a) => a.login);
    if (assignees.length === 0) {
      return { action: 'rejected', reason: 'no_assignees' };
    }
    const extendedUntil = new Date(now.getTime() + EXTENSION_DAYS * DAY_MS).toISOString();
    const markers = assignees.map((a) => `<!-- assignment-extended:${a}:${extendedUntil} -->`).join('\n');
    await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: issueNumber,
      body: `Assignment extended by ${EXTENSION_DAYS} days for ${assignees.map((a) => `@${a}`).join(', ')}. New expiration: **${formatUtcDate(extendedUntil)}**.\n\n${markers}`,
    });
    return { action: 'extended', assignees, extendedUntil };
  }

  if (cmd === 'unassign') {
    const isAssigned = (issue.assignees || []).some((a) => a.login === requester);
    if (!isAssigned) {
      return { action: 'ignored' };
    }
    await github.rest.issues.removeAssignees({
      owner,
      repo,
      issue_number: issueNumber,
      assignees: [requester],
    });
    const remaining = (issue.assignees || []).filter((a) => a.login !== requester);
    if (remaining.length === 0) {
      await github.rest.issues
        .removeLabel({ owner, repo, issue_number: issueNumber, name: 'in-progress' })
        .catch(() => {});
    }
    await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: issueNumber,
      body: `@${requester} has been unassigned from #${issueNumber}.`,
    });
    return { action: 'unassigned', requester };
  }

  // cmd === 'assign'
  if (issue.state !== 'open') {
    await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: issueNumber,
      body: `@${requester} Cannot assign #${issueNumber} because this issue is closed. Please find an open \`ready-for-contribution\` issue.`,
    });
    return { action: 'rejected', reason: 'closed' };
  }

  const labelNames = new Set((issue.labels || []).map((l) => (typeof l === 'string' ? l : l.name)));
  if (!labelNames.has('ready-for-contribution') || labelNames.has('needs-triage')) {
    await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: issueNumber,
      body: `@${requester} Cannot assign #${issueNumber} yet: this issue is awaiting maintainer approval (\`ready-for-contribution\`). Submitting or commenting on an issue does not grant approval automatically. See [CONTRIBUTING.md](${contributingUrl}).`,
    });
    return { action: 'rejected', reason: 'not_approved' };
  }

  if (labelNames.has('blocked')) {
    await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: issueNumber,
      body: `@${requester} Cannot assign #${issueNumber} because it is currently marked \`blocked\`.`,
    });
    return { action: 'rejected', reason: 'blocked' };
  }

  const currentAssignees = (issue.assignees || []).map((a) => a.login);
  if (currentAssignees.length > 0) {
    const who = currentAssignees.map((a) => `@${a}`).join(', ');
    await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: issueNumber,
      body: `@${requester} Issue #${issueNumber} is already assigned to ${who}. Please choose an unassigned \`ready-for-contribution\` issue.`,
    });
    return { action: 'rejected', reason: 'already_assigned' };
  }

  const issueAuthor = issue.user?.login?.toLowerCase();
  const repoOwner = owner.toLowerCase();
  const claimant = requester.toLowerCase();
  if (issueAuthor !== repoOwner && claimant !== issueAuthor && claimant !== repoOwner) {
    await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: issueNumber,
      body: `@${requester} Only the issue author or the repository owner can claim #${issueNumber}. You can claim an approved issue opened by the repository owner instead.`,
    });
    return { action: 'rejected', reason: 'author_restricted' };
  }

  // Protect against immediate reassignment bypassing the 7-day expiration clock
  const timeline = await github.paginate(github.rest.issues.listEventsForTimeline, {
    owner,
    repo,
    issue_number: issueNumber,
    per_page: 100,
  });
  const { latestUnassignedAt } = extractAssignmentTimestamps(timeline, requester);
  if (latestUnassignedAt && !isMaintainerAssociation(authorAssociation)) {
    const hoursSinceUnassign = (now.getTime() - Date.parse(latestUnassignedAt)) / HOUR_MS;
    if (hoursSinceUnassign < REASSIGN_COOLDOWN_HOURS) {
      await github.rest.issues.createComment({
        owner,
        repo,
        issue_number: issueNumber,
        body: `@${requester} Cannot immediately re-claim #${issueNumber} within ${REASSIGN_COOLDOWN_HOURS} hours of unassignment/expiration. Please wait for the cooldown or ask a maintainer for an extension before expiring.`,
      });
      return { action: 'rejected', reason: 'cooldown' };
    }
  }

  // Enforce 3-issue maximum active assignment limit
  const activeIssues = await countOpenAssignedIssues(github, owner, repo, requester);
  if (activeIssues.length >= MAX_ACTIVE_ASSIGNMENTS) {
    const list = activeIssues.map((i) => `#${i.number}`).join(', ');
    await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: issueNumber,
      body: `@${requester} You currently have **${activeIssues.length} / ${MAX_ACTIVE_ASSIGNMENTS}** active assigned issues (${list}), which is the maximum allowed. Please finish an active PR or comment \`/unassign\` on one of your open issues before claiming #${issueNumber}.`,
    });
    return { action: 'rejected', reason: 'limit_reached', activeCount: activeIssues.length };
  }

  // Re-fetch issue immediately prior to mutation to avoid race conditions
  const { data: freshIssue } = await github.rest.issues.get({
    owner,
    repo,
    issue_number: issueNumber,
  });
  if (freshIssue.state !== 'open' || (freshIssue.assignees || []).length > 0) {
    await github.rest.issues.createComment({
      owner,
      repo,
      issue_number: issueNumber,
      body: `@${requester} Issue #${issueNumber} changed state before assignment could complete. Please refresh and check the current status.`,
    });
    return { action: 'rejected', reason: 'race_changed' };
  }

  await github.rest.issues.addAssignees({
    owner,
    repo,
    issue_number: issueNumber,
    assignees: [requester],
  });
  await github.rest.issues.addLabels({
    owner,
    repo,
    issue_number: issueNumber,
    labels: ['in-progress'],
  });

  const newCount = activeIssues.length + 1;
  const expiresAt = new Date(now.getTime() + EXPIRY_DAYS * DAY_MS);
  await github.rest.issues.createComment({
    owner,
    repo,
    issue_number: issueNumber,
    body: [
      `Assigned #${issueNumber} to @${requester}.`,
      `- **Active assignments**: ${newCount} / ${MAX_ACTIVE_ASSIGNMENTS}`,
      `- **Assignment expires**: ${formatUtcDate(expiresAt)} (${EXPIRY_DAYS} days)`,
      `- **Guidelines**: [CONTRIBUTING.md](${contributingUrl})`,
      `- **Need more time?** Comment with a progress update before expiration to request a maintainer \`/extend\`.`,
    ].join('\n'),
  });

  return { action: 'assigned', requester, activeCount: newCount, expiresAt: expiresAt.toISOString() };
}

export async function runAssignmentExpiry({
  github,
  owner,
  repo,
  now = new Date(),
  dryRun = false,
}) {
  const openItems = await github.paginate(github.rest.issues.listForRepo, {
    owner,
    repo,
    state: 'open',
    per_page: 100,
  });
  const openIssues = openItems.filter((i) => !i.pull_request && (i.assignees || []).length > 0);

  const results = { reminders: [], expired: [], skippedLinkedPr: [], errors: [] };

  for (const item of openIssues) {
    try {
      // Re-fetch fresh state before acting
      const { data: issue } = await github.rest.issues.get({
        owner,
        repo,
        issue_number: item.number,
      });
      if (issue.state !== 'open' || (issue.assignees || []).length === 0) continue;

      const timeline = await github.paginate(github.rest.issues.listEventsForTimeline, {
        owner,
        repo,
        issue_number: issue.number,
        per_page: 100,
      });
      const comments = await github.paginate(github.rest.issues.listComments, {
        owner,
        repo,
        issue_number: issue.number,
        per_page: 100,
      });

      const expiredLogins = [];

      for (const assignee of issue.assignees) {
        const login = assignee.login;
        const { latestAssignedAt } = extractAssignmentTimestamps(timeline, login);
        if (!latestAssignedAt) continue;

        const hasOpenPr = await hasOpenLinkedPullRequest(
          github,
          owner,
          repo,
          issue.number,
          login,
          timeline,
        );
        if (hasOpenPr) {
          results.skippedLinkedPr.push({ issue: issue.number, login });
          continue;
        }

        const assignedMs = Date.parse(latestAssignedAt);
        const defaultExpiryMs = assignedMs + EXPIRY_DAYS * DAY_MS;
        const extIso = getExtensionDeadline(comments, login, latestAssignedAt);
        const effectiveExpiryMs = extIso ? Math.max(defaultExpiryMs, Date.parse(extIso)) : defaultExpiryMs;
        const reminderMs = effectiveExpiryMs - 1 * DAY_MS; // ~1 day before expiry (Day 6 for 7-day window)

        if (now.getTime() >= effectiveExpiryMs) {
          expiredLogins.push({ login, latestAssignedAt });
        } else if (now.getTime() >= reminderMs && !hasReminderComment(comments, login, latestAssignedAt)) {
          if (!dryRun) {
            await github.rest.issues.createComment({
              owner,
              repo,
              issue_number: issue.number,
              body: `Friendly reminder for @${login}: your assignment on #${issue.number} will expire on **${formatUtcDate(new Date(effectiveExpiryMs))}** unless a linked PR is opened or a maintainer grants \`/extend\`.\n\n<!-- assignment-reminder:${login}:${latestAssignedAt} -->`,
            });
          }
          results.reminders.push({ issue: issue.number, login });
        }
      }

      if (expiredLogins.length > 0) {
        const toRemove = expiredLogins.map((e) => e.login);
        if (!dryRun) {
          await github.rest.issues.removeAssignees({
            owner,
            repo,
            issue_number: issue.number,
            assignees: toRemove,
          });
          const remaining = (issue.assignees || []).filter((a) => !toRemove.includes(a.login));
          if (remaining.length === 0) {
            await github.rest.issues
              .removeLabel({ owner, repo, issue_number: issue.number, name: 'in-progress' })
              .catch(() => {});
          }
          await github.rest.issues.createComment({
            owner,
            repo,
            issue_number: issue.number,
            body: `Assignment expired for ${toRemove.map((u) => `@${u}`).join(', ')} after ${EXPIRY_DAYS} days with no open linked PR. The issue remains open.`,
          });
        }
        results.expired.push({ issue: issue.number, logins: toRemove });
      }
    } catch (err) {
      results.errors.push({
        issue: item.number,
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return results;
}
