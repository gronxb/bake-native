import { defineConfig } from 'bake-native';

export default defineConfig({
  renderer: 'react',
  targets: ['ios', 'android', 'mac', 'windows', 'web'],
  reactNativeCompat: true,
});
