import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Collect only the tests/ tree, so other copies of the project under this folder
    // (for example git worktrees) are never picked up.
    include: ['tests/**/*.{test,spec}.ts'],
    // passWithNoTests stays at its default (false): a run that finds no tests must fail.
  },
});
