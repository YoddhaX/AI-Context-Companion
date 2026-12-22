import { describe, it, expect } from 'vitest';
import { retainHandoffs, SAVED_HANDOFFS_LIMIT, SAVED_HANDOFFS_MAX_AGE_MS } from '@/lib/handoff';
import type { Handoff } from '@/lib/types';

const DAY = 24 * 60 * 60 * 1000;

function handoff(createdAt: number, id = `h-${createdAt}`): Handoff {
  return { id, title: id, provider: null, content: `content ${id}`, createdAt };
}

describe('Saved handoff retention', () => {
  const now = Date.UTC(2026, 11, 22, 12);

  it('keeps a handoff from just inside a year and drops one past it', () => {
    const kept = handoff(now - 364 * DAY, 'kept');
    const dropped = handoff(now - 366 * DAY, 'dropped');

    expect(retainHandoffs([kept, dropped], now).map((h) => h.id)).toEqual(['kept']);
  });

  it('keeps a handoff exactly a year old, which is not yet past the limit', () => {
    const exactly = handoff(now - SAVED_HANDOFFS_MAX_AGE_MS, 'exactly');
    const justPast = handoff(now - SAVED_HANDOFFS_MAX_AGE_MS - 1, 'just-past');

    expect(retainHandoffs([exactly, justPast], now).map((h) => h.id)).toEqual(['exactly']);
  });

  it('still holds the 50-entry cap, newest first, after expiry', () => {
    const fresh = Array.from({ length: 60 }, (_, i) => handoff(now - i * 1000, `h${i}`));
    const retained = retainHandoffs(fresh, now);

    expect(retained).toHaveLength(SAVED_HANDOFFS_LIMIT);
    expect(retained[0].id).toBe('h0');
    expect(retained.at(-1)?.id).toBe(`h${SAVED_HANDOFFS_LIMIT - 1}`);
  });

  it('applies the cap to what survives expiry, not to the expired entries', () => {
    const expired = Array.from({ length: 5 }, (_, i) => handoff(now - 400 * DAY, `old${i}`));
    const fresh = Array.from({ length: 55 }, (_, i) => handoff(now - i * 1000, `new${i}`));
    const retained = retainHandoffs([...expired, ...fresh], now);

    expect(retained).toHaveLength(SAVED_HANDOFFS_LIMIT);
    // Capping first would keep old0..old4 and drop the five newest, so these two
    // rows are what tell the two orders apart.
    expect(retained.map((h) => h.id)).not.toContain('old0');
    expect(retained.at(-1)?.id).toBe(`new${SAVED_HANDOFFS_LIMIT - 1}`);
  });
});
