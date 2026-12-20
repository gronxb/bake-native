import { isAbsolute, relative } from 'node:path';

export function isAppSource(root: string, id: string) {
  if (id.startsWith('\0') || /\.web\.[^.]+$/.test(id)) return false;
  const file = relative(root, id).replaceAll('\\', '/');
  return !isAbsolute(file) && !/^(?:\.\.\/|\.bake\/|native\/views\/generated\/)|(?:^|\/)node_modules\//.test(file);
}
