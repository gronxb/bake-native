import { Script, type Context } from 'node:vm';

// Hermes provides these before any chunk runs. Keep constructors, errors and byte arrays
// local to each VM so app code can check instanceof and mutate prototypes in isolation.
const codecs = new Script(
  `
  ((Encoder, Decoder) => {
    const Bytes = Uint8Array;
    const text = value => {
      if (typeof value === 'symbol') throw new TypeError('Cannot convert a Symbol value to a string');
      return String(value);
    };
    class TextEncoder {
      #encoder = new Encoder();
      get encoding() { return this.#encoder.encoding; }
      encode(value = '') { return new Bytes(this.#encoder.encode(text(value))); }
      encodeInto(value, destination) {
        if (!(destination instanceof Bytes)) throw new TypeError('Expected a Uint8Array');
        const source = text(value);
        try {
          const { read, written } = this.#encoder.encodeInto(source, destination);
          return { read, written };
        } catch (error) {
          throw new TypeError(error.message);
        }
      }
    }
    class TextDecoder {
      #decoder;
      constructor(label, options) {
        const encoding = label === undefined ? 'utf-8' : text(label);
        const flags = { fatal: !!options?.fatal, ignoreBOM: !!options?.ignoreBOM };
        try { this.#decoder = new Decoder(encoding, flags); }
        catch (error) {
          if (error.name === 'RangeError') throw new RangeError(error.message);
          throw new TypeError(error.message);
        }
      }
      get encoding() { return this.#decoder.encoding; }
      get fatal() { return this.#decoder.fatal; }
      get ignoreBOM() { return this.#decoder.ignoreBOM; }
      decode(input, options) {
        const stream = !!options?.stream;
        try { return this.#decoder.decode(input, { stream }); }
        catch (error) { throw new TypeError(error.message); }
      }
    }
    for (const value of [TextEncoder, TextDecoder]) {
      Object.defineProperty(globalThis, value.name, { value, writable: true, configurable: true });
    }
  })
`,
  { filename: 'vm-encoding.js' },
);

export function installVmEncoding(context: Context) {
  codecs.runInContext(context)(TextEncoder, TextDecoder);
}
