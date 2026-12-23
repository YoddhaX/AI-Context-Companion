import { beforeAll, describe, expect, it } from 'vitest';
import { SITE_URL } from '../landing/lib/site';

// Loaded at runtime so the root type check does not follow these files into
// the landing project's own dependencies (next).
const load = async <T>(name: string): Promise<() => T> => (await import(`../landing/app/${name}.ts`)).default;

describe('landing sitemap', () => {
  let urls: string[] = [];

  beforeAll(async () => {
    const sitemap = await load<{ url: string }[]>('sitemap');
    urls = sitemap().map((entry) => entry.url);
  });

  it('lists exactly the public pages on the configured origin', () => {
    const paths = ['', '/changelog', '/contact', '/privacy', '/terms'];

    expect([...urls].sort()).toEqual(paths.map((path) => `${SITE_URL}${path}`).sort());
  });

  it('has no duplicates and no refund page', () => {
    expect(new Set(urls).size).toBe(urls.length);
    expect(urls).not.toContain(`${SITE_URL}/refund`);
  });
});

describe('landing robots', () => {
  it('references the sitemap and excludes /api/', async () => {
    const robots = await load<{ rules: unknown; sitemap: string }>('robots');
    const result = robots();

    expect(result.sitemap).toBe(`${SITE_URL}/sitemap.xml`);
    expect(result.rules).toEqual({ userAgent: '*', allow: '/', disallow: '/api/' });
  });
});
