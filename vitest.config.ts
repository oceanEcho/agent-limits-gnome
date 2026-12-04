import { defineConfig } from 'vitest/config';

export default defineConfig({
    test: {
        include: ['tests/*.test.ts'],
        coverage: {
            provider: 'v8',
            // Code that runs under Node; GJS code is covered by tests/gjs and tests/shell.
            include: ['src/core/**', 'src/providers/**'],
            reporter: ['text-summary', 'text'],
            thresholds: { lines: 85, branches: 75 },
        },
    },
});
