module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: [
    // Keeps imports as '@/...' rather than long relative paths.
    ['module-resolver', { root: ['./'], alias: { '@': './src' }, extensions: ['.ts', '.tsx', '.js', '.json'] }],
    // Reanimated's plugin must be listed last.
    'react-native-worklets/plugin',
  ],
}
