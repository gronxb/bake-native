import { defineConfig } from 'bake-native';

export default defineConfig({
  renderer: 'octane',
  targets: ['web', 'ios', 'mac', 'android', 'windows'],
  app: { name: 'Streaming Chat', appId: 'com.bakenative.chat.octane', desktop: { window: { titleBar: 'overlay' } } },
});
