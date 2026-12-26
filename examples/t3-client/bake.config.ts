import { defineConfig } from 'bake-native';

export default defineConfig({
  renderer: 'react',
  prefetch: false,
  // Only a browser draws a handle for resizing on a text field.
  css: { webOnly: ['resize'] },
  app: { name: 'Thread Desk', appId: 'dev.bakenative.threaddesk' },
  targets: ['web', 'ios', 'mac', 'android', 'windows'],
});
