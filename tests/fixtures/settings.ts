import type { Settings } from '@/lib/types';

export function makeTestSettings(overrides: Partial<Settings> = {}): Settings {
  const limits: Settings['limits'] = {
    chatgpt: { messages: 80, windowHours: 3 },
    claude: { messages: 45, windowHours: 5 },
    gemini: { messages: 100, windowHours: 24 },
    perplexity: { messages: 100, windowHours: 24 },
    grok: { messages: 50, windowHours: 2 },
    deepseek: { messages: 100, windowHours: 24 },
    copilot: { messages: 30, windowHours: 24 },
  };

  return {
    threshold: 0.8,
    llmProvider: 'local',
    geminiKey: '',
    openaiKey: '',
    anthropicKey: '',
    groqKey: '',
    model: 'gemini-2.0-flash',
    analytics: true,
    showFloatingPill: true,
    improvePreset: 'clear',
    ...overrides,
    limits: overrides.limits
      ? (Object.fromEntries(
          Object.entries(overrides.limits).map(([k, v]) => [k, { ...v }]),
        ) as Settings['limits'])
      : limits,
  };
}
