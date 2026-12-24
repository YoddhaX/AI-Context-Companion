import { describe, it, expect } from 'vitest';
import { sanitizeSecrets } from '@/lib/handoff';

describe('Secret Sanitizer', () => {
  it('redacts OpenAI API keys', () => {
    const input = 'Here is my key: sk-proj-1234567890abcdef1234567890abcdef12345678 please keep safe.';
    const { cleanText, count } = sanitizeSecrets(input);
    expect(count).toBe(1);
    expect(cleanText).toContain('[REDACTED_OPENAI_KEY]');
    expect(cleanText).not.toContain('sk-proj-');
  });

  it('redacts Anthropic API keys', () => {
    const input = 'export ANTHROPIC_API_KEY="sk-ant-api03-abcdef1234567890abcdef1234567890abcdef"';
    const { cleanText, count } = sanitizeSecrets(input);
    expect(count).toBe(1);
    expect(cleanText).toContain('[REDACTED_ANTHROPIC_KEY]');
    expect(cleanText).not.toContain('sk-ant-');
  });

  it('redacts GitHub personal access tokens', () => {
    const input = 'git push https://ghp_abcdefghijklmnopqrstuvwxyz1234567890@github.com/repo.git';
    const { cleanText, count } = sanitizeSecrets(input);
    expect(count).toBe(1);
    expect(cleanText).toContain('[REDACTED_GITHUB_TOKEN]');
    expect(cleanText).not.toContain('ghp_');
  });

  it('redacts Bearer authorization headers', () => {
    const input = 'curl -H "Authorization: Bearer ya29.a0AfH6SMBy1234567890abcdef1234567890" https://api.example.com';
    const { cleanText, count } = sanitizeSecrets(input);
    expect(count).toBe(1);
    expect(cleanText).toContain('Bearer [REDACTED_TOKEN]');
  });

  it('handles multiple distinct secrets in a single prompt block', () => {
    const input = `
      OpenAI: sk-proj-1111222233334444555566667777888899990000
      Anthropic: sk-ant-api03-1111222233334444555566667777888899990000
      GitHub: ghp_111122223333444455556666777788889999
    `;
    const { cleanText, count } = sanitizeSecrets(input);
    expect(count).toBe(3);
    expect(cleanText).not.toContain('sk-proj-');
    expect(cleanText).not.toContain('sk-ant-');
    expect(cleanText).not.toContain('ghp_');
  });

  it('redacts Google API keys and Stripe secret keys', () => {
    const input = 'Google: AIzaSyA1234567890abcdef1234567890abcdef and Stripe: sk_live_51A1234567890abcdef1234567890abcdef';
    const { cleanText, count } = sanitizeSecrets(input);
    expect(count).toBe(2);
    expect(cleanText).toContain('[REDACTED_GOOGLE_KEY]');
    expect(cleanText).toContain('[REDACTED_STRIPE_KEY]');
  });

  it('redacts email addresses', () => {
    const input = 'Contact user at secret.dev@company.org for access credentials';
    const { cleanText, count } = sanitizeSecrets(input);
    expect(count).toBe(1);
    expect(cleanText).toContain('[REDACTED_EMAIL]');
    expect(cleanText).not.toContain('secret.dev@company.org');
  });

  it('redacts Groq keys, GitLab tokens, and .env KEY/PASSWORD lines', () => {
    const input = `
      GROQ_API_KEY=gsk_1234567890abcdef1234567890abcdef
      GITLAB_TOKEN=glpat-1234567890abcdef123456
      DB_PASSWORD=super_secret_pw_99
      MY_SERVICE_KEY="abc123xyz789secret"
    `;
    const { cleanText, count } = sanitizeSecrets(input);
    expect(count).toBeGreaterThanOrEqual(4);
    expect(cleanText).toContain('[REDACTED_GROQ_KEY]');
    expect(cleanText).toContain('[REDACTED_GITLAB_TOKEN]');
    expect(cleanText).not.toContain('super_secret_pw_99');
    expect(cleanText).not.toContain('abc123xyz789secret');
  });

  it('handles large adversarial non-matching strings in linear time without ReDoS', () => {
    const adversarial = 'ey' + 'A'.repeat(20000) + '!' + 'key=' + 'x'.repeat(20000);
    const t0 = performance.now();
    const { cleanText } = sanitizeSecrets(adversarial);
    const elapsedMs = performance.now() - t0;
    expect(cleanText.length).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(1000);
  });
});
