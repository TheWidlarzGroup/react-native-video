module.exports = {
  root: true,
  extends: ["../../config/.eslintrc.js"],
  // A one-line CommonJS entry point for Expo; no tsconfig includes it as JavaScript.
  ignorePatterns: ['app.plugin.js'],
  parserOptions: {
    tsconfigRootDir: __dirname,
    // tsconfig.test.json covers __tests__/, which the build tsconfigs leave out.
    project: ['./tsconfig.json', './tsconfig.web.json', './tsconfig.test.json'],
  },
};
