// SecureStorage on the web: browsers have no secure store a page can use for secrets
// (localStorage and IndexedDB are readable by any script on the origin). Every member rejects
// (getItemSync throws) with E_UNAVAILABLE; keep secrets on the server, in httpOnly cookies.
// Spec: SecureStorage.native.ts.
import { registerWebModule } from '@bake-native/core';
import type { SecureStorage } from './SecureStorage.native';

const unavailable = (member: string) =>
  Object.assign(new Error(`SecureStorage.${member}: the web has no secure store (keep secrets on the server, in httpOnly cookies)`), { code: 'E_UNAVAILABLE' });

const web: SecureStorage = {
  async getItem() { throw unavailable('getItem'); },
  getItemSync() { throw unavailable('getItemSync'); },
  async setItem() { throw unavailable('setItem'); },
  async deleteItem() { throw unavailable('deleteItem'); },
};

registerWebModule('SecureStorage', web);
