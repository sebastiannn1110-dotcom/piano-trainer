import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  globalIgnores([
    ".tools/**",
    ".local/**",
    ".next/**",
    ".next-e2e-dev/**",
    ".next-audio-e2e/**",
    ".next-live-validation/**",
    "test-results-audio/**",
    ".next-local-3897/**",
    "out/**",
    "coverage/**",
    "playwright-report/**",
    "test-results/**",
    "next-env.d.ts",
  ]),
]);
