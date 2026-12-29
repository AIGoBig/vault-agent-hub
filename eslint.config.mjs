import { defineConfig } from "eslint/config";
import tseslint from "typescript-eslint";
import obsidianmd from "eslint-plugin-obsidianmd";

export default defineConfig([
  {
    ignores: [
      "node_modules/**",
      "main.js",
      "*.mjs",
      "scripts/**",
      "companion/**",
      "coverage/**",
    ],
  },
  ...obsidianmd.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        project: "./tsconfig.json",
        sourceType: "module",
      },
    },
    rules: {
      "obsidianmd/prefer-active-doc": "warn",
    },
  },
  {
    // Path B dual support: minAppVersion is 1.8.0 (< 1.13.0), so display() is
    // retained alongside getSettingDefinitions() for older Obsidian versions.
    files: ["src/settings/settings-tab.ts"],
    rules: {
      "@typescript-eslint/no-deprecated": "off",
    },
  },
  {
    // Unit tests run in Node.js via node:test and are never bundled into main.js.
    files: ["tests/**/*.ts"],
    rules: {
      "obsidianmd/no-nodejs-modules": "off",
    },
  },
]);
