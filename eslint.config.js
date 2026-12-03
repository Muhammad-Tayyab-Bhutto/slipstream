import js from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  { ignores: ['node_modules/**', 'dist/**', '.forge/**', 'coverage/**', 'slipstream/**'] },
  js.configs.recommended,
  {
    files: ['scripts/**/*.mjs'],
    languageOptions: { globals: { URL: 'readonly', console: 'readonly' } },
  },
  ...tseslint.configs.recommended,
  {
    // The engine must stay pure: only relative imports inside src/engine.
    files: ['src/engine/**/*.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!\\.{1,2}/|\\./).*',
              message: 'src/engine may only import relative engine files (no @forge/*, no node:*).',
            },
            {
              regex: '^\\.\\./(?!engine/).*',
              message: 'src/engine must not import from other src folders.',
            },
          ],
        },
      ],
      'no-restricted-globals': ['error', 'process', 'fetch', 'console'],
      'no-restricted-properties': [
        'error',
        { object: 'Date', property: 'now', message: 'Pass `now` as a parameter.' },
        { object: 'Math', property: 'random', message: 'The engine is deterministic.' },
      ],
    },
  },
);
