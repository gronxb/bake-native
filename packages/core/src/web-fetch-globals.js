/**
 * Defines a global of `fetch()` on the object, unless the object has a value there. Each name stands in the text, also
 * where it is defined: with a name in a variable, the build could not tell which globals this file reads or replaces,
 * and `bake dev` would include every group. `fetch` is only asked with `in`, because a read of it would ask the host
 * app for binary `fetch()`.
 */
export function defineMissing(g) {
  const put = (name, value) => {
    Object.defineProperty(g, name, { value, writable: true, configurable: true, enumerable: false });
  };
  return (name, value) => {
    switch (name) {
      case 'TextEncoder':
        return g.TextEncoder === undefined && put('TextEncoder', value);
      case 'TextDecoder':
        return g.TextDecoder === undefined && put('TextDecoder', value);
      case 'Blob':
        return g.Blob === undefined && put('Blob', value);
      case 'File':
        return g.File === undefined && put('File', value);
      case 'FormData':
        return g.FormData === undefined && put('FormData', value);
      case 'FileReader':
        return g.FileReader === undefined && put('FileReader', value);
      case 'Headers':
        return g.Headers === undefined && put('Headers', value);
      case 'Request':
        return g.Request === undefined && put('Request', value);
      case 'Response':
        return g.Response === undefined && put('Response', value);
      case 'fetch':
        return !('fetch' in g) && put('fetch', value);
    }
    throw new TypeError(`fetch() has no global of the name ${name}`);
  };
}
