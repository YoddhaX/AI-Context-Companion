import type {
  AccountUsageState,
  BucketCalibration,
  BucketKind,
  BucketReading,
  BucketState,
  ComputedBucketView,
  Confidence,
  Phase,
  TurnEvent,
  UsageEngineStorage,
} from './usage-types';

const FIVE_HOURS_MS = 5 * 3_600_000;
const SEVEN_DAYS_MS = 7 * 24 * 3_600_000;
const MAX_RESET_BOUND_MS = 8 * 24 * 3_600_000; // Realistic upper bound for any reset timestamp
const FRESH_TTL_MS = 5 * 60_000;
const LAG_MARGIN_MS = 30_000; // 30s server aggregation lag margin
const CALIB_MAX_GAP_MS = 30 * 60_000; // wider gaps mix in usage from other devices/surfaces
const MAX_HISTORY = 500;
const CALIB_ALPHA = 0.3;
/** Calibrated estimates are only shown after this many paired provider readings. */
export const MIN_CALIB_SAMPLES = 3;
/** A forward shift of the reset time larger than this means a NEW window started. */
const WINDOW_SHIFT_MS = 60_000;

// Rough arbitrary priors for initial cost estimation before calibration kicks in.
// Calibration overrides perUnit dynamically from paired provider snapshots.
const PRIOR_PER_UNIT = 0.25;
const PRIOR_VARIANCE = 4.0;

export function createDefaultCalib(): BucketCalibration {
  return { perUnit: PRIOR_PER_UNIT, variance: PRIOR_VARIANCE, n: 0 };
}

export function clampPct(val: number): number {
  return Math.min(100, Math.max(0, val));
}

/**
 * Compute arbitrary cost units for a single conversation turn.
 * Factors: context size, output size, model family, effort, tools, attachments.
 * Aborted turns still count toward capacity.
 */
export function computeTurnCost(turn: TurnEvent): number {
  const wCtx = 0.0001;
  const wOut = 0.0004;
  const wThink = turn.effort && turn.effort !== 'low' ? 0.0003 : 0;

  let modelFactor = 1.0;
  const m = (turn.model || '').toLowerCase();
  if (m.includes('haiku')) modelFactor = 0.4;
  else if (m.includes('opus')) modelFactor = 2.0;

  const tokenScore = turn.ctxTok * wCtx + turn.outTok * wOut + (turn.outTok * 0.5) * wThink;
  const toolOverhead = turn.tools.length * 0.5;
  const attachOverhead = turn.attachments * 1.2;

  return Math.max(0.2, modelFactor * tokenScore + toolOverhead + attachOverhead + 0.5);
}

/**
 * Parse ISO timestamp ONLY if it carries explicit Z or timezone offset, or epoch ms.
 * Rejects ambiguous unzoned local strings.
 */
export function parseProviderTimestamp(val: string | number | null | undefined): number | null {
  if (val == null) return null;
  if (typeof val === 'number') {
    return Number.isFinite(val) && val > 0 ? val : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    // Require Z or +/-HH:MM offset
    if (!/(Z|[+-]\d{2}:?\d{2})$/i.test(trimmed)) return null;
    const ms = Date.parse(trimmed);
    return Number.isFinite(ms) ? ms : null;
  }
  return null;
}

export type UsageShape = 'limits_array' | 'legacy_flat' | 'mixed' | 'empty' | 'invalid';

export interface ParsedUsageResult {
  shape: UsageShape;
  buckets: BucketReading[];
  unknownKeys: string[];
}

/**
 * Redact a JSON payload down to ONLY key names, types, and null flags.
 * Zero values, identifiers, emails, or tokens are ever retained.
 */
export function redactSchema(val: unknown, depth = 0): unknown {
  if (val === null) return 'null';
  if (val === undefined) return 'undefined';
  if (Array.isArray(val)) {
    if (val.length === 0) return 'array(0)';
    return depth >= 3 ? `array(${val.length})` : [redactSchema(val[0], depth + 1)];
  }
  if (typeof val === 'object') {
    if (depth >= 3) return 'object';
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      out[k] = redactSchema(v, depth + 1);
    }
    return out;
  }
  return typeof val;
}

function mapKeyToKindAndLabel(key: string): { kind: BucketKind; label: string } {
  const labelMap: Record<string, { kind: BucketKind; label: string }> = {
    five_hour: { kind: 'session', label: '5-Hour Session' },
    session: { kind: 'session', label: '5-Hour Session' },
    seven_day: { kind: 'weekly_all', label: 'Weekly Limit (All Models)' },
    seven_day_sonnet: { kind: 'weekly_model', label: 'Sonnet Weekly' },
    seven_day_opus: { kind: 'weekly_model', label: 'Opus Weekly' },
    fable: { kind: 'other', label: 'Weekly Fable Limit' },
    seven_day_fable: { kind: 'other', label: 'Weekly Fable Limit' },
  };
  if (labelMap[key]) return labelMap[key];

  const lower = key.toLowerCase();
  if (lower.includes('five_hour') || lower.includes('session')) {
    return { kind: 'session', label: '5-Hour Session' };
  }
  if (lower.includes('seven_day_') || lower.includes('weekly_')) {
    const suffix = key.replace(/^seven_day_|^weekly_/i, '').replace(/_/g, ' ');
    return {
      kind: 'weekly_model',
      label: `${suffix.charAt(0).toUpperCase() + suffix.slice(1)} Weekly`,
    };
  }
  if (lower.includes('seven_day') || lower.includes('weekly')) {
    return { kind: 'weekly_all', label: 'Weekly Limit' };
  }
  return { kind: 'other', label: key.replace(/_/g, ' ') };
}

function slug(v: string): string {
  return v.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
}

/** Legacy flat keys that mean the same bucket as another canonical id. */
const LEGACY_ALIAS: Record<string, string> = { session: 'five_hour', weekly_all: 'seven_day' };

/**
 * Map one `limits[]` item to a CANONICAL bucket id, so the same real limit always lands in the same bucket
 * no matter which source reported it (limits[], legacy flat keys, reply stream, usage page).
 * Canonical ids: `five_hour`, `seven_day`, `seven_day_<model>`; unknown items get a unique `limit_*` id
 * so two different limits can never overwrite each other.
 */
export function canonicalLimitId(it: Record<string, any>, index: number): string {
  const strs = [it.id, it.kind, it.scope, it.model, it.name, it.label].filter(
    (x): x is string => typeof x === 'string' && x.length > 0,
  );
  const text = strs.join(' ').toLowerCase();
  const kind = typeof it.kind === 'string' ? it.kind.toLowerCase() : '';
  const isWeekly = /week|seven[_ -]?day/.test(text);
  const isSession = kind === 'session' || /five[_ -]?hour|5[_ -]?hour|session/.test(text);

  if (isSession && !isWeekly) return 'five_hour';
  if (isWeekly) {
    const scopeRaw =
      (typeof it.scope === 'string' && it.scope) ||
      (typeof it.model === 'string' && it.model) ||
      (typeof it.name === 'string' && it.name) ||
      '';
    let scoped = slug(scopeRaw);
    if (!scoped && typeof it.id === 'string') {
      scoped = slug(it.id.replace(/^(seven[_ -]?day|weekly)[_ -]?/i, '').replace(/^(all|scoped)$/i, ''));
    }
    if (!scoped && /scoped/.test(kind) && typeof it.label === 'string') scoped = slug(it.label);
    if (/scoped/.test(kind) && !scoped) scoped = `scoped_${index}`;
    return scoped ? `seven_day_${scoped}` : 'seven_day';
  }
  const fallback = slug(String(it.id ?? it.kind ?? it.scope ?? index));
  return `limit_${fallback || index}`;
}

/**
 * Tolerant parser accepting both newer `limits[]` array shapes and legacy flat object keys.
 * Preserves unknown top-level key names (not values) for diagnostics.
 */
export function parseUsage(
  rawData: unknown,
  accountKey: string,
  fetchedAt: number = Date.now(),
): ParsedUsageResult {
  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
    return { shape: 'invalid', buckets: [], unknownKeys: [] };
  }

  const data = rawData as Record<string, any>;
  const buckets: BucketReading[] = [];
  const unknownKeys: string[] = [];
  let hasLimitsArray = false;
  let hasLegacyFlat = false;

  const KNOWN_NULLABLE_KEYS = new Set([
    'five_hour', 'session', 'seven_day', 'seven_day_oauth_apps', 'seven_day_opus',
    'seven_day_sonnet', 'seven_day_cowork', 'seven_day_omelette', 'fable', 'seven_day_fable',
    'extra_usage', 'spend', 'member_dashboard_available', 'usage_credits_settings_path',
    'seven_day_breakdown', 'weekly_scoped_shares', 'message_limit', 'usage_scopes', 'pace', 'indicator',
  ]);

  if (Array.isArray(data.limits) && data.limits.length > 0) {
    hasLimitsArray = true;
    for (let i = 0; i < data.limits.length; i++) {
      const it = data.limits[i];
      if (!it || typeof it !== 'object') continue;
      const rawUtil =
        typeof it.percent === 'number'
          ? it.percent
          : typeof it.utilization === 'number'
          ? it.utilization
          : null;
      let bucketId = canonicalLimitId(it, i);
      // Two different limits must never share a bucket (the later one would overwrite the earlier one)
      if (buckets.some((b) => b.bucketId === bucketId)) {
        const labelSlug = typeof it.label === 'string' ? slug(it.label) : '';
        bucketId = `${bucketId}_${labelSlug || i}`;
        if (buckets.some((b) => b.bucketId === bucketId)) continue;
      }
      const mapped = mapKeyToKindAndLabel(bucketId);
      const label = typeof it.label === 'string' ? it.label : typeof it.scope === 'string' ? it.scope : mapped.label;

      buckets.push({
        accountKey,
        bucketId,
        kind: mapped.kind,
        label,
        pct: rawUtil !== null ? clampPct(Math.round(rawUtil)) : null,
        rawPct: rawUtil,
        resetsAt: parseProviderTimestamp(it.resets_at ?? it.resetsAt),
        source: 'provider_api',
        fetchedAt,
      });
    }
  }

  for (const [key, val] of Object.entries(data)) {
    if (key === 'limits') continue;
    if (val && typeof val === 'object' && !Array.isArray(val) && ('utilization' in val || 'resets_at' in val || 'percent' in val)) {
      hasLegacyFlat = true;
      const rawUtil =
        typeof val.utilization === 'number'
          ? val.utilization
          : typeof val.percent === 'number'
          ? val.percent
          : null;
      const canonicalKey = LEGACY_ALIAS[key] ?? key;
      const mapped = mapKeyToKindAndLabel(canonicalKey);
      // limits[] wins; a legacy key only fills a bucket that limits[] did not report
      if (!buckets.some((b) => b.bucketId === canonicalKey)) {
        buckets.push({
          accountKey,
          bucketId: canonicalKey,
          kind: mapped.kind,
          label: mapped.label,
          pct: rawUtil !== null ? clampPct(Math.round(rawUtil)) : null,
          rawPct: rawUtil,
          resetsAt: parseProviderTimestamp(val.resets_at),
          source: 'provider_api',
          fetchedAt,
        });
      }
    } else if (!KNOWN_NULLABLE_KEYS.has(key)) {
      unknownKeys.push(key);
    }
  }

  const shape: UsageShape =
    hasLimitsArray && hasLegacyFlat
      ? 'mixed'
      : hasLimitsArray
      ? 'limits_array'
      : hasLegacyFlat
      ? 'legacy_flat'
      : 'empty';

  return { shape, buckets, unknownKeys };
}

/**
 * Dynamically discover Claude quota buckets by response shape.
 * Never hardcodes plan names or bucket limits.
 */
export function discoverClaudeBuckets(
  rawData: unknown,
  accountKey: string,
  fetchedAt: number = Date.now(),
): BucketReading[] {
  return parseUsage(rawData, accountKey, fetchedAt).buckets;
}

/**
 * Reset instants in reply-stream frames may be epoch SECONDS or epoch MILLISECONDS (or an ISO string).
 * The two differ by 1000x, so exactly one of them can land inside the valid window [now - 60s, now + 8d].
 * We pick the interpretation that is valid; if neither or both are, the value is unusable (null).
 */
export function parseResetFlexible(v: unknown, now: number = Date.now()): number | null {
  const inRange = (ms: number) => ms > now - 60_000 && ms <= now + MAX_RESET_BOUND_MS;
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) {
    const msOk = inRange(v);
    const secOk = inRange(v * 1000);
    if (msOk && !secOk) return v;
    if (secOk && !msOk) return v * 1000;
    return null;
  }
  if (typeof v === 'string') {
    const ms = parseProviderTimestamp(v);
    return ms !== null && inRange(ms) ? ms : null;
  }
  return null;
}

function windowTarget(key: string): { bucketId: string; kind: BucketKind; label: string } | null {
  const k = key.toLowerCase();
  if (/^5h$|five|session/.test(k)) return { bucketId: 'five_hour', kind: 'session', label: '5-Hour Session' };
  if (/^7d$|seven|week/.test(k)) return { bucketId: 'seven_day', kind: 'weekly_all', label: 'Weekly Limit (All Models)' };
  return null; // e.g. overage windows are not tracked here
}

/**
 * Safe description of a stream frame for diagnostics: key names and value TYPES only.
 * Numbers are shown only for limit-like keys (utilization, percent, ...) so the scale can be checked;
 * strings are shown only for short enum-like keys (type, status, ...). Message text can never appear.
 */
export function describeFrameShape(val: unknown, depth = 0, key = ''): unknown {
  if (val === null) return 'null';
  if (val === undefined) return 'undefined';
  if (Array.isArray(val)) {
    if (val.length === 0) return 'array(0)';
    return depth >= 3 ? `array(${val.length})` : [describeFrameShape(val[0], depth + 1, key)];
  }
  if (typeof val === 'object') {
    if (depth >= 4) return 'object';
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>).slice(0, 30)) {
      out[k] = describeFrameShape(v, depth + 1, k);
    }
    return out;
  }
  if (typeof val === 'number') {
    if (/reset/i.test(key)) return `number(${String(Math.trunc(Math.abs(val))).length} digits)`;
    return /util|percent|fraction|ratio|remaining|limit|cap|count/i.test(key) ? val : 'number';
  }
  if (typeof val === 'string') {
    if (/reset/i.test(key)) return /^\d{4}-\d{2}-\d{2}T/.test(val) ? 'string(iso)' : 'string';
    return /^(type|status|window|kind|claim|representative\w*)$/i.test(key) && val.length <= 32 && /^[a-z0-9_.-]+$/i.test(val)
      ? val
      : 'string';
  }
  return typeof val;
}

const ALLOWED_STREAM_EVENT_TYPES = new Set([
  'message_limit',
]);

/**
 * Extract ONLY whitelisted numeric utilization & reset fields from allow-listed Claude SSE frames.
 * Scale is determined strictly by source/field (never guessed by magnitude):
 * - SSE `message_limit.utilization` is 0..1 fraction -> * 100
 * - `percent` and API `parseUsage` fields are 0..100 -> clamped as-is
 * Validates pct in [0, 100] and resetsAt within [now - 60s, now + 8d].
 */
export function extractStreamUsageFromFrame(
  frame: unknown,
  accountKey: string,
  now: number = Date.now(),
): BucketReading[] {
  if (!frame || typeof frame !== 'object' || Array.isArray(frame)) return [];
  const obj = frame as Record<string, any>;

  // Pure allow-list: if `type` is present, it must be an explicitly allowed limit event type
  if (typeof obj.type === 'string' && !ALLOWED_STREAM_EVENT_TYPES.has(obj.type)) {
    return [];
  }

  const hasAllowedTopKey =
    obj.type === 'message_limit' ||
    'message_limit' in obj ||
    'five_hour' in obj ||
    'seven_day' in obj ||
    Array.isArray(obj.limits);
  if (!hasAllowedTopKey) return [];

  const isValidReset = (ts: number | null) =>
    ts === null || (ts > now - 60_000 && ts <= now + MAX_RESET_BOUND_MS);

  const readings: BucketReading[] = [];

  // 1. Direct usage/limits shape inside dedicated limit frames (0..100 scale via parseUsage)
  if ('five_hour' in obj || 'seven_day' in obj || Array.isArray(obj.limits)) {
    const parsed = parseUsage(obj, accountKey, now);
    for (const b of parsed.buckets) {
      if (b.pct !== null && Number.isFinite(b.pct) && isValidReset(b.resetsAt)) {
        readings.push({ ...b, source: 'stream' });
      }
    }
  }

  // 2. Claude SSE `message_limit` event shape
  const ml = obj.type === 'message_limit' ? (obj.message_limit ?? obj) : obj.message_limit;

  // 2a. Per-window utilization inside `message_limit.windows` (keys like `5h` / `7d`, utilization as a 0..1 fraction).
  // The exact frame shape is UNVERIFIED; this only produces a reading when the numbers are plausible,
  // otherwise nothing is shown (and the reader's diagnostics record the real shape).
  if (ml && typeof ml === 'object' && ml.windows && typeof ml.windows === 'object' && !Array.isArray(ml.windows)) {
    for (const [wKey, w] of Object.entries(ml.windows as Record<string, any>)) {
      const target = windowTarget(wKey);
      if (!target || !w || typeof w !== 'object') continue;
      const u = w.utilization;
      if (typeof u !== 'number' || !Number.isFinite(u) || u < 0 || u > 1) continue; // fraction scale only; never guess
      if (readings.some((r) => r.bucketId === target.bucketId)) continue;
      readings.push({
        accountKey,
        bucketId: target.bucketId,
        kind: target.kind,
        label: target.label,
        pct: clampPct(Math.round(u * 100)),
        rawPct: u,
        resetsAt: parseResetFlexible(w.resets_at ?? w.resetsAt ?? w.reset_at, now),
        source: 'stream',
        fetchedAt: now,
      });
    }
  }

  if (ml && typeof ml === 'object' && !Array.isArray(ml)) {
    let rawUtil: number | null = null;
    let pct: number | null = null;
    if (typeof ml.utilization === 'number' && Number.isFinite(ml.utilization)) {
      rawUtil = ml.utilization;
      pct = clampPct(Math.round(ml.utilization * 100));
    } else if (typeof ml.percent === 'number' && Number.isFinite(ml.percent)) {
      rawUtil = ml.percent;
      pct = clampPct(Math.round(ml.percent));
    }
    const resetsAt = parseResetFlexible(ml.resetsAt ?? ml.resets_at ?? ml.reset_at, now);

    if (pct === null) {
      if (ml.type === 'reached_limit' || ml.remaining === 0) {
        pct = 100;
      } else if (typeof ml.remaining === 'number' && typeof ml.cap === 'number' && ml.cap > 0) {
        pct = clampPct(Math.round(((ml.cap - ml.remaining) / ml.cap) * 100));
      } else if (typeof ml.remaining === 'number' && typeof ml.limit === 'number' && ml.limit > 0) {
        pct = clampPct(Math.round(((ml.limit - ml.remaining) / ml.limit) * 100));
      }
    }

    if (pct !== null && isValidReset(resetsAt)) {
      const bucketId = typeof ml.window === 'string' && ml.window.includes('week') ? 'seven_day' : 'five_hour';
      const kind: BucketKind = bucketId === 'seven_day' ? 'weekly_all' : 'session';
      const label = kind === 'weekly_all' ? 'Weekly Limit' : '5-Hour Session';
      if (!readings.some((r) => r.bucketId === bucketId)) {
        readings.push({
          accountKey,
          bucketId,
          kind,
          label,
          pct,
          rawPct: rawUtil ?? pct,
          resetsAt,
          source: 'stream',
          fetchedAt: now,
        });
      }
    }
  }

  return readings;
}

/**
 * Readings and turns can arrive with the key 'default' (organization not readable from the page).
 * Attach them to the account that already has provider data instead of creating a second, empty account
 * that then flips `activeAccountKey` and hides the real numbers.
 */
export function resolveAccountKey(state: UsageEngineStorage, key: string | null | undefined): string {
  if (key && key !== 'default') return key;
  const active = state.activeAccountKey;
  if (active && active !== 'default' && state.accounts[active]) return active;
  return key || 'default';
}

export function getOrCreateAccount(
  state: UsageEngineStorage,
  accountKey: string,
): AccountUsageState {
  const existing = state.accounts[accountKey];
  if (existing) return existing;
  return {
    accountKey,
    buckets: {},
    readingsHistory: [],
    reconciledTurns: [],
    lastSyncAt: 0,
  };
}

function makeWindowId(bucketId: string, resetsAt: number | null, ts: number): string {
  return `${bucketId}:${resetsAt ?? Math.floor(ts / FIVE_HOURS_MS)}`;
}

/**
 * Ingest new authoritative or observed BucketReadings into the engine state.
 * Performs window-change detection, drop classification, reconciliation with a lag margin, and gated calibration.
 */
export function ingestReadings(
  state: UsageEngineStorage,
  readings: BucketReading[],
  now: number = Date.now(),
): UsageEngineStorage {
  if (!readings.length) return state;

  const accountKey = resolveAccountKey(state, readings[0].accountKey);
  const stamped = readings
    .filter((r) => resolveAccountKey(state, r.accountKey) === accountKey)
    .map((r) => ({ ...r, accountKey }));
  if (!stamped.length) return state;

  const prevAcc = getOrCreateAccount(state, accountKey);
  const nextBuckets: Record<string, BucketState> = { ...prevAcc.buckets };
  let nextReconciled = [...prevAcc.reconciledTurns];
  const nextHistory = [...prevAcc.readingsHistory, ...stamped].slice(-MAX_HISTORY);

  for (const reading of stamped) {
    const prev = nextBuckets[reading.bucketId];
    const baseLabel = reading.label || prev?.label || reading.bucketId;

    // Case 1: Null utilization -> distinct phase (not_started or not_applicable), never 0%
    if (reading.pct === null) {
      nextBuckets[reading.bucketId] = {
        bucketId: reading.bucketId,
        kind: reading.kind,
        label: baseLabel,
        phase: prev?.phase === 'not_applicable' ? 'not_applicable' : 'not_started',
        windowId: makeWindowId(reading.bucketId, reading.resetsAt, reading.fetchedAt),
        anchor: undefined,
        pending: prev?.pending.filter((t) => t.t > reading.fetchedAt - LAG_MARGIN_MS) ?? [],
        calib: prev?.calib ?? createDefaultCalib(),
      };
      continue;
    }

    // Ignore stale/out-of-order snapshot if older than current anchor
    if (prev?.anchor && reading.fetchedAt < prev.anchor.at) {
      continue;
    }

    const newPhase: Phase = reading.pct >= 100 ? 'limited' : 'running';
    const newWindowId = makeWindowId(reading.bucketId, reading.resetsAt, reading.fetchedAt);

    const freshAnchor = {
      pct: reading.pct,
      rawPct: reading.rawPct,
      at: reading.fetchedAt,
      resetsAt: reading.resetsAt,
      source: reading.source,
    };

    // A later reset time means a NEW window started, even when the new percentage is not lower
    // than the old one (for example 5% -> 6% right after a reset).
    const windowAdvanced =
      prev?.anchor?.resetsAt != null &&
      reading.resetsAt !== null &&
      reading.resetsAt - prev.anchor.resetsAt > WINDOW_SHIFT_MS;

    if (windowAdvanced) {
      nextBuckets[reading.bucketId] = {
        bucketId: reading.bucketId,
        kind: reading.kind,
        label: baseLabel,
        phase: newPhase,
        windowId: newWindowId,
        anchor: freshAnchor,
        pending: prev!.pending.filter((t) => t.t > reading.fetchedAt - LAG_MARGIN_MS),
        calib: prev!.calib,
      };
      continue;
    }

    // Check for drops when an anchor already exists
    if (prev?.anchor && reading.pct < prev.anchor.pct) {
      const normalReset =
        (prev.anchor.resetsAt !== null && reading.fetchedAt >= prev.anchor.resetsAt) ||
        (prev.anchor.resetsAt !== null && reading.resetsAt !== null && Math.abs(reading.resetsAt - prev.anchor.resetsAt) > WINDOW_SHIFT_MS);

      if (normalReset) {
        nextBuckets[reading.bucketId] = {
          bucketId: reading.bucketId,
          kind: reading.kind,
          label: baseLabel,
          phase: newPhase,
          windowId: newWindowId,
          anchor: freshAnchor,
          pending: prev.pending.filter((t) => t.t > reading.fetchedAt - LAG_MARGIN_MS),
          calib: prev.calib,
        };
        continue;
      }

      // Drop before resetsAt -> classify manual reset vs stale/anomaly.
      // Stream decreases inside the same window (without a reset time change) are rejected.
      if (reading.source === 'stream') {
        continue;
      }
      const isSecondCheck = prev.pendingDropCheck && Math.abs(prev.pendingDropCheck.pct! - reading.pct) <= 5;
      if (!isSecondCheck && reading.source !== 'provider_ui') {
        // Stage drop check; do not discard anchor on one anomalous reading
        nextBuckets[reading.bucketId] = {
          ...prev,
          pendingDropCheck: reading,
        };
        continue;
      }

      // Accepted drop (either manual reset, UI confirmation, or confirmed re-read)
      const isManualReset = reading.pct <= 5;
      nextBuckets[reading.bucketId] = {
        bucketId: reading.bucketId,
        kind: reading.kind,
        label: baseLabel,
        phase: newPhase,
        windowId: newWindowId,
        anchor: freshAnchor,
        pending: prev.pending.filter((t) => t.t > reading.fetchedAt - LAG_MARGIN_MS),
        calib: isManualReset
          ? prev.calib
          : { ...prev.calib, variance: Math.min(25, prev.calib.variance * 1.5) },
        lastAnomaly: isManualReset ? 'Manual limit reset detected' : 'Unexplained utilization drop accepted',
      };
      continue;
    }

    // Standard forward progression or first anchor in window
    const pendingBefore = prev?.pending ?? [];
    // Stream readings reflect the reply that just finished, so turns sent up to fetchedAt are already accounted for
    const cutoff = reading.source === 'stream' ? reading.fetchedAt : reading.fetchedAt - LAG_MARGIN_MS;
    const consumed = pendingBefore.filter((t) => t.t <= cutoff);
    const stillPending = pendingBefore.filter((t) => t.t > cutoff);

    // Calibrate only from two PROVIDER readings in the SAME window that are close together.
    // A long gap means usage on other devices or surfaces is mixed into the delta, which would poison the model.
    let nextCalib = prev?.calib ?? createDefaultCalib();
    if (
      prev?.anchor &&
      prev.anchor.source !== 'local' &&
      reading.source !== 'local' &&
      prev.windowId === newWindowId &&
      reading.pct > prev.anchor.pct &&
      reading.fetchedAt - prev.anchor.at <= CALIB_MAX_GAP_MS &&
      consumed.length > 0
    ) {
      const deltaPct = reading.pct - prev.anchor.pct;
      const sumUnits = consumed.reduce((acc, t) => acc + computeTurnCost(t), 0);
      if (sumUnits > 0.1) {
        const observedPerUnit = deltaPct / sumUnits;
        const predictedDelta = sumUnits * nextCalib.perUnit;
        const err = deltaPct - predictedDelta;

        nextCalib = {
          perUnit: nextCalib.n === 0
            ? observedPerUnit
            : (1 - CALIB_ALPHA) * nextCalib.perUnit + CALIB_ALPHA * observedPerUnit,
          variance: nextCalib.n === 0
            ? Math.max(1, err * err)
            : (1 - CALIB_ALPHA) * nextCalib.variance + CALIB_ALPHA * (err * err),
          n: nextCalib.n + 1,
        };
      }
    }

    if (consumed.length > 0) {
      const existingIds = new Set(nextReconciled.map((t) => t.id));
      const uniqueConsumed = consumed.filter((t) => !existingIds.has(t.id));
      nextReconciled = [...nextReconciled, ...uniqueConsumed].slice(-MAX_HISTORY);
    }

    nextBuckets[reading.bucketId] = {
      bucketId: reading.bucketId,
      kind: reading.kind,
      label: baseLabel,
      phase: newPhase,
      windowId: newWindowId,
      anchor: {
        ...freshAnchor,
        resetsAt: reading.resetsAt ?? prev?.anchor?.resetsAt ?? null,
      },
      pending: stillPending,
      calib: nextCalib,
    };
  }

  return {
    ...state,
    activeAccountKey: accountKey,
    accounts: {
      ...state.accounts,
      [accountKey]: {
        ...prevAcc,
        buckets: nextBuckets,
        readingsHistory: nextHistory,
        reconciledTurns: nextReconciled,
        lastSyncAt: now,
        lastError: undefined,
      },
    },
  };
}

/**
 * Record a local TurnEvent with strict deduplication by turn.id.
 *
 * Only the SESSION bucket tracks pending turns. Weekly and per-model buckets are provider-only:
 * a per-turn cost learned for the 5-hour window says nothing about a weekly percentage.
 * No fake 0% anchor is ever created; the percentage stays unknown until a provider reading arrives.
 */
export function recordTurnEvent(
  state: UsageEngineStorage,
  turn: TurnEvent,
): UsageEngineStorage {
  const accountKey = resolveAccountKey(state, turn.accountKey || state.activeAccountKey || 'default');
  const prevAcc = getOrCreateAccount(state, accountKey);

  // Deduplicate against reconciled history
  if (prevAcc.reconciledTurns.some((t) => t.id === turn.id)) {
    return state;
  }

  const nextBuckets: Record<string, BucketState> = { ...prevAcc.buckets };

  if (!Object.values(nextBuckets).some((b) => b.kind === 'session')) {
    nextBuckets['five_hour'] = {
      bucketId: 'five_hour',
      kind: 'session',
      label: '5-Hour Session',
      phase: 'unknown',
      windowId: makeWindowId('five_hour', null, turn.t),
      pending: [],
      calib: createDefaultCalib(),
    };
  }

  for (const [id, bucket] of Object.entries(nextBuckets)) {
    if (bucket.kind !== 'session') continue;
    if (bucket.pending.some((t) => t.id === turn.id)) continue;

    let updatedBucket = { ...bucket };

    // A send after the window ended (or before one started) begins a new window.
    // The old percentage is obsolete and the new one is unknown until the provider reports it.
    const isExpired =
      bucket.anchor?.resetsAt !== null &&
      bucket.anchor?.resetsAt !== undefined &&
      turn.t >= bucket.anchor.resetsAt;
    if (bucket.phase === 'not_started' || bucket.phase === 'expired_idle' || isExpired) {
      updatedBucket = {
        ...updatedBucket,
        phase: 'running',
        windowId: makeWindowId(id, null, turn.t),
        anchor: undefined,
        pending: [],
      };
    }

    updatedBucket.pending = [...updatedBucket.pending, turn];
    nextBuckets[id] = updatedBucket;
  }

  const keepActive =
    state.activeAccountKey && state.activeAccountKey !== 'default' && state.accounts[state.activeAccountKey];

  return {
    ...state,
    // Sending a message must never switch the displayed account to one that has no provider data
    activeAccountKey: keepActive ? state.activeAccountKey : accountKey,
    accounts: {
      ...state.accounts,
      [accountKey]: {
        ...prevAcc,
        buckets: nextBuckets,
      },
    },
  };
}

function estimateSinceAnchor(bucket: BucketState, now: number, anchorAt: number | null) {
  const predictedUnits = bucket.pending.reduce((sum, t) => sum + computeTurnCost(t), 0);
  const delta = predictedUnits * bucket.calib.perUnit;
  const ageMs = anchorAt === null ? 0 : Math.max(0, now - anchorAt);
  const stdDev = Math.sqrt(Math.max(1, bucket.calib.variance));
  const halfWidth = Math.max(1, stdDev * Math.sqrt(bucket.pending.length) + (ageMs / 600_000) * 0.5);
  return {
    est: Math.round(delta * 10) / 10,
    lo: Math.max(0, Math.round(delta - halfWidth)),
    hi: Math.round(delta + halfWidth),
  };
}

/**
 * Compute the UI-ready view of one bucket. Does not mutate stored state.
 *
 * Rule: `pct` is ALWAYS the provider's number when a provider reading exists. Estimates are reported
 * separately (`sinceUpdate`) and only for the session bucket after calibration, so the displayed percentage
 * can always be compared one-to-one with Settings > Usage.
 */
export function computeBucketView(
  bucket: BucketState,
  now: number = Date.now(),
): ComputedBucketView {
  const common = {
    bucketId: bucket.bucketId,
    kind: bucket.kind,
    label: bucket.label,
    lastAnomaly: bucket.lastAnomaly,
  };

  // Expired window: reset cleanly to 0% when idle, or ignore stale pre-reset anchor if turns happened
  if (bucket.anchor?.resetsAt && now >= bucket.anchor.resetsAt) {
    const turnsAfterReset = bucket.pending.filter((t) => t.t >= bucket.anchor!.resetsAt!);
    if (turnsAfterReset.length === 0) {
      return {
        ...common,
        phase: 'expired_idle',
        pct: 0,
        resetsAt: bucket.anchor.resetsAt,
        source: bucket.anchor.source,
        confidence: 'exact_fresh',
        fetchedAt: bucket.anchor.at,
        pendingTurnsCount: 0,
      };
    }
    // Turns occurred after reset before a new provider reading arrived: never leak expired %
    const calibrated = bucket.calib.n >= MIN_CALIB_SAMPLES;
    const est = calibrated ? estimateSinceAnchor(bucket, now, bucket.anchor.resetsAt) : undefined;
    const view: ComputedBucketView = {
      ...common,
      phase: 'running',
      pct: est ? est.est : 0,
      resetsAt: null,
      source: 'local',
      confidence: est ? 'estimated' : 'as_of_last_reply',
      fetchedAt: bucket.anchor.at,
      pendingTurnsCount: turnsAfterReset.length,
    };
    if (est) view.sinceUpdate = est;
    return view;
  }

  // not_started / not_applicable with nothing pending
  if ((bucket.phase === 'not_started' || bucket.phase === 'not_applicable') && bucket.pending.length === 0) {
    return {
      ...common,
      phase: bucket.phase,
      pct: bucket.phase === 'not_applicable' ? null : 0,
      resetsAt: bucket.anchor?.resetsAt ?? null,
      source: bucket.anchor?.source ?? 'local',
      confidence: bucket.anchor ? 'exact_fresh' : 'as_of_last_reply',
      fetchedAt: bucket.anchor?.at ?? null,
      pendingTurnsCount: 0,
    };
  }

  const pendingCount = bucket.pending.length;
  const calibrated = bucket.calib.n >= MIN_CALIB_SAMPLES;

  // Provider reading exists: show it as-is
  if (bucket.anchor && bucket.anchor.source !== 'local') {
    const ageMs = now - bucket.anchor.at;
    const confidence: Confidence =
      bucket.anchor.source === 'banner'
        ? 'observed'
        : bucket.anchor.source === 'stream'
        ? 'as_of_last_reply'
        : ageMs < FRESH_TTL_MS
        ? 'exact_fresh'
        : 'exact_stale';

    const view: ComputedBucketView = {
      ...common,
      phase: bucket.anchor.pct >= 100 ? 'limited' : 'running',
      pct: bucket.anchor.pct,
      resetsAt: bucket.anchor.resetsAt,
      source: bucket.anchor.source,
      confidence,
      fetchedAt: bucket.anchor.at,
      pendingTurnsCount: pendingCount,
    };
    if (bucket.kind === 'session' && pendingCount > 0 && calibrated && bucket.anchor.pct < 100) {
      view.sinceUpdate = estimateSinceAnchor(bucket, now, bucket.anchor.at);
    }
    return view;
  }

  // Turns seen (or fresh window) with no provider reading yet: show 0% or local estimate, never "Unavailable"
  const est = pendingCount > 0 && calibrated ? estimateSinceAnchor(bucket, now, null) : undefined;
  const view: ComputedBucketView = {
    ...common,
    phase: pendingCount > 0 ? 'running' : 'not_started',
    pct: est ? est.est : 0,
    resetsAt: null,
    source: 'local',
    confidence: est ? 'estimated' : 'as_of_last_reply',
    fetchedAt: null,
    pendingTurnsCount: pendingCount,
  };
  if (est) {
    view.sinceUpdate = est;
  }
  return view;
}
