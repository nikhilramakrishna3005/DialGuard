import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    // The policy engine is pure: no I/O, no app code and no system clock.
    files: ["src/engine/**"],
    rules: {
      "no-restricted-imports": [
        "error",
        { patterns: [{ regex: "^(?!\\./|luxon$|zod$)", message: "The engine may only import luxon, zod and its own files." }] },
      ],
      "no-restricted-globals": ["error", "fetch", "process", "crypto", "performance"],
      "no-restricted-syntax": [
        "error",
        { selector: "MemberExpression[object.name='Date']", message: "Time comes from effectiveAt." },
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: "Time comes from effectiveAt." },
        { selector: "MemberExpression[object.name='DateTime'][property.name=/^(now|local|utc)$/]", message: "Time comes from effectiveAt." },
        { selector: "MemberExpression[object.name='Math'][property.name='random']", message: "The engine is deterministic." },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
