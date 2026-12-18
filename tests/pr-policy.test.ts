import fs from 'fs';
import { describe, expect, it, vi } from 'vitest';
import {
  detectWocsProgram,
  extractLinkedIssueNumbers,
  validatePullRequestPolicy,
  WOCS_LABEL,
} from '../.github/scripts/pr-policy.mjs';
import { parseAndValidateLabelsYaml, syncLabels } from '../.github/scripts/labels-sync.mjs';

function createPrMock({ issues = new Map(), comments = [] }: { issues?: Map<number, any>; comments?: any[] }) {
  const createdComments: string[] = [];
  const updatedComments: string[] = [];

  const github = {
    paginate: vi.fn(async (fn: any, params: any) => fn(params)),
    rest: {
      issues: {
        get: vi.fn(async ({ issue_number }: any) => {
          const item = issues.get(issue_number);
          if (!item) throw new Error('Not found');
          return { data: item };
        }),
        listComments: vi.fn(async () => comments),
        createComment: vi.fn(async ({ body }: any) => {
          createdComments.push(body);
        }),
        updateComment: vi.fn(async ({ body }: any) => {
          updatedComments.push(body);
        }),
      },
    },
  };
  return { github, createdComments, updatedComments };
}

describe('Phase 4 PR Policy & Label Sync', () => {
  it('extracts Closes, Fixes, and Resolves issue numbers from same-repo references only', () => {
    const body = [
      'Fixes #12',
      'Closes https://github.com/vib3withsimran/AI-Context-Companion/issues/34',
      'Resolves https://github.com/other/repo/issues/99',
    ].join('\n');

    expect(extractLinkedIssueNumbers(body, 'vib3withsimran', 'AI-Context-Companion')).toEqual([12, 34]);
  });

  it('exempts maintainers and dependabot[bot]', async () => {
    const mock = createPrMock({});
    const maintainer = await validatePullRequestPolicy({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      prNumber: 101,
      prBody: 'No issue link',
      authorLogin: 'vib3withsimran',
      authorAssociation: 'OWNER',
    });
    const dependabot = await validatePullRequestPolicy({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      prNumber: 102,
      prBody: 'Bump vitest',
      authorLogin: 'dependabot[bot]',
      authorAssociation: 'NONE',
    });
    expect(maintainer.status).toBe('exempt');
    expect(dependabot.status).toBe('exempt');
    expect(mock.createdComments).toHaveLength(0);
  });

  it('posts advisory failure when PR lacks link, links unapproved/closed issue, or author is unassigned', async () => {
    const issues = new Map([
      [
        10,
        { number: 10, state: 'closed', labels: [{ name: 'ready-for-contribution' }], assignees: [{ login: 'alice' }] },
      ],
      [11, { number: 11, state: 'open', labels: [{ name: 'needs-triage' }], assignees: [{ login: 'alice' }] }],
      [12, { number: 12, state: 'open', labels: [{ name: 'ready-for-contribution' }], assignees: [{ login: 'bob' }] }],
    ]);
    const mock = createPrMock({ issues });

    const rMissing = await validatePullRequestPolicy({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      prNumber: 200,
      prBody: 'Some fix',
      authorLogin: 'alice',
      authorAssociation: 'NONE',
    });
    expect(rMissing.status).toBe('advisory_fail');

    const rInvalid = await validatePullRequestPolicy({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      prNumber: 201,
      prBody: 'Closes #10, Fixes #11, Resolves #12',
      authorLogin: 'alice',
      authorAssociation: 'NONE',
    });
    expect(rInvalid.status).toBe('advisory_fail');
    expect(rInvalid.reasons).toHaveLength(3);
  });

  it('passes when PR links an open approved issue assigned to the author and resolves prior advisory comment', async () => {
    const issues = new Map([
      [
        15,
        { number: 15, state: 'open', labels: [{ name: 'ready-for-contribution' }], assignees: [{ login: 'alice' }] },
      ],
    ]);
    const mock = createPrMock({
      issues,
      comments: [{ id: 555, body: 'Old failure\n<!-- pr-policy-advisory -->' }],
    });

    const res = await validatePullRequestPolicy({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      prNumber: 202,
      prBody: 'Closes #15',
      authorLogin: 'alice',
      authorAssociation: 'CONTRIBUTOR',
    });

    expect(res.status).toBe('pass');
    expect(mock.updatedComments).toHaveLength(1);
    expect(mock.updatedComments[0]).toContain('All issue-first checks passed');
  });

  it('parses .github/labels.yml and syncs missing/changed labels while preserving unrelated ones', async () => {
    const yamlText = fs.readFileSync('.github/labels.yml', 'utf8');
    const parsed = parseAndValidateLabelsYaml(yamlText);
    expect(parsed.length).toBeGreaterThanOrEqual(19);

    const created: string[] = [];
    const updated: string[] = [];
    const github = {
      paginate: vi.fn(async (fn: any, p: any) => fn(p)),
      rest: {
        issues: {
          listLabelsForRepo: vi.fn(async () => [
            { name: 'bug', color: '000000', description: 'Old desc' },
            { name: 'custom-unrelated', color: '111111', description: 'Keep me' },
          ]),
          createLabel: vi.fn(async ({ name }: any) => created.push(name)),
          updateLabel: vi.fn(async ({ name }: any) => updated.push(name)),
        },
      },
    };

    const res = await syncLabels({
      github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      yamlText,
    });
    expect(updated).toEqual(['bug']);
    expect(created).toContain('needs-triage');
    expect(created).toContain('wocs');
    expect(created).toContain('level 1');
    expect(created).toContain('level 2');
    expect(created).toContain('level 3');
    expect(res.preservedCount).toBe(1);
  });

  it('previews label changes in dryRun mode without making write calls (#62)', async () => {
    const yamlText = [
      '- name: New',
      '  color: 0e8a16',
      '  description: Brand new label',
      '- name: Update',
      '  color: ff0000',
      '  description: Updated description',
      '- name: Keep',
      '  color: 1d76db',
      '  description: Unchanged description',
    ].join('\n');

    const createLabel = vi.fn(async () => undefined);
    const updateLabel = vi.fn(async () => undefined);
    const deleteLabel = vi.fn(async () => undefined);

    const github = {
      paginate: vi.fn(async (fn: (p: unknown) => Promise<unknown>, p: unknown) => fn(p)),
      rest: {
        issues: {
          listLabelsForRepo: vi.fn(async () => [
            {
              name: 'Update',
              color: '000000',
              description: 'Updated description',
            },
            {
              name: 'Keep',
              color: '1d76db',
              description: 'Unchanged description',
            },
            { name: 'Other', color: 'ededed', description: 'Unrelated' },
          ]),
          createLabel,
          updateLabel,
          deleteLabel,
        },
      },
    };

    const res = await syncLabels({
      github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      yamlText,
      dryRun: true,
    });

    expect(res).toEqual({
      created: ['New'],
      updated: ['Update'],
      unchanged: ['Keep'],
      preservedCount: 1,
    });
    expect(createLabel).not.toHaveBeenCalled();
    expect(updateLabel).not.toHaveBeenCalled();
    expect(deleteLabel).not.toHaveBeenCalled();
  });

  it('detects Winter of Social Code only when checked or explicitly written and applies wocs label', async () => {
    const uncheckedBody = `
## Contribution Program
- [ ] Winter of Social Code (WoCS)
- [x] Independent / Open Source Contributor
`;
    expect(detectWocsProgram(uncheckedBody)).toBe(false);

    const checkedBody = `
Closes #15
## Contribution Program
- [x] Winter of Social Code (WoCS)
- [ ] Independent / Open Source Contributor
`;
    expect(detectWocsProgram(checkedBody)).toBe(true);
    expect(detectWocsProgram('## Contribution Program\n- [ ] Winter of Social Code (WoCS)\n- [ ] Other: WoCS')).toBe(
      true,
    );

    const addLabels = vi.fn(async () => {});
    const mock = createPrMock({
      issues: new Map([
        [
          15,
          {
            state: 'open',
            labels: [{ name: 'ready-for-contribution' }],
            assignees: [{ login: 'alice' }],
          },
        ],
      ]),
    });
    (mock.github.rest.issues as any).addLabels = addLabels;

    await validatePullRequestPolicy({
      github: mock.github,
      owner: 'vib3withsimran',
      repo: 'AI-Context-Companion',
      prNumber: 303,
      prBody: checkedBody,
      authorLogin: 'alice',
      authorAssociation: 'CONTRIBUTOR',
    });

    expect(addLabels).toHaveBeenCalledWith(
      expect.objectContaining({
        issue_number: 303,
        labels: [WOCS_LABEL],
      }),
    );
  });
});
