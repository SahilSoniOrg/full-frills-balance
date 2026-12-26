process.env.NODE_ENV = 'test';

module.exports = {
  preset: 'jest-expo',
  // Allow large Expo workers to finish process teardown on busy CI hosts.
  // Jest still reports and terminates workers that exceed this grace period.
  workerGracefulExitTimeout: 5000,
  setupFilesAfterEnv: ['./jest.setup.js'],
  transformIgnorePatterns: [
    'node_modules/(?!((jest-)?react-native|@react-native(-community)?)|expo(nent)?|@expo(nent)?/.*|@expo-google-fonts/.*|react-navigation|@react-navigation/.*|@unimodules/.*|unimodules|sentry-expo|@sentry/react-native|native-base|react-native-svg|@nozbe/watermelondb|moti|htmlparser2|entities|domelementtype|domhandler|domutils|dom-serializer|@shopify/flash-list)',
  ],
  testMatch: ['**/?(*.)+(spec|test).[jt]s?(x)'],
  testPathIgnorePatterns: [
    '/node_modules/',
    '/e2e/',
    '/.worktrees/',
    '/.claude/',
    '<rootDir>/artifacts/',
  ],
  collectCoverage: false,
  collectCoverageFrom: ['src/**/*.{ts,tsx}'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json', 'node'],
  moduleNameMapper: {
    '^lucide-react-native/icons/(.*)$':
      '<rootDir>/node_modules/lucide-react-native/dist/cjs/icons/$1.js',
    '^@/src/data/database/adapter$': '<rootDir>/src/data/database/adapter.ts',
    idGenerator$: '<rootDir>/src/utils/idGenerator.ts',
    '^@/src/(.*)$': '<rootDir>/src/$1',
  },
  setupFiles: ['<rootDir>/jest.platform-mock.js'],
  coverageThreshold: {
    './src/domain/accounting/BalanceEffects.ts': {
      branches: 80,
      statements: 90,
    },
    './src/services/accounting/JournalValidation.ts': {
      branches: 99,
      statements: 99,
    },
    './src/services/accounting/accountingHelpers.ts': {
      branches: 83,
      statements: 99,
    },
    './src/services/accounting/journalPresenter.ts': {
      branches: 81,
      statements: 93,
    },
    './src/services/accounting/JournalCalculator.ts': {
      branches: 38,
      statements: 45,
    },
    './src/domain/money/money.ts': {
      branches: 27,
      statements: 79,
    },
  },
};
