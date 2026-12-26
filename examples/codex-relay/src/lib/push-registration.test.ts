import { beforeEach, expect, it, vi } from "vitest";
import { onNotificationThread } from "./push-notifications";
import { savePushPreferences, watchPushRegistration } from "./push-registration";
import type { NotificationPayload } from "../../native/notifications/Notifications.native";

const settings = { actionRequired: false, turnTerminal: true, includeRemainingUsage: true };
const read = vi.fn(async () => ({ registered: true, preferences: settings }));
const register = vi.fn();
const unregister = vi.fn();
const request = vi.fn(async () => "granted");
const initial = vi.fn<() => Promise<NotificationPayload | null>>();
const stop = vi.fn();
const storage = new Map<string, boolean>();
let rotate: () => Promise<void>;
let tap: (response: NotificationPayload) => void;

vi.mock("./codex-relay-api", () => ({
  getPushNotificationSettings: () => read(),
  registerPushNotifications: (body: unknown) => register(body),
  unregisterPushNotifications: () => unregister(),
}));
vi.mock("./codex-relay-server-url-storage", () => ({
  codexRelayStorage: {
    getBoolean: (key: string) => storage.get(key),
    set: (key: string, value: boolean) => storage.set(key, value),
  },
}));
vi.mock("@bake-native/react", async () => {
  const { mockRegistry } = await import("./mock-native-modules");
  return {
    Platform: { OS: "ios" },
    NativeModuleRegistry: mockRegistry({
      Permissions: { request: () => request() },
      Notifications: {
        onTokenChange(listener: typeof rotate) {
          rotate = listener;
          return stop;
        },
        onResponse(listener: typeof tap) {
          tap = listener;
          return stop;
        },
        getInitialResponse: () => initial(),
      },
    }),
  };
});
const exchange = vi.fn(async () => "ExpoPushToken[initial]");
vi.mock("../../native/notifications/push", () => ({
  createPushNotifications: () => ({ getPushToken: () => exchange() }),
}));

beforeEach(() => {
  storage.clear();
  vi.clearAllMocks();
});

it("renews a paired subscription on rotation without resetting alert preferences", async () => {
  const dispose = watchPushRegistration();
  await vi.waitFor(() => expect(register).toHaveBeenCalledOnce());
  exchange.mockResolvedValueOnce("ExpoPushToken[rotated]");
  await rotate();
  expect(register).toHaveBeenLastCalledWith({
    expoPushToken: "ExpoPushToken[rotated]",
    platform: "ios",
    preferences: settings,
  });
  dispose();
  expect(stop).toHaveBeenCalledOnce();
});

it("disabling alerts during an exchange prevents a late refresh from re-enabling them", async () => {
  const pending = Promise.withResolvers<string>();
  exchange.mockReturnValueOnce(pending.promise);
  const dispose = watchPushRegistration();
  await vi.waitFor(() => expect(exchange).toHaveBeenCalledOnce());
  await savePushPreferences({ ...settings, turnTerminal: false });
  expect(unregister).toHaveBeenCalledOnce();
  pending.resolve("ExpoPushToken[stale]");
  read.mockResolvedValueOnce({ registered: false, preferences: settings });
  await rotate();
  expect(register).not.toHaveBeenCalled();
  expect(exchange).toHaveBeenCalledOnce();
  dispose();
});

it("delivers a cold-start tap and later taps, ignoring missing thread IDs and unmounted listeners", async () => {
  initial.mockResolvedValueOnce({ id: "launch", data: { threadId: "a" } });
  const open = vi.fn();
  const dispose = onNotificationThread(open);
  await vi.waitFor(() => expect(open).toHaveBeenCalledWith("a"));
  tap({ id: "other" });
  tap({ id: "live", data: { threadId: "b" } });
  dispose();
  tap({ id: "late", data: { threadId: "c" } });
  expect(open.mock.calls).toEqual([["a"], ["b"]]);
  expect(stop).toHaveBeenCalledOnce();
});

it("does not navigate back to a launch notification after a more recent tap", async () => {
  const launch = Promise.withResolvers<NotificationPayload>();
  initial.mockReturnValueOnce(launch.promise);
  const open = vi.fn();
  const dispose = onNotificationThread(open);
  tap({ id: "live", data: { threadId: "new" } });
  launch.resolve({ id: "launch", data: { threadId: "old" } });
  await launch.promise;
  expect(open.mock.calls).toEqual([["new"]]);
  dispose();
});
