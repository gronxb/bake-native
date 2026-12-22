// app.mjs <app folder> <min sdk>: makes the dex check's app startable and signed with the debug key.
import fs from 'node:fs';
const [, , app, min] = process.argv;
const edit = (file, from, to) => {
  const s = fs.readFileSync(`${app}/${file}`, 'utf8');
  if (s.split(from).length !== 2) throw new Error(`not once in ${file}: ${from}`);
  fs.writeFileSync(`${app}/${file}`, s.replace(from, () => to));
};
edit('build.gradle.kts', 'minSdk = 28', `minSdk = ${min}`);
edit('build.gradle.kts', 'isMinifyEnabled = true', 'isMinifyEnabled = true; signingConfig = signingConfigs.getByName("debug")');
edit('src/main/AndroidManifest.xml', 'android:name=".MainActivity" android:exported="true" />', 'android:name=".MainActivity" android:exported="true"><intent-filter><action android:name="android.intent.action.MAIN" /><category android:name="android.intent.category.LAUNCHER" /></intent-filter></activity>');
