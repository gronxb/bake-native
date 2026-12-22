// node log.mjs <checkout>   adds one log line per keyboard event the app gets. Works on 31b367050 and on PR A.
import fs from 'node:fs';
const file = `${process.argv[2]}/native/android/bakenative/src/main/kotlin/com/bakenative/BakeRootInputAndIme.kt`;
const s = fs.readFileSync(file, 'utf8');
const anchor = '    val visible = overlapPx > 0 || imeBottomInsetPx > 0 || (phase == 2 && targetOverlapPx > 0)\n';
if (s.split(anchor).length !== 2) throw new Error('anchor not found once');
fs.writeFileSync(file, s.replace(anchor, () => anchor +
  '    android.util.Log.i("BakeIme", "$state overlap=$overlapPx target=$targetOverlapPx ime=$imeBottomInsetPx progress=$progress duration=$durationMs visible=$visible")\n'));
