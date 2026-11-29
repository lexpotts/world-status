import { defineConfig } from 'vitest/config';

// Unit + integration tests: no network, no browser. Upstream "contract" checks that do hit
// the real services live in tests/live and run with `npm run test:live`.
export default defineConfig({
  test: {
    include: ['tests/server/**/*.test.mjs', 'tests/src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 15_000,
  },
});
