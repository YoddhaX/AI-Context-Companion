import type { LLMProvider, Settings } from './types';

const DEFAULT_GEMINI_MODEL = 'gemini-2.5-flash';
const DEFAULT_OPENAI_MODEL = 'gpt-4o-mini';
const DEFAULT_GROQ_MODEL = 'llama-3.3-70b-versatile';
const DEFAULT_ANTHROPIC_MODEL = 'claude-haiku-4-5-20251001';

export function formatProviderError(provider: string, status: number, body: string): Error {
  if (status === 401 || status === 403) {
    return new Error(`${provider} rejected the API key (${status}). Check or regenerate your key in Settings.`);
  }
  if (status === 404) {
    return new Error(`${provider} model not found (404). Update the model ID in Settings.`);
  }
  if (status === 429) {
    return new Error(`${provider} rate limit or quota exceeded (429). Wait a moment or switch engine.`);
  }
  if (status >= 500) {
    return new Error(`${provider} service error (${status}). Please try again shortly.`);
  }
  return new Error(`${provider} API error ${status}: ${body.slice(0, 160)}`);
}

// ---------------- Google Gemini API ----------------
export async function completeGemini(
  apiKey: string,
  model = DEFAULT_GEMINI_MODEL,
  system: string,
  user: string,
  maxTokens = 1500,
): Promise<string> {
  const targetModel = model || DEFAULT_GEMINI_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent`;

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify({
      system_instruction: {
        parts: [{ text: system }],
      },
      contents: [
        {
          role: 'user',
          parts: [{ text: user }],
        },
      ],
      generationConfig: {
        maxOutputTokens: maxTokens,
        temperature: 0.2,
      },
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw formatProviderError('Gemini', res.status, body);
  }

  const data = await res.json();
  const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) throw new Error('No content returned by Gemini API');
  return text.trim();
}

// ---------------- OpenAI-Compatible Chat Completions ----------------
async function completeOpenAICompatible(options: {
  providerName: string;
  endpoint: string;
  defaultModel: string;
  apiKey: string;
  model: string;
  system: string;
  user: string;
  maxTokens: number;
}): Promise<string> {
  const targetModel = options.model || options.defaultModel;
  const res = await fetch(options.endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${options.apiKey}`,
    },
    body: JSON.stringify({
      model: targetModel,
      max_tokens: options.maxTokens,
      temperature: 0.2,
      messages: [
        { role: 'system', content: options.system },
        { role: 'user', content: options.user },
      ],
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw formatProviderError(options.providerName, res.status, body);
  }

  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (!text) throw new Error(`No content returned by ${options.providerName} API`);
  return text.trim();
}

// ---------------- OpenAI API ----------------
export async function completeOpenAI(
  apiKey: string,
  model = DEFAULT_OPENAI_MODEL,
  system: string,
  user: string,
  maxTokens = 1500,
): Promise<string> {
  return completeOpenAICompatible({
    providerName: 'OpenAI',
    endpoint: 'https://api.openai.com/v1/chat/completions',
    defaultModel: DEFAULT_OPENAI_MODEL,
    apiKey,
    model,
    system,
    user,
    maxTokens,
  });
}

// ---------------- Groq API (Ultra-Fast Inference) ----------------
export async function completeGroq(
  apiKey: string,
  model = DEFAULT_GROQ_MODEL,
  system: string,
  user: string,
  maxTokens = 1500,
): Promise<string> {
  return completeOpenAICompatible({
    providerName: 'Groq',
    endpoint: 'https://api.groq.com/openai/v1/chat/completions',
    defaultModel: DEFAULT_GROQ_MODEL,
    apiKey,
    model,
    system,
    user,
    maxTokens,
  });
}

// ---------------- Anthropic API ----------------
export async function completeAnthropic(
  apiKey: string,
  model = DEFAULT_ANTHROPIC_MODEL,
  system: string,
  user: string,
  maxTokens = 1500,
): Promise<string> {
  const targetModel = model || DEFAULT_ANTHROPIC_MODEL;
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    },
    body: JSON.stringify({
      model: targetModel,
      max_tokens: maxTokens,
      system,
      messages: [{ role: 'user', content: user }],
    }),
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw formatProviderError('Anthropic', res.status, body);
  }

  const data = await res.json();
  return (data.content ?? [])
    .filter((c: any) => c.type === 'text')
    .map((c: any) => c.text)
    .join('')
    .trim();
}

// ---------------- Unified Provider Dispatcher ----------------
export async function completeWithSettings(
  settings: Settings,
  system: string,
  user: string,
  maxTokens = 1500,
): Promise<{ text: string | null; mode: 'ai' | 'local'; providerUsed: string }> {
  const provider = settings.llmProvider;

  if (provider === 'gemini' && settings.geminiKey) {
    const text = await completeGemini(settings.geminiKey, settings.model || DEFAULT_GEMINI_MODEL, system, user, maxTokens);
    return { text, mode: 'ai', providerUsed: 'Gemini' };
  }

  if (provider === 'openai' && settings.openaiKey) {
    const text = await completeOpenAI(settings.openaiKey, settings.model || DEFAULT_OPENAI_MODEL, system, user, maxTokens);
    return { text, mode: 'ai', providerUsed: 'OpenAI' };
  }

  if (provider === 'groq' && settings.groqKey) {
    const text = await completeGroq(settings.groqKey, settings.model || DEFAULT_GROQ_MODEL, system, user, maxTokens);
    return { text, mode: 'ai', providerUsed: 'Groq (Llama 3.3)' };
  }

  if (provider === 'anthropic' && settings.anthropicKey) {
    const text = await completeAnthropic(settings.anthropicKey, settings.model || DEFAULT_ANTHROPIC_MODEL, system, user, maxTokens);
    return { text, mode: 'ai', providerUsed: 'Anthropic' };
  }

  return { text: null, mode: 'local', providerUsed: 'Local Heuristics' };
}

// ---------------- Test Key Connection ----------------
export async function testKeyConnection(
  provider: LLMProvider,
  key: string,
  model?: string,
): Promise<{ ok: boolean; message: string }> {
  if (!key) return { ok: false, message: 'Please enter an API key.' };
  try {
    if (provider === 'gemini') {
      const res = await completeGemini(key, model || DEFAULT_GEMINI_MODEL, 'Respond with OK', 'Test connection', 20);
      return { ok: true, message: `Connected to Gemini (${res.slice(0, 20)})` };
    }
    if (provider === 'openai') {
      const res = await completeOpenAI(key, model || DEFAULT_OPENAI_MODEL, 'Respond with OK', 'Test connection', 20);
      return { ok: true, message: `Connected to OpenAI (${res.slice(0, 20)})` };
    }
    if (provider === 'groq') {
      const res = await completeGroq(key, model || DEFAULT_GROQ_MODEL, 'Respond with OK', 'Test connection', 20);
      return { ok: true, message: `Connected to Groq (${res.slice(0, 20)})` };
    }
    if (provider === 'anthropic') {
      const res = await completeAnthropic(key, model || DEFAULT_ANTHROPIC_MODEL, 'Respond with OK', 'Test connection', 20);
      return { ok: true, message: `Connected to Anthropic (${res.slice(0, 20)})` };
    }
  } catch (e: any) {
    return { ok: false, message: e.message || 'Connection failed' };
  }
  return { ok: true, message: 'Local mode ready' };
}
