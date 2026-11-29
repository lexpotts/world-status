import { defineConfig } from 'vitest/config';

// Contract tests against the real upstream services. They catch the failures unit tests can't:
// a renamed NASA layer, a moved NOAA file, a changed JSON field. Slow and network-bound, so they
// are opt-in: `npm run test:live`.
export default defineConfig({
  test: {
    include: ['tests/live/**/*.test.ts'],
    environment: 'node',
    testTimeout: 90_000,
    hookTimeout: 120_000,
  },
});
