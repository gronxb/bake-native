import { defineConfig } from 'bake-native';

export default defineConfig({
  renderer: 'react',
  targets: ['web', 'ios', 'mac', 'android', 'windows'],
  app: { name: 'Streaming Chat', appId: 'com.bakenative.chat.react', desktop: { window: { titleBar: 'overlay' } } },
});
