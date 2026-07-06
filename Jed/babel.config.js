/** @type {import('react-native-worklets/plugin').PluginOptions} */
const workletsPluginOptions = {
  bundleMode: true,
  strictGlobal: true,
}
module.exports = {
  presets: ['module:@react-native/babel-preset'],
  plugins: [
    'babel-plugin-react-compiler',
    // Must stay the LAST plugin in this list (worklets requirement).
    // If the worklet runtime ever crashes at bootstrap again
    // ("initializeNetworking: Cannot read property 'set' of undefined"),
    // the bisect levers are: (1) reanimated/worklets version pair,
    // (2) dropping bundleMode/strictGlobal to classic mode.
    ['react-native-worklets/plugin', workletsPluginOptions]
  ]
};
