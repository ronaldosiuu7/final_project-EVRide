import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';

// Minimal flat config: the point is `no-undef` as an error (the automated
// guard that would have caught the undefined `allVehicles` reference that
// crashed the customer overview). Full style linting stays out of scope.
export default [
  {
    files: ['src/**/*.{js,jsx}'],
    plugins: {
      'react-hooks': reactHooks,
    },
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
      globals: {
        ...globals.browser,
        ...(globals.vitest ?? {}),
      },
    },
    rules: {
      'no-undef': 'error',
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',
    },
  },
];
