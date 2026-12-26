import { defineConfig } from 'bake-native';

export default defineConfig({
  app: {
    // The hosts that run this screen on a phone, as without this config.
    ios: { appId: 'com.bakenative.examples.brownfield' },
    android: { appId: 'com.bakenative.example' },
    // A desktop has no container for an app: the folders of this one have its id (src/app-folders.ts).
    mac: { appId: 'com.bakenative.tests.registrymodules' },
    windows: { appId: 'com.bakenative.tests.registrymodules' },
  },
  targets: ['web', 'ios', 'mac', 'android', 'windows'],
  permissions: {
    camera: 'Verify camera and activity-result modules in BakeNative.',
    photos: 'Verify photo picker and permissions modules in BakeNative.',
    microphone: 'Verify audio recording in BakeNative.',
    location: 'Verify location module in BakeNative.',
    locationAlways: 'Verify background location permission in BakeNative.',
    notifications: 'Verify local and push notifications in BakeNative.',
    biometrics: 'Verify biometric authentication in BakeNative.',
  },
});
