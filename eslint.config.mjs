import globals from "globals";

export default [
  {
    ignores: [
      "node_modules/**",
      "dist/**",
      "test-results/**",
      "playwright-report/**",
      "pos/vendor/**",
      "maniac-foto-*/**",
    ],
  },
  {
    files: [
      "pos/**/*.{js,mjs}",
      "web/**/*.{js,mjs}",
      "shared/**/*.mjs",
      "web/script.js",
      "pos/pemeliharaan/pos-recovery.mjs",
      "api/**/*.js",
    ],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: globals.browser,
    },
    rules: {
      "no-undef": "error",
      "no-dupe-args": "error",
      "no-dupe-keys": "error",
      "no-dupe-else-if": "error",
      "no-redeclare": "error",
      "no-duplicate-imports": "error",
      "no-duplicate-case": "error",
      "no-unreachable": "error",
      "no-func-assign": "error",
      "no-import-assign": "error",
      "no-const-assign": "error",
      "no-cond-assign": ["error", "except-parens"],
      "valid-typeof": "error",
      "constructor-super": "error",
      "no-unsafe-optional-chaining": "error",
      "no-unused-vars": [
        "error",
        { args: "none", caughtErrors: "none", ignoreRestSiblings: true },
      ],
    },
  },
  {
    files: ["api/**/*.js", "pos/server/**/*.js"],
    languageOptions: { sourceType: "commonjs", globals: globals.node },
  },
  { files: ["web/menu/logic.js"], languageOptions: { globals: globals.commonjs } },
];
