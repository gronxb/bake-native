import { defineConfig } from 'bake-native';

export default defineConfig({
  renderer: 'react',
  prefetch: false,
  app: { name: 'Thread Desk', appId: 'dev.bakenative.threaddesk' },
  targets: ['web', 'ios', 'mac', 'android', 'windows'],
});
