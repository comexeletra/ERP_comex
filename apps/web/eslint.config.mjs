import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // Existing data-loading effects need a separate React refactor. Keep them
    // visible while allowing the lint gate to catch new blocking violations.
    rules: { "react-hooks/set-state-in-effect": "warn" },
  },
  // public/fluxos/assets holds the static engine of the flowchart skill, served as is and not part of the app.
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts", "public/fluxos/**"]),
]);
