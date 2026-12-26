import { describe, it, expect } from 'vitest';
import {
  canonicalLimitId,
  computeBucketView,
  describeFrameShape,
  extractStreamUsageFromFrame,
  ingestReadings,
  parseResetFlexible,
  parseUsage,
  recordTurnEvent,
  resolveAccountKey,
} from '@/lib/usage-engine';
import { derivePlan, normalizeOrgs, pickClaudeOrg } from '@/lib/claude-org';
import { classifyClaudeUsageLabel, pctFromUsageText } from '@/lib/scrapers';
import type { BucketReading, TurnEvent, UsageEngineStorage } from '@/lib/usage-types';

const HOUR = 3_600_000;
const empty = (active = 'org-1'): UsageEngineStorage => ({ schemaVersion: 3, accounts: {}, activeAccountKey: active });

const reading = (over: Partial<BucketReading> = {}): BucketReading => ({
  accountKey: 'org-1',
  bucketId: 'five_hour',
  kind: 'session',
  pct: 40,
  rawPct: 40,
  resetsAt: 10 * HOUR,
  source: 'provider_api',
  fetchedAt: 1_000,
  ...over,
});

const turn = (id: string, t: number, accountKey = 'org-1'): TurnEvent => ({
  id, accountKey, t, ctxTok: 1000, outTok: 0, tools: [], attachments: 0, aborted: false, settled: true,
});

describe('Usage accuracy fixes', () => {
  it('maps limits[] items to canonical bucket ids so different limits never collide', () => {
    const parsed = parseUsage(
      {
        limits: [
          { kind: 'session', percent: 31, resets_at: '2026-12-01T05:00:00Z' },
          { kind: 'weekly_all', percent: 12, resets_at: '2026-12-05T00:00:00Z' },
          { kind: 'weekly_scoped', scope: 'sonnet', percent: 7, resets_at: '2026-12-05T00:00:00Z' },
          { kind: 'weekly_scoped', scope: 'opus', percent: 55, resets_at: '2026-12-05T00:00:00Z' },
        ],
      },
      'org-1',
      1000,
    );
    const byId = Object.fromEntries(parsed.buckets.map((b) => [b.bucketId, b.pct]));
    expect(byId['five_hour']).toBe(31);
    expect(byId['seven_day']).toBe(12);
    expect(byId['seven_day_sonnet']).toBe(7);
    expect(byId['seven_day_opus']).toBe(55);
    expect(parsed.buckets.length).toBe(4);
  });

  it('keeps two weekly limits even when one has no scope field (label only)', () => {
    const parsed = parseUsage(
      {
        limits: [
          { kind: 'weekly_all', percent: 20 },
          { kind: 'weekly', label: 'Weekly (Sonnet only)', percent: 9 },
        ],
      },
      'org-1',
      1000,
    );
    expect(parsed.buckets.length).toBe(2);
    expect(parsed.buckets[0].pct).toBe(20);
    expect(parsed.buckets[1].pct).toBe(9);
  });

  it('does not duplicate a limit reported by both limits[] and the legacy flat keys', () => {
    const parsed = parseUsage(
      {
        limits: [{ kind: 'session', percent: 44, resets_at: '2026-12-01T05:00:00Z' }],
        five_hour: { utilization: 99, resets_at: '2026-12-01T05:00:00Z' },
        seven_day: { utilization: 10, resets_at: '2026-12-05T00:00:00Z' },
      },
      'org-1',
      1000,
    );
    const sessions = parsed.buckets.filter((b) => b.kind === 'session');
    expect(sessions.length).toBe(1);
    expect(sessions[0].pct).toBe(44); // limits[] wins
    expect(parsed.buckets.length).toBe(2); // plus the legacy weekly it did not report
  });

  it('aliases legacy `session` key to the canonical five_hour bucket', () => {
    const parsed = parseUsage({ session: { utilization: 15, resets_at: '2026-12-01T05:00:00Z' } }, 'org-1', 1000);
    expect(parsed.buckets[0].bucketId).toBe('five_hour');
    expect(canonicalLimitId({ kind: 'weekly_all' }, 0)).toBe('seven_day');
  });

  it('shows the provider number unchanged while turns are pending', () => {
    let state = ingestReadings(empty(), [reading({ pct: 42 })], 1_000);
    state = recordTurnEvent(state, turn('a', 2_000));
    state = recordTurnEvent(state, turn('b', 3_000));
    const view = computeBucketView(state.accounts['org-1'].buckets['five_hour'], 4_000);
    expect(view.pct).toBe(42);
    expect(view.pendingTurnsCount).toBe(2);
    expect(view.confidence).toBe('exact_fresh');
  });

  it('never applies session-window estimates to weekly or per-model buckets', () => {
    let state = ingestReadings(
      empty(),
      [
        reading({ pct: 30 }),
        reading({ bucketId: 'seven_day', kind: 'weekly_all', pct: 12, resetsAt: 100 * HOUR }),
        reading({ bucketId: 'seven_day_opus', kind: 'weekly_model', pct: 55, resetsAt: 100 * HOUR }),
      ],
      1_000,
    );
    state = recordTurnEvent(state, turn('a', 2_000));
    const buckets = state.accounts['org-1'].buckets;
    expect(buckets['seven_day'].pending.length).toBe(0);
    expect(buckets['seven_day_opus'].pending.length).toBe(0);
    expect(computeBucketView(buckets['seven_day'], 3_000).pct).toBe(12);
    expect(computeBucketView(buckets['seven_day_opus'], 3_000).pct).toBe(55);
  });

  it('defaults local turns without provider anchor to 0% rather than unavailable', () => {
    const state = recordTurnEvent(empty(), turn('a', 5_000));
    const view = computeBucketView(state.accounts['org-1'].buckets['five_hour'], 6_000);
    expect(view.pct).toBe(0);
    expect(view.pendingTurnsCount).toBe(1);
    expect(view.confidence).toBe('as_of_last_reply');
  });

  it('a send after the window expired clears the obsolete percentage and resets to 0%', () => {
    let state = ingestReadings(empty(), [reading({ pct: 90, resetsAt: 5_000 })], 1_000);
    state = recordTurnEvent(state, turn('late', 9_000));
    const bucket = state.accounts['org-1'].buckets['five_hour'];
    expect(bucket.anchor).toBeUndefined();
    const view = computeBucketView(bucket, 9_500);
    expect(view.pct).toBe(0);
    expect(view.pendingTurnsCount).toBe(1);
  });

  it('turns and stream/UI readings with key "default" attach to the account that has provider data', () => {
    let state = ingestReadings(empty('default'), [reading({ pct: 25 })], 1_000);
    expect(state.activeAccountKey).toBe('org-1');

    state = recordTurnEvent(state, turn('x', 2_000, 'default'));
    expect(state.accounts['default']).toBeUndefined();
    expect(state.activeAccountKey).toBe('org-1');
    expect(state.accounts['org-1'].buckets['five_hour'].pending.length).toBe(1);

    state = ingestReadings(state, [reading({ accountKey: 'default', pct: 31, fetchedAt: 3_000, source: 'stream' })], 3_000);
    expect(state.accounts['default']).toBeUndefined();
    expect(state.accounts['org-1'].buckets['five_hour'].anchor?.pct).toBe(31);
    expect(resolveAccountKey(state, 'default')).toBe('org-1');
    expect(resolveAccountKey(state, 'org-2')).toBe('org-2');
  });

  it('recording a turn never switches the displayed account', () => {
    let state = ingestReadings(empty(), [reading({ pct: 25 })], 1_000);
    state = recordTurnEvent(state, turn('y', 2_000, 'org-2'));
    expect(state.activeAccountKey).toBe('org-1');
  });

  it('detects a new window from a later reset time even when the percentage is not lower', () => {
    let state = ingestReadings(empty(), [reading({ pct: 5, resetsAt: 5 * HOUR, fetchedAt: 1_000 })], 1_000);
    state = recordTurnEvent(state, turn('old', 2_000));
    state = ingestReadings(
      state,
      [reading({ pct: 6, resetsAt: 11 * HOUR, fetchedAt: 6 * HOUR })],
      6 * HOUR,
    );
    const b = state.accounts['org-1'].buckets['five_hour'];
    expect(b.anchor?.pct).toBe(6);
    expect(b.anchor?.resetsAt).toBe(11 * HOUR);
    expect(b.pending.length).toBe(0);
    expect(b.calib.n).toBe(0);
  });

  it('calibrates only from close readings, never across long gaps that include other devices', () => {
    const base = (gapMs: number) => {
      let s = ingestReadings(empty(), [reading({ pct: 10, fetchedAt: 1_000 })], 1_000);
      s = recordTurnEvent(s, turn('t', 2_000));
      s = ingestReadings(s, [reading({ pct: 14, fetchedAt: 1_000 + gapMs })], 1_000 + gapMs);
      return s.accounts['org-1'].buckets['five_hour'].calib.n;
    };
    expect(base(5 * 60_000)).toBe(1);
    expect(base(40 * 60_000)).toBe(0);
  });
});

describe('Claude organization selection', () => {
  const orgs = [
    { uuid: 'org-a', name: 'Team', capabilities: ['api'] },
    { uuid: 'org-b', name: 'Personal', capabilities: ['chat'] },
  ];
  it('prefers an explicit id over list order', () => {
    const pick = pickClaudeOrg(orgs, ['org-a']);
    expect(pick.id).toBe('org-a');
    expect(pick.reason).toBe('preferred');
    expect(pick.ambiguous).toBe(false);
  });
  it('ignores "default" and unknown preferences and uses the single chat-capable org, not orgs[0]', () => {
    const pick = pickClaudeOrg(orgs, ['default', 'not-in-list', null]);
    expect(pick.id).toBe('org-b');
    expect(pick.reason).toBe('chat_capable');
    expect(pick.ambiguous).toBe(false);
  });
  it('flags a guess as ambiguous when several organizations are plausible', () => {
    const two = [
      { uuid: 'x', capabilities: ['chat'] },
      { uuid: 'y', capabilities: ['chat'] },
    ];
    const pick = pickClaudeOrg(two, []);
    expect(pick.id).toBe('x');
    expect(pick.ambiguous).toBe(true);
  });
  it('handles a single org, empty and malformed input', () => {
    expect(pickClaudeOrg([{ id: 'only' }], []).reason).toBe('only');
    expect(pickClaudeOrg([], []).id).toBeNull();
    expect(pickClaudeOrg('nope', []).id).toBeNull();
  });
});

describe('Usage page row parsing', () => {
  it('classifies each row from its own text and lets model words win', () => {
    expect(classifyClaudeUsageLabel('Current session 12% used')!.bucketId).toBe('five_hour');
    expect(classifyClaudeUsageLabel('Weekly limits All models 30% used')!.bucketId).toBe('seven_day');
    expect(classifyClaudeUsageLabel('Weekly limits Sonnet only 4% used')!.bucketId).toBe('seven_day_sonnet');
    expect(classifyClaudeUsageLabel('Opus 70% used')!.bucketId).toBe('seven_day_opus');
    expect(classifyClaudeUsageLabel('Extra usage')).toBeNull();
  });
  it('reads used vs remaining wording correctly', () => {
    expect(pctFromUsageText('42% used')).toBe(42);
    expect(pctFromUsageText('58% remaining')).toBe(42);
    expect(pctFromUsageText('58% left')).toBe(42);
    expect(pctFromUsageText('37%')).toBe(37);
    expect(pctFromUsageText('Resets in 2 hr 10 min')).toBeNull();
    expect(pctFromUsageText('120% of plan')).toBeNull();
  });
});

describe('Reply-stream limit frames', () => {
  const NOW = 1_800_000_000_000; // fixed clock
  const secs = (ms: number) => Math.floor(ms / 1000);

  it('reads per-window utilization from message_limit.windows (fractions, epoch seconds) and ignores other windows', () => {
    const frame = {
      type: 'message_limit',
      message_limit: {
        type: 'within_limit',
        windows: {
          '5h': { status: 'within_limit', utilization: 0.37, resets_at: secs(NOW + 2 * HOUR) },
          '7d': { status: 'within_limit', utilization: 0.12, resets_at: secs(NOW + 100 * HOUR) },
          overage: { status: 'x', utilization: 0.5, resets_at: secs(NOW + HOUR) },
        },
      },
    };
    const r = extractStreamUsageFromFrame(frame, 'org-1', NOW);
    const by = Object.fromEntries(r.map((x) => [x.bucketId, x]));
    expect(r.length).toBe(2);
    expect(by['five_hour'].pct).toBe(37);
    expect(by['five_hour'].resetsAt).toBe((secs(NOW + 2 * HOUR)) * 1000);
    expect(by['seven_day'].pct).toBe(12);
    expect(by['five_hour'].source).toBe('stream');
  });

  it('accepts epoch milliseconds and ISO strings for reset times too', () => {
    const ms = extractStreamUsageFromFrame(
      { type: 'message_limit', message_limit: { windows: { '5h': { utilization: 0.5, resets_at: NOW + HOUR } } } },
      'o',
      NOW,
    );
    expect(ms[0].resetsAt).toBe(NOW + HOUR);
    const iso = extractStreamUsageFromFrame(
      { type: 'message_limit', message_limit: { windows: { '7d': { utilization: 0.5, resets_at: new Date(NOW + HOUR).toISOString() } } } },
      'o',
      NOW,
    );
    expect(iso[0].resetsAt).toBe(NOW + HOUR);
  });

  it('never guesses the scale: utilization above 1 is rejected, not read as a percent', () => {
    const r = extractStreamUsageFromFrame(
      { type: 'message_limit', message_limit: { windows: { '5h': { utilization: 42, resets_at: secs(NOW + HOUR) } } } },
      'o',
      NOW,
    );
    expect(r.length).toBe(0);
  });

  it('parseResetFlexible picks the only interpretation that falls inside the valid window', () => {
    expect(parseResetFlexible(secs(NOW + HOUR), NOW)).toBe(secs(NOW + HOUR) * 1000);
    expect(parseResetFlexible(NOW + HOUR, NOW)).toBe(NOW + HOUR);
    expect(parseResetFlexible(secs(NOW - 10 * HOUR), NOW)).toBeNull();
    expect(parseResetFlexible(null, NOW)).toBeNull();
    expect(parseResetFlexible(new Date(NOW + HOUR).toISOString(), NOW)).toBe(NOW + HOUR);
    expect(parseResetFlexible(new Date(NOW + 192 * HOUR).toISOString(), NOW)).toBe(NOW + 192 * HOUR);
    expect(parseResetFlexible(new Date(NOW - 10 * HOUR).toISOString(), NOW)).toBeNull();
    expect(parseResetFlexible(new Date(NOW + 216 * HOUR).toISOString(), NOW)).toBeNull();
  });

  it('keeps valid percentages and applies the same reset bounds to epoch ms and ISO strings', () => {
    const cases: Array<[number, boolean]> = [
      [-10, false],
      [1, true],
      [192, true],
      [216, false],
    ];
    for (const [hours, expectKept] of cases) {
      const ms = NOW + hours * HOUR;
      const expectedReset = expectKept ? ms : null;
      for (const resets_at of [ms, new Date(ms).toISOString()]) {
        const frame = {
          type: 'message_limit',
          message_limit: { windows: { '5h': { utilization: 0.5, resets_at } } },
        };
        const [r] = extractStreamUsageFromFrame(frame, 'demo', NOW);
        expect(r?.pct).toBe(50);
        expect(r?.resetsAt).toBe(expectedReset);
      }
    }
  });

  it('frame diagnostics expose structure and limit numbers but never message text', () => {
    const shape: any = describeFrameShape({
      type: 'message_limit',
      message_limit: {
        type: 'within_limit',
        text: 'my secret prompt text',
        windows: { '5h': { status: 'within_limit', utilization: 0.37, resets_at: 1800003600 } },
      },
    });
    const flat = JSON.stringify(shape);
    expect(flat).not.toContain('secret');
    expect(shape.type).toBe('message_limit');
    expect(shape.message_limit.windows['5h'].utilization).toBe(0.37);
    expect(shape.message_limit.windows['5h'].resets_at).toBe('number(10 digits)');
    expect(shape.message_limit.text).toBe('string');
  });
});

describe('Claude plan detection (field names are UNVERIFIED, so only clear signals count)', () => {
  it('detects Free from the default tier and never from the organization name', () => {
    expect(derivePlan({ name: 'Pro Studio', rate_limit_tier: 'default_claude_ai', capabilities: ['chat'] })).toBe('Free');
    expect(derivePlan({ name: 'Free Spirit Inc', capabilities: ['chat'] })).toBeNull();
  });
  it('detects Pro and Max from capabilities', () => {
    expect(derivePlan({ capabilities: ['chat', 'claude_pro'] })).toBe('Pro');
    expect(derivePlan({ capabilities: ['chat', 'claude_max'] })).toBe('Max');
  });
  it('a paid signal wins over a default tier', () => {
    expect(derivePlan({ rate_limit_tier: 'default_claude_ai', capabilities: ['claude_pro'] })).toBe('Pro');
  });
  it('detects Team and Enterprise from the organization type', () => {
    expect(derivePlan({ raven_type: 'team' })).toBe('Team');
    expect(derivePlan({ raven_type: 'enterprise' })).toBe('Enterprise');
  });
  it('returns null (unknown) instead of guessing when there is no signal', () => {
    expect(derivePlan({ uuid: 'x', name: 'Org' })).toBeNull();
    expect(derivePlan({})).toBeNull();
  });
  it('attaches the plan to each normalized organization', () => {
    const orgs = normalizeOrgs([
      { uuid: 'a', name: 'Personal', rate_limit_tier: 'default_claude_ai', capabilities: ['chat'] },
      { uuid: 'b', name: 'Work', raven_type: 'team', capabilities: ['chat'] },
    ]);
    expect(orgs.find((o) => o.id === 'a')!.plan).toBe('Free');
    expect(orgs.find((o) => o.id === 'b')!.plan).toBe('Team');
  });
});
