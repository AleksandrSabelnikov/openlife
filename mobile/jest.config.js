module.exports = {
  projects: [
    {
      preset: 'jest-expo/ios',
      testMatch: ['**/__tests__/**/*.test.[jt]s?(x)', '!**/integration.test.ts'],
    },
    {
      displayName: 'api',
      testEnvironment: 'node',
      testMatch: ['**/__tests__/integration.test.ts'],
      // Node 22 supplies fetch; don't load the iOS preset's native network mocks.
      transform: { '^.+\\.ts$': ['babel-jest', { presets: ['@babel/preset-typescript'] }] },
    },
  ],
}
