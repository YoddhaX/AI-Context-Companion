import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, getSettings, settingsItem } from '@/lib/storage';
import type { Settings } from '@/lib/types';

function stubStoredSettings(value: unknown): void {
  vi.spyOn(settingsItem, 'getValue').mockResolvedValue(value as Settings);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('getSettings recovery from partial stored configuration', () => {
  it('returns DEFAULT_SETTINGS when stored settings object is empty', async () => {
    stubStoredSettings({});
    await expect(getSettings()).resolves.toEqual(DEFAULT_SETTINGS);
  });

  it('fills missing top-level fields and limits from DEFAULT_SETTINGS', async () => {
    stubStoredSettings({
      threshold: 0.9,
      llmProvider: 'gemini',
      codingMode: true,
    });
    const result = await getSettings();
    expect(result.threshold).toBe(0.9);
    expect(result.llmProvider).toBe('gemini');
    expect(result.codingMode).toBe(true);
    expect(result.model).toBe(DEFAULT_SETTINGS.model);
    expect(result.limits).toEqual(DEFAULT_SETTINGS.limits);
  });

  it('merges partial limits with DEFAULT_SETTINGS.limits without dropping other providers', async () => {
    stubStoredSettings({
      limits: {
        claude: { messages: 60, windowHours: 5 },
      },
    });
    const result = await getSettings();
    expect(result.limits.claude).toEqual({ messages: 60, windowHours: 5 });
    expect(result.limits.chatgpt).toEqual(DEFAULT_SETTINGS.limits.chatgpt);
    expect(result.limits.gemini).toEqual(DEFAULT_SETTINGS.limits.gemini);
    expect(result.limits.deepseek).toEqual(DEFAULT_SETTINGS.limits.deepseek);
  });
});
