import { defineConfig } from 'vitest/config';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  test: {
    environment: 'happy-dom',
    globals: true,
  },
  resolve: {
    alias: {
      '@/lib/site': path.resolve(__dirname, './landing/lib/site'),
      '@': path.resolve(__dirname, './'),
      '#imports': path.resolve(__dirname, './tests/mocks/wxt-imports.ts'),
    },
  },
});
