import { afterEach, expect, it, vi } from "vitest";
import { setCodexRelayServerUrl, uploadImageAttachments } from "./codex-relay-api";
import { pickImages } from "./image-picker";

const readAsString = vi.hoisted(() => vi.fn());
const chooseImages = vi.hoisted(() => vi.fn());
vi.mock("codex-relay/api-schema", () => import("./api-schema"));
vi.mock("@/lib/kv", () => import("./kv"));
vi.mock("@bake-native/react", async () => {
  const { mockRegistry } = await import("./mock-native-modules");
  return {
    hasNative: (path: string) => path === "BakeDialogs.pickImages",
    NativeModuleRegistry: mockRegistry({ BakeDialogs: { pickImages: chooseImages }, FileSystem: { readAsString } }),
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

it.each([
  ["ios", "file:///tmp/photo.png"],
  ["android", "content://media/images/7"],
])("uploads the selected %s image bytes with the relay session headers", async (target, uri) => {
  vi.stubEnv("BAKE_TARGET", target);
  setCodexRelayServerUrl("http://127.0.0.1:8787");
  readAsString.mockResolvedValueOnce("AP+ACg==");
  const attachments = [{ type: "image", path: "images/photo.png", url: "/images/photo.png" }];
  const send = vi.fn<typeof fetch>(async () => Response.json({ attachments }));
  vi.stubGlobal("fetch", send);
  const uploaded = await uploadImageAttachments([{ uri, name: "photo.png", mimeType: "image/png" }]);

  expect(uploaded.attachments).toEqual(attachments);
  expect(readAsString).toHaveBeenCalledWith(uri, { encoding: "base64" });
  expect(send).toHaveBeenCalledTimes(1);
  const request = new Request(...send.mock.calls[0]);
  expect(request.url).toBe("http://127.0.0.1:8787/v1/attachments/images");
  expect(request.method).toBe("POST");
  expect(request.headers.get("x-codex-relay-client-session-id")).toBeTruthy();
  expect(request.headers.get("content-type")).toMatch(/^multipart\/form-data; boundary=/);
  const file = (await request.formData()).get("images") as File;
  expect(file.name).toBe("photo.png");
  expect(file.type).toBe("image/png");
  expect(await file.bytes()).toEqual(Uint8Array.of(0, 255, 128, 10));
});

it.each(["mac", "windows"])("uses only the bytes returned by the %s system chooser", async (target) => {
  vi.stubEnv("BAKE_TARGET", target);
  setCodexRelayServerUrl("http://127.0.0.1:8787");
  const bytes = Uint8Array.of(137, 80, 78, 71, 0, 255);
  chooseImages.mockResolvedValueOnce([{ bytes, type: "image/png", name: "photo.png", uri: "file:///photo.png" }]);
  const [photo] = await pickImages(2, 4096);
  expect(chooseImages).toHaveBeenCalledWith(2, 4096);
  expect(photo.fileSize).toBe(bytes.length);
  const send = vi.fn<typeof fetch>(async () => Response.json({ attachments: [] }));
  vi.stubGlobal("fetch", send);
  await uploadImageAttachments([{ ...photo, name: photo.fileName }]);
  expect(readAsString).not.toHaveBeenCalled();
  expect(send).toHaveBeenCalledTimes(1);
  const form = await new Request(...send.mock.calls[0]).formData();
  const file = form.get("images") as File;
  expect([file.name, file.type, await file.bytes()]).toEqual(["photo.png", "image/png", bytes]);
});
