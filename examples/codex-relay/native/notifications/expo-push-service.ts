import type { PushServiceAdapter } from './push';

export function ExpoPushServiceAdapter({ projectId }: { projectId: string }): PushServiceAdapter {
  if (typeof projectId !== 'string' || !projectId.trim()) throw new Error('Expo push requires a project ID.');
  return {
    async getPushToken(device) {
      const response = await fetch('https://exp.host/--/api/v2/push/getExpoPushToken', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: device.transport,
          deviceId: device.installationId.toLowerCase(),
          development: device.development,
          appId: device.appId,
          deviceToken: device.data,
          projectId,
        }),
      });
      if (!response.ok) throw new Error(`Expo push registration failed (${response.status}).`);
      const result = await response.json();
      const token = result?.data?.expoPushToken;
      if (typeof token !== 'string' || !/^(?:Expo|Exponent)PushToken\[[^\]\r\n]{1,512}\]$/.test(token)) {
        throw new Error('Invalid Expo push token.');
      }
      return token;
    },
  };
}
