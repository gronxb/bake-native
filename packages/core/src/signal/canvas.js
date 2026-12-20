import { CUSTOM_TYPE } from './tags.js';
import { createDevice } from './gpu-device.js';
import { requireGpu } from './gpu-pass.js';

export function installCanvas(g, session) {
  g.__bakeBufferUsage = {
    MAP_READ: 1,
    MAP_WRITE: 2,
    COPY_SRC: 4,
    COPY_DST: 8,
    INDEX: 16,
    VERTEX: 32,
    UNIFORM: 64,
    STORAGE: 128,
    INDIRECT: 256,
    QUERY_RESOLVE: 512,
  };
  g.__bakeTextureUsage = { COPY_SRC: 1, COPY_DST: 2, TEXTURE_BINDING: 4, STORAGE_BINDING: 8, RENDER_ATTACHMENT: 16 };
  g.__bakeShaderStage = { VERTEX: 1, FRAGMENT: 2, COMPUTE: 4 };
  g.__bakeMapMode = { READ: 1, WRITE: 2 };
  const gpu = {
    getPreferredCanvasFormat: () => 'rgba8unorm',
    async requestAdapter() {
      let send = g.__bn.gpu?.();
      if (!send) return null;
      return {
        features: new Set(),
        async requestDevice(options = {}) {
          requireGpu(
            send && !options.requiredFeatures?.length && !Object.keys(options.requiredLimits ?? {}).length,
            'adapter unavailable or requirements unsupported',
          );
          const device = createDevice(send);
          send = null;
          return device;
        },
      };
    },
  };
  g.__bakeGPU = gpu;
  g.navigator = { gpu };
  g.self = g;
  return (el) => {
    const rec = session.nodes.get(el.id);
    if (rec?.customTypeId !== CUSTOM_TYPE.Canvas) return;
    let config = null,
      texture = null;
    function reset() {
      texture?.destroy();
      texture = null;
    }
    for (const [name, fallback] of [
      ['width', 300],
      ['height', 150],
    ]) {
      let value;
      Object.defineProperty(el, name, {
        get() {
          return value ?? Number(rec.props?.[name] ?? fallback);
        },
        set(next) {
          value = Number(next);
          reset();
        },
      });
    }
    const context = {
      canvas: el,
      configure(c) {
        requireGpu(c.format === 'rgba8unorm' && c.device, 'expected an rgba8unorm canvas');
        reset();
        config = c;
      },
      unconfigure() {
        reset();
        config = null;
      },
      getCurrentTexture() {
        requireGpu(config, 'canvas not configured');
        if (texture && (texture.width !== el.width || texture.height !== el.height)) reset();
        if (!texture) {
          texture = config.device.createTexture({
            size: [el.width, el.height],
            format: config.format,
            usage: (config.usage ?? 16) | 1,
          });
          texture.target = {
            texture,
            node: () => session.getHandle(el.id),
            commit: () => session.scheduleDirectCommit(),
          };
        }
        return texture;
      },
    };
    el.getContext = (kind) => (kind === 'webgpu' ? context : null);
  };
}
