import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "packages/content/data/**",
      "**/*.sqlite",
      "**/__fixtures__/**",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        {
          argsIgnorePattern: "^_",
          varsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
        },
      ],
    },
  },
  {
    files: ["**/*.activity.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        { selector: "CallExpression[callee.object.name='Math'][callee.property.name='random']", message: "activity code must not use Math.random" },
        { selector: "Identifier[name='Date']", message: "activity code must not use Date" },
        { selector: "CallExpression[callee.name='setTimeout']", message: "activity code must not use timers" },
        { selector: "CallExpression[callee.name='setInterval']", message: "activity code must not use timers" },
        { selector: "Program > VariableDeclaration[kind='let']", message: "activity code must not use module-level let" },
        { selector: "Program > VariableDeclaration[kind='var']", message: "activity code must not use module-level mutable state" },
      ],
      "no-restricted-imports": [
        "error",
        {
          paths: [
            { name: "bun:sqlite", message: "activity code is pure" },
            { name: "node:fs", message: "activity code is pure" },
            { name: "fs", message: "activity code is pure" },
            { name: "path", message: "activity code is pure" },
            { name: "os", message: "activity code is pure" },
            { name: "child_process", message: "activity code is pure" },
            { name: "@gm-engine/store", message: "activity code must not import the store" },
            { name: "@gm-engine/server", message: "activity code must not import the server" },
          ],
          patterns: [
            { group: ["bun:*", "node:*"], message: "activity code is pure" },
            { group: ["**/store/**", "**/server/**"], message: "activity code must not import the store or server" },
            { group: ["**/state.ts", "**/draft.ts"], message: "activity code must not access WorldState mutators" },
          ],
        },
      ],
    },
  },
);
