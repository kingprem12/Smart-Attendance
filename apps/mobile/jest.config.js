/**
 * The stock React Native preset does not transform the ESM-only packages this
 * app depends on (react-redux, RTK Query, React Navigation), so every suite
 * that touched the store failed to parse. They are listed as exceptions to
 * the default "ignore node_modules" rule.
 */
module.exports = {
  preset: '@react-native/jest-preset',
  setupFilesAfterEnv: ['<rootDir>/jest.setup.js'],
  moduleNameMapper: {
    '^@/(.*)$': '<rootDir>/src/$1',
  },
  transformIgnorePatterns: [
    'node_modules/(?!(' +
      [
        '@react-native',
        'react-native',
        '@react-navigation',
        'react-redux',
        '@reduxjs/toolkit',
        'redux',
        'immer',
        'reselect',
        'react-native-keychain',
        'react-native-permissions',
        'react-native-geolocation-service',
        'react-native-safe-area-context',
        'react-native-screens',
        'react-native-gesture-handler',
        'react-native-reanimated',
        'react-native-worklets',
        // Ship ESM that the stock preset does not transform. Added when the
        // charts and icon set went in; without them every suite that renders
        // a screen fails to parse.
        'lucide-react-native',
        'react-native-svg',
        'react-native-gifted-charts',
        'gifted-charts-core',
        'react-native-linear-gradient',
        '@react-native-documents',
        '@react-native-firebase',
      ].join('|') +
      ')/)',
  ],
}
