import { describe, it, expect } from 'vitest';
import {
  computeBucketView,
  computeTurnCost,
  discoverClaudeBuckets,
  extractStreamUsageFromFrame,
  ingestReadings,
  parseProviderTimestamp,
  parseUsage,
  recordTurnEvent,
  redactSchema,
} from '@/lib/usage-engine';
import type { TurnEvent, UsageEngineStorage } from '@/lib/usage-types';

const emptyState = (): UsageEngineStorage => ({
  schemaVersion: 2,
  accounts: {},
  activeAccountKey: 'org-1',
});

describe('Track 2 Usage Engine', () => {
  it('parses only zoned ISO timestamps or epoch ms', () => {
    expect(parseProviderTimestamp('2026-11-25T15:00:00Z')).toBe(Date.parse('2026-11-25T15:00:00Z'));
    expect(parseProviderTimestamp('2026-11-25T15:00:00+05:30')).toBe(Date.parse('2026-11-25T15:00:00+05:30'));
    // Rejects ambiguous unzoned string
    expect(parseProviderTimestamp('2026-11-25T15:00:00')).toBeNull();
    expect(parseProviderTimestamp(null)).toBeNull();
  });

  it('discovers buckets by shape and never turns null utilization into 0%', () => {
    const raw = {
      five_hour: { utilization: null, resets_at: null },
      seven_day: { utilization: 42.6, resets_at: '2026-12-01T00:00:00Z' },
      seven_day_fable: { utilization: 10, resets_at: '2026-12-01T00:00:00Z' },
    };

    const readings = discoverClaudeBuckets(raw, 'org-1', 1000);
    expect(readings.length).toBe(3);

    const session = readings.find((r) => r.bucketId === 'five_hour')!;
    expect(session.kind).toBe('session');
    expect(session.pct).toBeNull();

    const weekly = readings.find((r) => r.bucketId === 'seven_day')!;
    expect(weekly.kind).toBe('weekly_all');
    expect(weekly.pct).toBe(43);
  });

  it('keeps null readings as not_started with 0% in view', () => {
    const readings = discoverClaudeBuckets({ five_hour: { utilization: null, resets_at: null } }, 'org-1', 1000);
    const state = ingestReadings(emptyState(), readings, 1000);
    const view = computeBucketView(state.accounts['org-1'].buckets['five_hour'], 2000);
    expect(view.phase).toBe('not_started');
    expect(view.pct).toBe(0);
  });

  it('marks expired window as expired_idle and resets cleanly to 0%', () => {
    const t0 = 1_000_000;
    const resetsAt = t0 + 3_600_000;
    const state = ingestReadings(
      emptyState(),
      [
        {
          accountKey: 'org-1',
          bucketId: 'five_hour',
          kind: 'session',
          pct: 100,
          rawPct: 100,
          resetsAt,
          source: 'provider_api',
          fetchedAt: t0,
        },
      ],
      t0,
    );

    const viewAfterExpiry = computeBucketView(state.accounts['org-1'].buckets['five_hour'], resetsAt + 1000);
    expect(viewAfterExpiry.phase).toBe('expired_idle');
    expect(viewAfterExpiry.pct).toBe(0);
    expect(viewAfterExpiry.confidence).toBe('exact_fresh');
  });

  it('deduplicates turns by stable id', () => {
    let state = emptyState();
    const turn: TurnEvent = {
      id: 'claude:/chat/abc:1',
      accountKey: 'org-1',
      t: 10_000,
      ctxTok: 500,
      outTok: 300,
      tools: [],
      attachments: 0,
      aborted: false,
      settled: true,
    };

    state = recordTurnEvent(state, turn);
    state = recordTurnEvent(state, turn); // duplicate

    expect(state.accounts['org-1'].buckets['five_hour'].pending.length).toBe(1);
  });

  it('retains turns within 30s lag margin and reconciles older turns', () => {
    let state = emptyState();
    const tAnchor = 100_000;
    state = ingestReadings(
      state,
      [
        {
          accountKey: 'org-1',
          bucketId: 'five_hour',
          kind: 'session',
          pct: 10,
          rawPct: 10,
          resetsAt: tAnchor + 5 * 3_600_000,
          source: 'provider_api',
          fetchedAt: tAnchor,
        },
      ],
      tAnchor,
    );

    // Older turn (should be reconciled)
    state = recordTurnEvent(state, {
      id: 'c:1',
      accountKey: 'org-1',
      t: tAnchor + 10_000,
      ctxTok: 1000,
      outTok: 500,
      tools: [],
      attachments: 0,
      aborted: false,
      settled: true,
    });

    // Turn inside 30s lag margin before next reading at tAnchor + 100_000
    state = recordTurnEvent(state, {
      id: 'c:2',
      accountKey: 'org-1',
      t: tAnchor + 85_000,
      ctxTok: 1000,
      outTok: 500,
      tools: [],
      attachments: 0,
      aborted: false,
      settled: true,
    });

    const tRead2 = tAnchor + 100_000;
    state = ingestReadings(
      state,
      [
        {
          accountKey: 'org-1',
          bucketId: 'five_hour',
          kind: 'session',
          pct: 20,
          rawPct: 20,
          resetsAt: tAnchor + 5 * 3_600_000,
          source: 'provider_api',
          fetchedAt: tRead2,
        },
      ],
      tRead2,
    );

    const bucket = state.accounts['org-1'].buckets['five_hour'];
    expect(bucket.pending.map((p) => p.id)).toEqual(['c:2']);
    expect(state.accounts['org-1'].reconciledTurns.map((p) => p.id)).toContain('c:1');
    // Calibration should have updated n = 1
    expect(bucket.calib.n).toBe(1);
  });

  it('stages unexplained mid-window drop and accepts only after confirmation re-read', () => {
    const t0 = 1_000_000;
    const resetsAt = t0 + 5 * 3_600_000;
    let state = ingestReadings(
      emptyState(),
      [
        {
          accountKey: 'org-1',
          bucketId: 'five_hour',
          kind: 'session',
          pct: 60,
          rawPct: 60,
          resetsAt,
          source: 'provider_api',
          fetchedAt: t0,
        },
      ],
      t0,
    );

    // First anomalous lower reading before resetsAt
    state = ingestReadings(
      state,
      [
        {
          accountKey: 'org-1',
          bucketId: 'five_hour',
          kind: 'session',
          pct: 30,
          rawPct: 30,
          resetsAt,
          source: 'provider_api',
          fetchedAt: t0 + 30_000,
        },
      ],
      t0 + 30_000,
    );
    // Anchor should NOT be overwritten yet
    expect(state.accounts['org-1'].buckets['five_hour'].anchor?.pct).toBe(60);
    expect(state.accounts['org-1'].buckets['five_hour'].pendingDropCheck?.pct).toBe(30);

    // Confirmation re-read
    state = ingestReadings(
      state,
      [
        {
          accountKey: 'org-1',
          bucketId: 'five_hour',
          kind: 'session',
          pct: 30,
          rawPct: 30,
          resetsAt,
          source: 'provider_api',
          fetchedAt: t0 + 60_000,
        },
      ],
      t0 + 60_000,
    );
    expect(state.accounts['org-1'].buckets['five_hour'].anchor?.pct).toBe(30);
    expect(state.accounts['org-1'].buckets['five_hour'].lastAnomaly).toBeDefined();
  });

  it('isolates different organizations cleanly', () => {
    let state = ingestReadings(
      emptyState(),
      [
        {
          accountKey: 'org-personal',
          bucketId: 'five_hour',
          kind: 'session',
          pct: 75,
          rawPct: 75,
          resetsAt: 9_999_999,
          source: 'provider_api',
          fetchedAt: 1000,
        },
      ],
      1000,
    );

    state = ingestReadings(
      state,
      [
        {
          accountKey: 'org-team',
          bucketId: 'five_hour',
          kind: 'session',
          pct: 12,
          rawPct: 12,
          resetsAt: 9_999_999,
          source: 'provider_api',
          fetchedAt: 2000,
        },
      ],
      2000,
    );

    expect(state.accounts['org-personal'].buckets['five_hour'].anchor?.pct).toBe(75);
    expect(state.accounts['org-team'].buckets['five_hour'].anchor?.pct).toBe(12);
  });

  it('counts aborted turns and widens uncertainty with time & pending turns', () => {
    const abortedCost = computeTurnCost({
      id: 't1',
      accountKey: 'org-1',
      t: 1000,
      ctxTok: 5000,
      outTok: 1200,
      tools: ['web_search'],
      attachments: 1,
      aborted: true,
      settled: true,
    });
    expect(abortedCost).toBeGreaterThan(1);

    let state = ingestReadings(
      emptyState(),
      [
        {
          accountKey: 'org-1',
          bucketId: 'five_hour',
          kind: 'session',
          pct: 20,
          rawPct: 20,
          resetsAt: 100_000_000,
          source: 'provider_api',
          fetchedAt: 1000,
        },
      ],
      1000,
    );

    state = recordTurnEvent(state, {
      id: 't1',
      accountKey: 'org-1',
      t: 5000,
      ctxTok: 4000,
      outTok: 1000,
      tools: [],
      attachments: 0,
      aborted: true,
      settled: true,
    });

    // The displayed percentage is ALWAYS the provider's number; pending turns never change it.
    const viewEarly = computeBucketView(state.accounts['org-1'].buckets['five_hour'], 10_000);
    expect(viewEarly.pct).toBe(20);
    expect(viewEarly.confidence).toBe('exact_fresh');
    expect(viewEarly.pendingTurnsCount).toBe(1);
    // Uncalibrated cost model: no estimate is shown at all
    expect(viewEarly.sinceUpdate).toBeUndefined();

    // Once calibrated against real provider readings, the estimate is shown SEPARATELY and widens with time
    const calibrated = {
      ...state.accounts['org-1'].buckets['five_hour'],
      calib: { perUnit: 0.5, variance: 4, n: 3 },
    };
    const sinceEarly = computeBucketView(calibrated, 10_000).sinceUpdate!;
    const sinceLate = computeBucketView(calibrated, 3_600_000).sinceUpdate!;
    expect(computeBucketView(calibrated, 10_000).pct).toBe(20);
    expect(sinceLate.hi - sinceLate.lo).toBeGreaterThan(sinceEarly.hi - sinceEarly.lo);
  });

  it('parses newer limits[] array shape, unknownKeys, and redacts schema values', () => {
    const raw = {
      limits: [
        { kind: 'five_hour', percent: 34.4, resets_at: '2026-11-26T18:00:00Z' },
        { kind: 'seven_day', percent: null, resets_at: null },
      ],
      account_email: 'user@example.com',
      extra_flag: true,
    };

    const parsed = parseUsage(raw, 'org-1', 5000);
    expect(parsed.shape).toBe('limits_array');
    expect(parsed.buckets.length).toBe(2);
    expect(parsed.buckets[0].pct).toBe(34);
    expect(parsed.buckets[1].pct).toBeNull();
    expect(parsed.unknownKeys).toEqual(['account_email', 'extra_flag']);

    const redacted = redactSchema(raw) as any;
    expect(redacted.account_email).toBe('string');
    expect(redacted.extra_flag).toBe('boolean');
    expect(redacted.limits[0].percent).toBe('number');
    expect(JSON.stringify(redacted)).not.toContain('user@example.com');
  });

  it('returns empty shape (no_window_reported) for Free account all-null payload with empty limits[]', () => {
    const freePayload = {
      five_hour: null,
      seven_day: null,
      seven_day_opus: null,
      seven_day_sonnet: null,
      limits: [],
      member_dashboard_available: false,
    };
    const parsed = parseUsage(freePayload, 'org-free', 9000);
    expect(parsed.shape).toBe('empty');
    expect(parsed.buckets.length).toBe(0);
    expect(parsed.unknownKeys.length).toBe(0);
  });

  it('allow-lists stream frames, normalizes fractions, enforces 8d bound, and accepts decrease only on reset-time change', () => {
    const now = 1_000_000;
    const resetIso = new Date(now + 3_600_000).toISOString();

    // 1. Assistant text delta & generic `usage` token frames MUST be ignored (strict allow-list)
    const textDeltaFrame = {
      type: 'content_block_delta',
      delta: { type: 'text_delta', text: '{"utilization":99,"resets_at":"2026-12-01T00:00:00Z"}' },
    };
    expect(extractStreamUsageFromFrame(textDeltaFrame, 'org-free', now).length).toBe(0);

    const tokenUsageFrame = {
      type: 'usage',
      message_limit: { utilization: 0.9, resetsAt: resetIso },
    };
    expect(extractStreamUsageFromFrame(tokenUsageFrame, 'org-free', now).length).toBe(0);

    // 2. Scale by field (never magnitude): `utilization` -> *100, `percent` -> 0..100 as-is
    const fracFrame = {
      type: 'message_limit',
      message_limit: { utilization: 0.42, resetsAt: resetIso },
    };
    const fracReadings = extractStreamUsageFromFrame(fracFrame, 'org-free', now);
    expect(fracReadings.length).toBe(1);
    expect(fracReadings[0].pct).toBe(42);

    const lowPercentFrame = {
      type: 'message_limit',
      message_limit: { percent: 0.4, resetsAt: resetIso },
    };
    expect(extractStreamUsageFromFrame(lowPercentFrame, 'org-free', now)[0].pct).toBe(0);

    const fullUtilFrame = {
      type: 'message_limit',
      message_limit: { utilization: 1, resetsAt: resetIso },
    };
    expect(extractStreamUsageFromFrame(fullUtilFrame, 'org-free', now)[0].pct).toBe(100);

    // 3. Reset timestamp > 8 days in the future MUST be cleared (null) while keeping valid usage
    const farFutureFrame = {
      type: 'message_limit',
      message_limit: {
        remaining: 1,
        cap: 10,
        resetsAt: new Date(now + 10 * 24 * 3_600_000).toISOString(),
      },
    };
    const farFutureReadings = extractStreamUsageFromFrame(farFutureFrame, 'org-free', now);
    expect(farFutureReadings.length).toBe(1);
    expect(farFutureReadings[0].pct).toBe(90);
    expect(farFutureReadings[0].resetsAt).toBeNull();

    // 4. Valid stream frame -> as_of_last_reply confidence
    const frame = {
      type: 'message_limit',
      message_limit: {
        type: 'approaching_limit',
        remaining: 2,
        cap: 10,
        resetsAt: resetIso,
      },
    };

    const readings = extractStreamUsageFromFrame(frame, 'org-free', now);
    expect(readings[0].pct).toBe(80);
    expect(readings[0].source).toBe('stream');

    let state = recordTurnEvent(emptyState(), {
      id: 'c:stream-turn',
      accountKey: 'org-free',
      t: now - 5_000,
      ctxTok: 500,
      outTok: 0,
      tools: [],
      attachments: 0,
      aborted: false,
      settled: true,
    });
    state = ingestReadings(state, readings, now);
    const view10MinLater = computeBucketView(state.accounts['org-free'].buckets['five_hour'], now + 10 * 60_000);
    expect(view10MinLater.confidence).toBe('as_of_last_reply');
    expect(view10MinLater.pendingTurnsCount).toBe(0);

    // 5. Same-window decrease from stream is rejected
    state = ingestReadings(
      state,
      [{ ...readings[0], pct: 20, rawPct: 20, fetchedAt: now + 10_000 }],
      now + 10_000,
    );
    expect(state.accounts['org-free'].buckets['five_hour'].anchor?.pct).toBe(80);

    // 6. Decrease WITH a new reset time (new window) IS accepted immediately
    const newReset = now + 5 * 3_600_000;
    state = ingestReadings(
      state,
      [{ ...readings[0], pct: 10, rawPct: 10, resetsAt: newReset, fetchedAt: now + 20_000 }],
      now + 20_000,
    );
    expect(state.accounts['org-free'].buckets['five_hour'].anchor?.pct).toBe(10);
  });
});
