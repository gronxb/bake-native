import { defineConfig } from 'bake-native';

export default defineConfig({
  app: { appId: 'com.bakenative.tests.registrymodules' },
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
