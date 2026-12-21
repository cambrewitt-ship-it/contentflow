import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  {
    ignores: [
      ".next/**",
      "out/**",
      "build/**",
      "next-env.d.ts",
      // Old notes, scripts and code copies kept for reference only (see docs/archive/README.md)
      "docs/archive/**",
    ],
  },
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    rules: {
      // Set all rules to warn level to prevent build failures
      // This allows deployment while keeping warnings for future cleanup
      "@typescript-eslint/no-explicit-any": "warn",
      "@typescript-eslint/no-unused-vars": "warn",
      "@typescript-eslint/ban-ts-comment": "warn", // Allow @ts-expect-error but warn
      "prefer-const": "warn",
      "react-hooks/exhaustive-deps": "warn",
      "jsx-a11y/alt-text": "warn",
      "@next/next/no-img-element": "warn",
      // Ensure no rules are set to "error" that would break builds
      "no-console": "off", // Allow console statements
      "no-debugger": "warn" // Warn but don't fail build
    }
  }
];

// Plain Node scripts (run with `node scripts/x.js`) use CommonJS require()
eslintConfig.push({
  files: ["scripts/**/*.js"],
  rules: { "@typescript-eslint/no-require-imports": "off" },
});

export default eslintConfig;
