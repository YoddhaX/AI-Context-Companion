import { describe, expect, it } from 'vitest';
import { sanitizeCodingSecrets } from '@/lib/coding/sanitize';
import { sanitizeSecrets } from '@/lib/handoff';

// All credentials below are fabricated from deterministic test strings.
const sample = 'A1b2C3d4'.repeat(5);
const privateKey = [
  '-----BEGIN RSA PRIVATE KEY-----',
  'SYNTHETIC_TEST_MATERIAL',
  '-----END RSA PRIVATE KEY-----',
].join('\n');

const fixtures = [
  ['private key', privateKey, privateKey, '[REDACTED:private_key]'],
  ['Anthropic', 'sk-ant-' + sample, 'sk-ant-' + sample, '[REDACTED:api_key]'],
  ['OpenAI', 'sk-proj-' + sample, 'sk-proj-' + sample, '[REDACTED:api_key]'],
  ['Groq', 'gsk_' + sample, 'gsk_' + sample, '[REDACTED:api_key]'],
  ['Google', 'AIza' + sample, 'AIza' + sample, '[REDACTED:api_key]'],
  ['Stripe', 'sk_test_' + sample, 'sk_test_' + sample, '[REDACTED:api_key]'],
  ['AWS', 'AKIA' + 'A1B2'.repeat(4), 'AKIA' + 'A1B2'.repeat(4), '[REDACTED:api_key]'],
  ['GitHub', 'ghp_' + sample, 'ghp_' + sample, '[REDACTED:token]'],
  ['GitLab', 'glpat-' + sample, 'glpat-' + sample, '[REDACTED:token]'],
  ['Slack', 'xoxb-' + sample, 'xoxb-' + sample, '[REDACTED:token]'],
  ['Bearer', 'Bearer ' + sample, sample, 'Bearer [REDACTED:token]'],
  ['JWT', 'ey' + sample + '.' + sample + '.fake', 'ey' + sample + '.' + sample + '.fake', '[REDACTED:jwt]'],
  [
    'database password',
    'postgres://demo:synthetic_pw_123@localhost/db',
    'synthetic_pw_123',
    'postgres://demo:[REDACTED:password]@localhost/db',
  ],
  ['email', 'fixture@example.invalid', 'fixture@example.invalid', '[REDACTED:email]'],
  ['generic assignment', 'MY_SECRET="synthetic_value_123"', 'synthetic_value_123', 'MY_SECRET="[REDACTED:secret]"'],
] as const;

describe('sanitizeCodingSecrets', () => {
  it.each(fixtures)('maps %s to a typed marker', (_name, input, secret, expected) => {
    const result = sanitizeCodingSecrets(input);
    expect(result).toEqual({ cleanText: expected, count: 1 });
    expect(result.count).toBe(sanitizeSecrets(input).count);
    expect(result.cleanText).not.toContain(secret);
    expect(result.cleanText).not.toMatch(/\[REDACTED_[A-Z_]+\]/);
  });

  it('preserves the count for multiple and repeated secrets', () => {
    const selected = [fixtures[1], fixtures[7], fixtures[1], fixtures[13]];
    const input = selected.map((fixture) => fixture[1]).join('\n');
    const result = sanitizeCodingSecrets(input);
    expect(result).toEqual({
      cleanText: selected.map((fixture) => fixture[3]).join('\n'),
      count: 4,
    });
    expect(result.count).toBe(sanitizeSecrets(input).count);
    for (const fixture of selected) {
      expect(result.cleanText).not.toContain(fixture[2]);
    }
  });

  it.each(['', 'const total = 42;\nconsole.log(total);', '[REDACTED_OPENAI_KEY]'])(
    'preserves clean input %j with zero redactions',
    (input) => {
      expect(sanitizeCodingSecrets(input)).toEqual({ cleanText: input, count: 0 });
    },
  );
});
