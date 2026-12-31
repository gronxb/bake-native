// The scenario "registry-modules" writes files. On a desktop it first checks that the folders are the app's own.
import { expect, test } from 'vitest';
import config from './bake.config.ts';
import reactConfig from './react/bake.config.ts';
import { APP_ID, folderProblem } from './src/app-folders.ts';

const own = {
  macos: {
    documentDirectory: `file:///Users/someone/Library/Application%20Support/${APP_ID}/Documents/`,
    cacheDirectory: `file:///Users/someone/Library/Caches/${APP_ID}/`,
    tempDirectory: `file:///var/folders/xy/T/${APP_ID}/`,
  },
  windows: {
    documentDirectory: `file:///C:/Users/someone/AppData/Local/BakeNative/apps/${APP_ID}/Documents/`,
    cacheDirectory: `file:///C:/Users/someone/AppData/Local/BakeNative/apps/${APP_ID}/Cache/`,
    tempDirectory: `file:///C:/Users/someone/AppData/Local/Temp/BakeNative/${APP_ID}/`,
  },
};
const before = {
  macos: ['file:///Users/someone/Documents/', 'file:///Users/someone/Library/Caches/', 'file:///var/folders/xy/T/'],
  windows: ['Documents', 'Cache'].map((name) => `file:///C:/Users/someone/AppData/Local/BakeNative/${name}/`),
};

test('both apps are built with the id that the check looks for', () => {
  for (const { app } of [config, reactConfig]) {
    expect(app?.mac?.appId).toBe(APP_ID);
    expect(app?.windows?.appId).toBe(APP_ID);
  }
});

test('the check passes for the folders of the app and stops for each other one', () => {
  for (const os of ['macos', 'windows'] as const) {
    expect(folderProblem(os, own[os])).toBeNull();
    for (const name of Object.keys(own[os]))
      for (const wrong of [...before[os], `file:///C:/${APP_ID}-other/`, `file:///${APP_ID}`, '', undefined])
        expect(folderProblem(os, { ...own[os], [name]: wrong }), `${os} ${name} ${wrong}`).toContain(name);
  }
});

test('iOS and Android have a container, without the id in its path', () => {
  for (const os of ['ios', 'android', 'web'])
    expect(folderProblem(os, { documentDirectory: 'file:///data/user/0/app/files/' })).toBeNull();
});
