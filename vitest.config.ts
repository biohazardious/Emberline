import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

const r = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  resolve: {
    // Resolve workspace packages to source so tests never depend on a prior build.
    alias: [
      { find: /^@emberline\/protocol$/, replacement: r('./packages/protocol/src/index.ts') },
      { find: /^@emberline\/protocol\/i18n\/tr$/, replacement: r('./packages/protocol/src/i18n/tr.ts') },
      { find: /^@emberline\/adapter-sdk$/, replacement: r('./packages/adapter-sdk/src/index.ts') },
      { find: /^@emberline\/adapter-claude$/, replacement: r('./packages/adapter-claude/src/index.ts') },
      {
        find: /^@emberline\/adapter-opencode$/,
        replacement: r('./packages/adapter-opencode/src/index.ts'),
      },
      { find: /^@emberline\/adapter-codex$/, replacement: r('./packages/adapter-codex/src/index.ts') },
      { find: /^@emberline\/ptyd\/client$/, replacement: r('./apps/ptyd/src/client.ts') },
      { find: /^@emberline\/ptyd\/server$/, replacement: r('./apps/ptyd/src/server.ts') },
    ],
  },
  test: {
    include: ['{apps,packages}/*/src/**/*.test.ts', 'scripts/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**', 'workspaces/**'],
    // Web tests run in node too; one that renders into a DOM says `// @vitest-environment happy-dom`.
    environment: 'node',
    pool: 'forks',
    // Node 25 and later have a localStorage of their own, which hides happy-dom's in the web tests.
    execArgv: ['--no-experimental-webstorage'],
    testTimeout: 15_000,
    // Core runs workspace commands in the runner; unit tests run them in-process instead.
    setupFiles: [r('./apps/core/src/test-setup.ts')],
  },
});
