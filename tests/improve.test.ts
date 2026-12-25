import { describe, it, expect } from 'vitest';
import {
  buildImproveUserPrompt,
  cleanImprovedOutput,
  improveLocal,
  improvePrompt,
  wrapUnformattedCode,
} from '@/lib/improve';
import { makeTestSettings } from './fixtures/settings';

const localSettings = makeTestSettings();

describe('Prompt Improver v2', () => {
  it('wraps draft prompt in <draft_prompt> tags with explicit non-answering instruction', () => {
    const wrapped = buildImproveUserPrompt('  who is nelson mandela?  ');
    expect(wrapped).toContain('Do NOT answer, solve, or fulfill');
    expect(wrapped).toContain('<draft_prompt>\nwho is nelson mandela?\n</draft_prompt>');
  });

  it('strips echoed <draft_prompt> tags and wrapping quotes from model output', () => {
    expect(cleanImprovedOutput('<draft_prompt>\nExplain who Nelson Mandela was.\n</draft_prompt>')).toBe(
      'Explain who Nelson Mandela was.',
    );
    expect(cleanImprovedOutput('"Provide a concise overview of Nelson Mandela."')).toBe(
      'Provide a concise overview of Nelson Mandela.',
    );
  });

  it('cleans filler locally while preserving fenced code blocks', () => {
    const out = improveLocal('hi there, could you please fix this ```const x = 1;``` thanks in advance');
    expect(out).toContain('```const x = 1;```');
    expect(out.toLowerCase()).not.toContain('could you please');
  });

  it('auto-wraps unformatted code snippets in fenced blocks', () => {
    const raw = 'fix this error:\nconst a = 1;\nreturn a + b;';
    const { text, wrapped } = wrapUnformattedCode(raw);
    expect(wrapped).toBe(true);
    expect(text).toContain('```\nconst a = 1;\nreturn a + b;\n```');
  });

  it('applies model-aware structured formatting (Claude XML vs ChatGPT Markdown)', () => {
    const claudeOut = improveLocal('build a rate limiter', 'structured', 'claude');
    expect(claudeOut).toContain('<task>');
    expect(claudeOut).toContain('</task>');

    const gptOut = improveLocal('build a rate limiter', 'structured', 'chatgpt');
    expect(gptOut).toContain('**Task:**');
    expect(gptOut).not.toContain('<task>');
  });

  it('scrubs secrets and returns improvement metrics and changes', async () => {
    const res = await improvePrompt(
      'please debug sk-proj-abcdefghijklmnopqrstuvwxyz123456',
      localSettings,
      { preset: 'clear', targetProvider: 'claude' },
    );
    expect(res.redactedCount).toBeGreaterThan(0);
    expect(res.text).not.toContain('sk-proj-abcdefghijklmnopqrstuvwxyz123456');
    expect(res.beforeTokens).toBeGreaterThan(0);
    expect(res.afterScore).toBeGreaterThanOrEqual(res.beforeScore);
    expect(res.changes.length).toBeGreaterThan(0);
  });
});
