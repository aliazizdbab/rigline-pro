import { defineConfig } from 'vitest/config';
import path from 'node:path';

export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    globals: true,
    testTimeout: 30000,
    include: ['src/**/*.test.{ts,tsx}', 'agent/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
  },
});
