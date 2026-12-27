import { afterEach, describe, expect, it, vi } from 'vitest';
import { completeGroq, completeOpenAI } from '@/lib/llm';

describe('OpenAI-compatible request handling (OpenAI and Groq)', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sends identical request bodies for custom models, routes to provider endpoints, and trims output', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: '  trimmed response text \n ' } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const openAiOut = await completeOpenAI('sk-test-1', 'custom-model-1', 'sys prompt', 'user prompt', 800);
    const groqOut = await completeGroq('gsk-test-2', 'custom-model-1', 'sys prompt', 'user prompt', 800);

    expect(openAiOut).toBe('trimmed response text');
    expect(groqOut).toBe('trimmed response text');
    expect(calls).toHaveLength(2);

    expect(calls[0].url).toBe('https://api.openai.com/v1/chat/completions');
    expect(calls[1].url).toBe('https://api.groq.com/openai/v1/chat/completions');

    expect(calls[0].init.headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer sk-test-1',
    });
    expect(calls[1].init.headers).toEqual({
      'content-type': 'application/json',
      authorization: 'Bearer gsk-test-2',
    });

    expect(calls[0].init.body).toBe(calls[1].init.body);
    expect(JSON.parse(String(calls[0].init.body))).toEqual({
      model: 'custom-model-1',
      max_tokens: 800,
      temperature: 0.2,
      messages: [
        { role: 'system', content: 'sys prompt' },
        { role: 'user', content: 'user prompt' },
      ],
    });
  });

  it('uses each provider default model and 1500 maxTokens when omitted or empty', async () => {
    const bodies: Array<Record<string, unknown>> = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response(
          JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
          { status: 200 },
        );
      }),
    );

    await completeOpenAI('sk-test', '', 's', 'u');
    await completeGroq('gsk-test', undefined, 's', 'u');

    expect(bodies[0].model).toBe('gpt-4o-mini');
    expect(bodies[0].max_tokens).toBe(1500);
    expect(bodies[1].model).toBe('llama-3.3-70b-versatile');
    expect(bodies[1].max_tokens).toBe(1500);
  });

  it('preserves provider-specific errors for HTTP failures and empty content', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('unauthorized', { status: 401 })),
    );

    await expect(completeOpenAI('sk-bad', undefined, 's', 'u')).rejects.toThrow(/OpenAI/i);
    await expect(completeGroq('gsk-bad', undefined, 's', 'u')).rejects.toThrow(/Groq/i);

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '' } }] }), { status: 200 })),
    );

    await expect(completeOpenAI('sk-empty', undefined, 's', 'u')).rejects.toThrow(
      'No content returned by OpenAI API',
    );
    await expect(completeGroq('gsk-empty', undefined, 's', 'u')).rejects.toThrow(
      'No content returned by Groq API',
    );
  });
});
