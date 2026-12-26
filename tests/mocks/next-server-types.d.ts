// Type fallback for `pnpm run compile` when landing/ dependencies are not installed.
declare module 'next/server' {
  export const NextResponse: {
    json(body: unknown, init?: ResponseInit): Response;
  };
}
