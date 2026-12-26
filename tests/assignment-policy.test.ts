import { describe, expect, it, vi } from 'vitest';
import {
  handleIssueCommentCommand,
  runAssignmentExpiry,
} from '../.github/scripts/assignment-policy.mjs';

function createMockGithub({
  issues = new Map(),
  timelineByIssue = new Map(),
  commentsByIssue = new Map(),
  openPrs = [],
  assignedOpenByUser = new Map(),
  failIssueNumbers = new Set(),
  onBeforeFreshGet,
}: {
  issues?: Map<number, any>;
  timelineByIssue?: Map<number, any[]>;
  commentsByIssue?: Map<number, any[]>;
  openPrs?: any[];
  assignedOpenByUser?: Map<string, any[]>;
  failIssueNumbers?: Set<number>;
  onBeforeFreshGet?: (issueNumber: number, callCount: number) => void;
}) {
  const getCalls = new Map<number, number>();
  const addedAssignees: Array<{ issueNumber: number; assignees: string[] }> = [];
  const removedAssignees: Array<{ issueNumber: number; assignees: string[] }> = [];
  const addedLabels: Array<{ issueNumber: number; labels: string[] }> = [];
  const removedLabels: Array<{ issueNumber: number; name: string }> = [];
  const createdComments: Array<{ issueNumber: number; body: string }> = [];

  const listForRepo = vi.fn(async (params: any) => {
    if (params.assignee) {
      return assignedOpenByUser.get(params.assignee) ?? [];
    }
    return [...issues.values()].filter((i) => i.state === (params.state || 'open'));
  });
  const listEventsForTimeline = vi.fn(async (params: any) => {
    if (failIssueNumbers.has(params.issue_number)) {
      throw new Error(`Simulated timeline failure on #${params.issue_number}`);
    }
    return timelineByIssue.get(params.issue_number) ?? [];
  });
  const listComments = vi.fn(async (params: any) => {
    return commentsByIssue.get(params.issue_number) ?? [];
  });
  const listPulls = vi.fn(async () => openPrs);

  const github = {
    paginate: vi.fn(async (fn: any, params: any) => fn(params)),
    rest: {
      issues: {
        listForRepo,
        listEventsForTimeline,
        listComments,
        get: vi.fn(async ({ issue_number }: any) => {
          const count = (getCalls.get(issue_number) ?? 0) + 1;
          getCalls.set(issue_number, count);
          onBeforeFreshGet?.(issue_number, count);
          const issue = issues.get(issue_number);
          return { data: structuredClone(issue) };
        }),
        addAssignees: vi.fn(async ({ issue_number, assignees }: any) => {
          addedAssignees.push({ issueNumber: issue_number, assignees });
          const issue = issues.get(issue_number);
          issue.assignees = [...(issue.assignees || []), ...assignees.map((login: string) => ({ login }))];
        }),
        removeAssignees: vi.fn(async ({ issue_number, assignees }: any) => {
          removedAssignees.push({ issueNumber: issue_number, assignees });
          const issue = issues.get(issue_number);
          issue.assignees = (issue.assignees || []).filter((a: any) => !assignees.includes(a.login));
        }),
        addLabels: vi.fn(async ({ issue_number, labels }: any) => {
          addedLabels.push({ issueNumber: issue_number, labels });
        }),
        removeLabel: vi.fn(async ({ issue_number, name }: any) => {
          removedLabels.push({ issueNumber: issue_number, name });
        }),
        createComment: vi.fn(async ({ issue_number, body }: any) => {
          createdComments.push({ issueNumber: issue_number, body });
          const existing = commentsByIssue.get(issue_number) ?? [];
          existing.push({ body, created_at: new Date().toISOString() });
          commentsByIssue.set(issue_number, existing);
        }),
      },
      pulls: {
        list: listPulls,
      },
    },
  };

  return {
    github,
    addedAssignees,
    removedAssignees,
    addedLabels,
    removedLabels,
    createdComments,
  };
}

describe('Phase 4 Assignment & Expiration Policy', () => {
  const baseNow = new Date('2026-12-11T12:00:00.000Z');

  it('allows contributor to claim their own approved issue (ready-for-contribution)', async () => {
    const issues = new Map([
      [
        42,
        {
          number: 42,
          state: 'open',
          user: { login: 'alice' },
          labels: [{ name: 'ready-for-contribution' }, { name: 'bug' }],
          assignees: [],
        },
      ],
    ]);
    const mock = createMockGithub({ issues });

    const res = await handleIssueCommentCommand({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      issueNumber: 42,
      requester: 'alice',
      authorAssociation: 'NONE',
      commentBody: '/assign',
      now: baseNow,
    });

    expect(res.action).toBe('assigned');
    expect(res.activeCount).toBe(1);
    expect(mock.addedAssignees).toEqual([{ issueNumber: 42, assignees: ['alice'] }]);
    expect(mock.createdComments[0].body).toContain('1 / 3');
    expect(mock.createdComments[0].body).toContain('2026-12-18 12:00 UTC');
    expect(mock.createdComments[0].body).toContain('CONTRIBUTING.md');
    expect(mock.createdComments[0].body).toContain('/extend');
  });

  it.each([
    ['alice', 'bob', 'NONE', 'rejected'],
    ['alice', 'bob', 'COLLABORATOR', 'rejected'],
    ['alice', 'bob', 'MEMBER', 'rejected'],
    ['alice', 'Owner', 'OWNER', 'assigned'],
    ['Owner', 'bob', 'NONE', 'assigned'],
    ['Alice', 'alice', 'NONE', 'assigned'],
  ])('issue by %s, /assign by %s (%s) is %s', async (author, requester, authorAssociation, expected) => {
    const issue = {
      number: 42,
      state: 'open',
      user: { login: author },
      labels: [{ name: 'ready-for-contribution' }],
      assignees: [],
    };
    const mock = createMockGithub({ issues: new Map([[42, issue]]) });
    const result = await handleIssueCommentCommand({
      github: mock.github,
      owner: 'owner',
      repo: 'AI-Context-Companion',
      issueNumber: 42,
      requester,
      authorAssociation,
      commentBody: '/assign',
      now: baseNow,
    });

    expect(result.action).toBe(expected);
    if (expected === 'assigned') {
      expect(mock.addedAssignees).toEqual([{ issueNumber: 42, assignees: [requester] }]);
    } else {
      expect(mock.createdComments).toHaveLength(1);
      expect(mock.createdComments[0].body).toContain('issue author or the repository owner');
      expect(mock.addedAssignees).toEqual([]);
      expect(mock.removedAssignees).toEqual([]);
      expect(mock.addedLabels).toEqual([]);
      expect(mock.removedLabels).toEqual([]);
    }
  });

  it('lets a previously assigned contributor step away from another author’s issue', async () => {
    const issue = { number: 42, user: { login: 'alice' }, assignees: [{ login: 'bob' }] };
    const mock = createMockGithub({ issues: new Map([[42, issue]]) });
    const result = await handleIssueCommentCommand({
      github: mock.github,
      owner: 'owner',
      repo: 'AI-Context-Companion',
      issueNumber: 42,
      requester: 'bob',
      authorAssociation: 'NONE',
      commentBody: '/unassign',
    });
    expect(result.action).toBe('unassigned');
    expect(mock.removedAssignees).toEqual([{ issueNumber: 42, assignees: ['bob'] }]);
    expect(mock.removedLabels).toEqual([{ issueNumber: 42, name: 'in-progress' }]);
  });

  it('rejects contributor claiming their own unapproved issue', async () => {
    const issues = new Map([
      [
        43,
        {
          number: 43,
          state: 'open',
          user: { login: 'alice' },
          labels: [{ name: 'needs-triage' }],
          assignees: [],
        },
      ],
    ]);
    const mock = createMockGithub({ issues });

    const res = await handleIssueCommentCommand({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      issueNumber: 43,
      requester: 'alice',
      authorAssociation: 'NONE',
      commentBody: '/assign',
      now: baseNow,
    });

    expect(res).toEqual({ action: 'rejected', reason: 'not_approved' });
    expect(mock.addedAssignees).toHaveLength(0);
    expect(mock.createdComments[0].body).toContain('ready-for-contribution');
  });

  it('allows contributor with 2 active assignments (3rd allowed) and rejects at 3 active assignments', async () => {
    const issues = new Map([
      [50, { number: 50, state: 'open', user: { login: 'vib3withsimran' }, labels: [{ name: 'ready-for-contribution' }], assignees: [] }],
      [51, { number: 51, state: 'open', user: { login: 'vib3withsimran' }, labels: [{ name: 'ready-for-contribution' }], assignees: [] }],
    ]);

    const mock2 = createMockGithub({
      issues,
      assignedOpenByUser: new Map([['bob', [{ number: 10 }, { number: 11 }]]]),
    });
    const resOk = await handleIssueCommentCommand({
      github: mock2.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      issueNumber: 50,
      requester: 'bob',
      authorAssociation: 'CONTRIBUTOR',
      commentBody: '/assign',
      now: baseNow,
    });
    expect(resOk.action).toBe('assigned');
    expect(resOk.activeCount).toBe(3);

    const mock3 = createMockGithub({
      issues,
      assignedOpenByUser: new Map([
        ['bob', [{ number: 10 }, { number: 11 }, { number: 12 }, { number: 99, pull_request: {} }]],
      ]),
    });
    const resReject = await handleIssueCommentCommand({
      github: mock3.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      issueNumber: 51,
      requester: 'bob',
      authorAssociation: 'CONTRIBUTOR',
      commentBody: '/assign',
      now: baseNow,
    });
    expect(resReject).toEqual({ action: 'rejected', reason: 'limit_reached', activeCount: 3 });
    expect(mock3.createdComments[0].body).toContain('3 / 3');
  });

  it('handles assignment younger than 7 days, 6-day reminder deduplication, and >=7 day expiry', async () => {
    const assigned5dAgo = new Date(baseNow.getTime() - 5 * 86400_000).toISOString();
    const assigned6_2dAgo = new Date(baseNow.getTime() - 6.2 * 86400_000).toISOString();
    const assigned7_1dAgo = new Date(baseNow.getTime() - 7.1 * 86400_000).toISOString();

    const issues = new Map([
      [1, { number: 1, state: 'open', labels: [{ name: 'ready-for-contribution' }, { name: 'in-progress' }], assignees: [{ login: 'u1' }] }],
      [2, { number: 2, state: 'open', labels: [{ name: 'ready-for-contribution' }, { name: 'in-progress' }], assignees: [{ login: 'u2' }] }],
      [3, { number: 3, state: 'open', labels: [{ name: 'ready-for-contribution' }, { name: 'in-progress' }], assignees: [{ login: 'u3' }] }],
    ]);
    const timelineByIssue = new Map([
      [1, [{ event: 'assigned', assignee: { login: 'u1' }, created_at: assigned5dAgo }]],
      [2, [{ event: 'assigned', assignee: { login: 'u2' }, created_at: assigned6_2dAgo }]],
      [3, [{ event: 'assigned', assignee: { login: 'u3' }, created_at: assigned7_1dAgo }]],
    ]);
    const mock = createMockGithub({ issues, timelineByIssue });

    const run1 = await runAssignmentExpiry({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      now: baseNow,
    });

    expect(run1.reminders).toEqual([{ issue: 2, login: 'u2' }]);
    expect(run1.expired).toEqual([{ issue: 3, logins: ['u3'] }]);
    expect(mock.removedAssignees).toEqual([{ issueNumber: 3, assignees: ['u3'] }]);
    expect(mock.removedLabels).toEqual([{ issueNumber: 3, name: 'in-progress' }]);

    // Run again 2 hours later: reminder on #2 must be deduplicated
    const run2 = await runAssignmentExpiry({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      now: new Date(baseNow.getTime() + 2 * 3600_000),
    });
    expect(run2.reminders).toEqual([]);
  });

  it('uses latest assignment timestamp on reassignment and blocks <24h self-reclaim bypass', async () => {
    const oldUnassign = new Date(baseNow.getTime() - 2 * 3600_000).toISOString();
    const issues = new Map([
      [60, { number: 60, state: 'open', user: { login: 'vib3withsimran' }, labels: [{ name: 'ready-for-contribution' }], assignees: [] }],
      [61, { number: 61, state: 'open', labels: [{ name: 'ready-for-contribution' }, { name: 'in-progress' }], assignees: [{ login: 'carol' }] }],
    ]);
    const timelineByIssue = new Map([
      [60, [{ event: 'unassigned', assignee: { login: 'alice' }, created_at: oldUnassign }]],
      [
        61,
        [
          { event: 'assigned', assignee: { login: 'carol' }, created_at: new Date(baseNow.getTime() - 10 * 86400_000).toISOString() },
          { event: 'unassigned', assignee: { login: 'carol' }, created_at: new Date(baseNow.getTime() - 8 * 86400_000).toISOString() },
          { event: 'assigned', assignee: { login: 'carol' }, created_at: new Date(baseNow.getTime() - 2 * 86400_000).toISOString() },
        ],
      ],
    ]);

    const mock = createMockGithub({ issues, timelineByIssue });
    const bypass = await handleIssueCommentCommand({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      issueNumber: 60,
      requester: 'alice',
      authorAssociation: 'NONE',
      commentBody: '/assign',
      now: baseNow,
    });
    expect(bypass).toEqual({ action: 'rejected', reason: 'cooldown' });

    // Issue #61's latest assignment is 2 days old, so it must NOT expire
    const expiry = await runAssignmentExpiry({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      now: baseNow,
    });
    expect(expiry.expired).toEqual([]);
  });

  it('honors maintainer-approved /extend and protects contributors with open linked PRs', async () => {
    const assigned8dAgo = new Date(baseNow.getTime() - 8 * 86400_000).toISOString();
    const issues = new Map([
      [70, { number: 70, state: 'open', labels: [{ name: 'ready-for-contribution' }, { name: 'in-progress' }], assignees: [{ login: 'dev1' }] }],
      [71, { number: 71, state: 'open', labels: [{ name: 'ready-for-contribution' }, { name: 'in-progress' }], assignees: [{ login: 'dev2' }] }],
    ]);
    const timelineByIssue = new Map([
      [70, [{ event: 'assigned', assignee: { login: 'dev1' }, created_at: assigned8dAgo }]],
      [
        71,
        [
          { event: 'assigned', assignee: { login: 'dev2' }, created_at: assigned8dAgo },
          {
            event: 'cross-referenced',
            source: { issue: { pull_request: {}, state: 'open', user: { login: 'dev2' } } },
          },
        ],
      ],
    ]);
    const mock = createMockGithub({ issues, timelineByIssue });

    const ext = await handleIssueCommentCommand({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      issueNumber: 70,
      requester: 'vib3withsimran',
      authorAssociation: 'OWNER',
      commentBody: '/extend',
      now: baseNow,
    });
    expect(ext.action).toBe('extended');

    const expiry = await runAssignmentExpiry({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      now: baseNow,
    });
    expect(expiry.expired).toEqual([]);
    expect(expiry.skippedLinkedPr).toEqual([{ issue: 71, login: 'dev2' }]);
  });

  it('rejects closed issues, detects concurrent state races, and tolerates partial API failures', async () => {
    const issues = new Map([
      [80, { number: 80, state: 'closed', labels: [{ name: 'ready-for-contribution' }], assignees: [] }],
      [81, { number: 81, state: 'open', user: { login: 'vib3withsimran' }, labels: [{ name: 'ready-for-contribution' }], assignees: [] }],
      [82, { number: 82, state: 'open', labels: [{ name: 'ready-for-contribution' }, { name: 'in-progress' }], assignees: [{ login: 'u4' }] }],
      [83, { number: 83, state: 'open', labels: [{ name: 'ready-for-contribution' }, { name: 'in-progress' }], assignees: [{ login: 'u5' }] }],
    ]);
    const timelineByIssue = new Map([
      [83, [{ event: 'assigned', assignee: { login: 'u5' }, created_at: new Date(baseNow.getTime() - 9 * 86400_000).toISOString() }]],
    ]);

    const mock = createMockGithub({
      issues,
      timelineByIssue,
      failIssueNumbers: new Set([82]),
      onBeforeFreshGet: (num, count) => {
        // Simulate concurrent assignment winning the race on #81 between initial check and re-fetch
        if (num === 81 && count === 2) {
          const target = issues.get(81);
          if (target) target.assignees = [{ login: 'other-user' }];
        }
      },
    });

    const closedRes = await handleIssueCommentCommand({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      issueNumber: 80,
      requester: 'alice',
      authorAssociation: 'NONE',
      commentBody: '/assign',
      now: baseNow,
    });
    expect(closedRes).toEqual({ action: 'rejected', reason: 'closed' });

    const raceRes = await handleIssueCommentCommand({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      issueNumber: 81,
      requester: 'alice',
      authorAssociation: 'NONE',
      commentBody: '/assign',
      now: baseNow,
    });
    expect(raceRes).toEqual({ action: 'rejected', reason: 'race_changed' });

    const expiry = await runAssignmentExpiry({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      now: baseNow,
    });
    expect(expiry.errors).toHaveLength(1);
    expect(expiry.errors[0].issue).toBe(82);
    expect(expiry.expired).toEqual([{ issue: 83, logins: ['u5'] }]);
  });
});
