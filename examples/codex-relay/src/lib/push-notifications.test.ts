import { afterEach, expect, it, vi } from "vitest";
import { createPushNotifications } from "../../native/notifications/push";
import { ExpoPushServiceAdapter } from "../../native/notifications/expo-push-service";
import { RegisterPushNotificationRequestSchema } from "./api-schema";

const device = {
  transport: "apns",
  data: "ab".repeat(32),
  installationId: "ABC-123",
  appId: "com.gronstudio.codexrelay",
  development: true,
};
const getDevicePushToken = vi.fn(async () => device);
vi.mock("@bake-native/core", async () => {
  const { mockRegistry } = await import("./mock-native-modules");
  return {
    NativeModuleRegistry: mockRegistry({ Notifications: { getDevicePushToken: () => getDevicePushToken() } }),
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("allows a different provider to use the device token without contacting Expo", async () => {
  const push = createPushNotifications({
    provider: {
      async getPushToken(token) {
        return token.data;
      },
    },
  });
  await expect(push.getPushToken()).resolves.toBe(device.data);
});

it.each(["ios", "android"] as const)(
  "registers %s devices with Expo and returns a Relay-compatible token",
  async (platform) => {
    const ios = platform === "ios";
    getDevicePushToken.mockResolvedValueOnce({
      ...device,
      transport: ios ? "apns" : "fcm",
      development: ios,
    });
    const request = vi.fn<typeof fetch>(async () =>
      Response.json({ data: { expoPushToken: "ExponentPushToken[relay]" } }),
    );
    vi.stubGlobal("fetch", request);
    const push = createPushNotifications({
      provider: ExpoPushServiceAdapter({ projectId: "project" }),
    });
    const token = await push.getPushToken();
    expect(request).toHaveBeenCalledWith("https://exp.host/--/api/v2/push/getExpoPushToken", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: expect.any(String),
    });
    expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toEqual({
      type: ios ? "apns" : "fcm",
      deviceId: "abc-123",
      development: ios,
      appId: device.appId,
      deviceToken: device.data,
      projectId: "project",
    });
    expect(
      RegisterPushNotificationRequestSchema.parse({
        platform,
        expoPushToken: token,
        preferences: { turnTerminal: true, actionRequired: false },
      }).expoPushToken,
    ).toBe("ExponentPushToken[relay]");
  },
);

it("rejects failed exchanges and never passes a raw token through as an Expo subscription", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(Response.json({ data: { expoPushToken: device.data } })),
  );
  const push = createPushNotifications({
    provider: ExpoPushServiceAdapter({ projectId: "project" }),
  });
  await expect(push.getPushToken()).rejects.toThrow("503");
  await expect(push.getPushToken()).rejects.toThrow(/invalid/i);
});
