module.exports = require('@backstage/cli-module-eslint/config/factory')(
  __dirname,
  {
    rules: {
      '@backstage/no-mixed-plugin-imports': 'off',
    },
  },
);
