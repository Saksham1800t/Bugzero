import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["apps/**/src/**/*.test.ts", "packages/**/src/**/*.test.ts", "bench/src/**/*.test.ts", "scripts/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    coverage: {
      provider: "v8",
      // The source that ships, including files no test imports. Not tests, test fakes or the benchmark.
      include: ["apps/*/src/**/*.ts", "packages/*/src/**/*.ts"],
      exclude: ["**/*.test.ts", "**/*.d.ts", "**/fake-*.ts", "**/validate-*.ts", "**/provider-contract.ts"],
      reporter: ["text", "json-summary"],
      // A few points under what was measured (about 89% of lines), so small differences between systems don't fail
      // a run but a real drop does. Raise them as coverage rises.
      thresholds: { statements: 86, branches: 85, functions: 88, lines: 86 },
    },
  },
});
