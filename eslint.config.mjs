import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    // Build output, installed packages, and the broken sample projects (they are broken on purpose).
    ignores: ["**/dist/**", "**/node_modules/**", "**/coverage/**", "bench/fixtures/**", "docs/**"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: globals.node },
    rules: {
      // Reported, not failing: the source still has a number of `any`s (mostly in caught errors and in what
      // JSON.parse gives back) that are being replaced with real types a few at a time.
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
  {
    // The website's script runs in the visitor's browser, not in Node.
    files: ["site/assets/*.js"],
    languageOptions: { globals: globals.browser },
  },
  {
    // Tests and the fake services they run against are written quickly around loose shapes.
    files: ["**/*.test.ts", "**/fake-*.ts", "**/validate-*.ts"],
    rules: { "@typescript-eslint/no-explicit-any": "off" },
  }
);
