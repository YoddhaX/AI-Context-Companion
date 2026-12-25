import { beforeEach, describe, expect, it, vi } from 'vitest';
import { improveLocal, improvePrompt } from '@/lib/improve';
import type { Settings } from '@/lib/types';
import { makeTestSettings } from './fixtures/settings';

type CompleteResult = {
  text: string | null;
  mode: 'ai' | 'local';
  providerUsed: string;
};

const { completeWithSettingsMock } = vi.hoisted(() => ({
  completeWithSettingsMock:
    vi.fn<
      (
        settings: Settings,
        system: string,
        user: string,
        maxTokens?: number,
      ) => Promise<CompleteResult>
    >(),
}));

vi.mock('@/lib/llm', () => ({
  completeWithSettings: completeWithSettingsMock,
}));

const DRAFT = 'write a sorting function';
const OPTIONS = { preset: 'structured', targetProvider: 'chatgpt' } as const;

const aiSettings = makeTestSettings({
  llmProvider: 'gemini',
  geminiKey: 'test-key',
});

function expectLocalFallback(result: Awaited<ReturnType<typeof improvePrompt>>) {
  expect(result.mode).toBe('local');
  expect(result.providerUsed).toBe('Local Heuristics');
  expect(result.preset).toBe('structured');
  expect(result.targetFormat).toBe('markdown');
  expect(result.text).toBe(improveLocal(DRAFT, 'structured', 'chatgpt'));
  expect(result.text).toContain('**Task:**');
  expect(result.text).toContain('Write a sorting function');
}

function expectProviderWasAsked() {
  expect(completeWithSettingsMock).toHaveBeenCalledTimes(1);
  const [settings, system, user, maxTokens] =
    completeWithSettingsMock.mock.calls[0];
  expect(settings).toBe(aiSettings);
  expect(system).toContain('structured');
  expect(user).toContain(`<draft_prompt>\n${DRAFT}\n</draft_prompt>`);
  expect(maxTokens).toBe(1200);
}

describe('Prompt Improver local fallback', () => {
  beforeEach(() => {
    completeWithSettingsMock.mockReset();
  });

  it('falls back to the local rewrite when the provider request rejects', async () => {
    completeWithSettingsMock.mockRejectedValue(new Error('provider unavailable'));

    const result = await improvePrompt(DRAFT, aiSettings, OPTIONS);

    expectLocalFallback(result);
    expectProviderWasAsked();
  });

  it.each([
    ['an empty string', ''],
    ['whitespace only', '  \n\t '],
    ['null text (no usable provider response)', null],
    ['only echoed draft tags', '<draft_prompt>\n</draft_prompt>'],
    ['only wrapping quotes', '""'],
  ])('falls back to the local rewrite when the provider returns %s', async (_label, text) => {
    completeWithSettingsMock.mockResolvedValue({
      text,
      mode: 'ai',
      providerUsed: 'Gemini',
    });

    const result = await improvePrompt(DRAFT, aiSettings, OPTIONS);

    expectLocalFallback(result);
    expectProviderWasAsked();
  });

  it('uses the cleaned AI response when the provider succeeds', async () => {
    completeWithSettingsMock.mockResolvedValue({
      text: '<draft_prompt>\nWrite a sorting function with clear input, output, and edge-case requirements.\n</draft_prompt>',
      mode: 'ai',
      providerUsed: 'Gemini',
    });

    const result = await improvePrompt(DRAFT, aiSettings, OPTIONS);

    expect(result.mode).toBe('ai');
    expect(result.providerUsed).toBe('Gemini');
    expect(result.preset).toBe('structured');
    expect(result.targetFormat).toBe('markdown');
    expect(result.text).toBe(
      'Write a sorting function with clear input, output, and edge-case requirements.',
    );
    expectProviderWasAsked();
  });

  it('does not call the provider at all for the local provider', async () => {
    const result = await improvePrompt(
      DRAFT,
      { ...aiSettings, llmProvider: 'local' },
      OPTIONS,
    );

    expectLocalFallback(result);
    expect(completeWithSettingsMock).not.toHaveBeenCalled();
  });
});
