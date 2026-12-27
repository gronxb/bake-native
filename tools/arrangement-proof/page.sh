#!/bin/bash
# page.sh <clone>: the same edit in both builds. The page of the module test app becomes its ArrangementView part alone, the
# way FoldDemo has it, without the hinge. So no native module is imported (the host has none here), and no text on the
# page depends on the address or the machine.
set -eu; cd "$1/tests/registry-modules"
cat > src/App.tsrx <<'X'
import { View } from '@bake-native/octane';
import { FoldDemo } from './FoldDemo.tsrx';

export function App() @{
  <View style={{ padding: 16, backgroundColor: '#ffffff' }}><FoldDemo /></View>
}
X
cat > react/src/App.tsx <<'X'
import { View } from '@bake-native/react';
import './styles.css';
import { FoldDemo } from './FoldDemo';

export default function App() {
  return (
    <View style={{ padding: 16, backgroundColor: '#ffffff' }}>
      <FoldDemo />
    </View>
  );
}
X
for f in src/FoldDemo.tsrx react/src/FoldDemo.tsx; do
  perl -pi -e "s/^import \\{ useHinge \\} from .*/const useHinge = () => null;/" $f
  [ "$(grep -c "^const useHinge = () => null;" $f)" = 1 ] || { echo "STOP: $f still imports the hinge"; exit 1; }
done
git diff --stat -- .
