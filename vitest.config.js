import { defineConfig } from 'vitest/config';

// Test tooling for specs/001-youtube-dashboard (design.md § Test strategy).
// Default environment is "node" so server/ tests (Supertest) run plain.
// Browser tests opt in per file with the `// @vitest-environment jsdom`
// docblock - see tests/scaffold.dom.test.js.
export default defineConfig({
  test: {
    environment: 'node',
    // Co-located *.test.js next to the module it covers must be collected too,
    // otherwise a misplaced suite is silently skipped and the run still reports
    // green. Dependencies and build output stay out.
    include: ['tests/**/*.test.js', 'server/**/*.test.js', 'public/**/*.test.js'],
    exclude: ['**/node_modules/**', '**/dist/**', '**/coverage/**'],
    restoreMocks: true,
  },
});
