import { Pressable, Text, View } from '@bake-native/react';
import { useState } from 'react';
import { ArrangementView, Primary, Secondary, useArrangementLayout, useSystemLayout } from '../native/arrangement-view';
import { useHinge } from '../native/hinge';

function Counter() {
  const [count, setCount] = useState(0);
  const layout = useArrangementLayout();
  const system = useSystemLayout();
  const hinge = useHinge();
  return (<View style={{ backgroundColor: '#dbeafe', padding: 10, height: '100%' }}>
    <Pressable className="btn fold-btn" testID="fold-count" onPress={() => setCount(n => n + 1)}>{'Count ' + count}</Pressable>
    <Text role="paragraph" style={{ color: '#142345', fontSize: 14 }} testID="fold-axis">{layout?.hingeSplit ? 'Fold ' + layout.axis : layout?.isOverlapping ? 'Overlay' : layout?.axis ?? 'Single'}</Text>
    <Text role="paragraph" style={{ color: '#142345', fontSize: 14 }} testID="fold-state">{(hinge ? Math.round(hinge.angle) + '° ' + hinge.status : 'No angle') + ' · ' + (system?.folds.length ?? 0) + ' folds'}</Text>
  </View>);
}

export function FoldDemo() {
  const [open, setOpen] = useState(false);
  const [overlay, setOverlay] = useState(true);
  const [preview, setPreview] = useState(false);
  const split = () => {
    setPreview(false);
    setOverlay(false);
  };
  return (<View>
    <Pressable className="btn fold-btn" testID="fold-demo" onPress={() => setOpen(value => !value)}>{open ? 'Close panes' : 'Try foldable panes'}</Pressable>
    {open && (<>
      <Pressable className="btn fold-btn" testID="fold-mode" onPress={() => overlay ? split() : setOverlay(true)}>{overlay ? 'Use split' : 'Use overlay'}</Pressable>
      {overlay && (<Pressable className="btn fold-btn" testID="fold-switch" onPress={() => setPreview(value => !value)}>{preview ? 'Show editor' : 'Show preview'}</Pressable>)}
      <ArrangementView arrangement={overlay ? 'overlay' : 'split'} axes="both" style={{ width: '100%', height: 190 }}>
        <Primary hidden={preview}><Counter /></Primary>
        <Secondary>
          <View testID="fold-preview" style={{ backgroundColor: '#ccfbf1', padding: 10, height: '100%' }}>
            {preview ? <Pressable className="btn fold-btn" testID="fold-restore" onPress={split}>Back to split</Pressable> : <Text style={{ color: '#134e4a', fontSize: 14 }}>Preview</Text>}
          </View>
        </Secondary>
      </ArrangementView>
    </>)}
  </View>);
}
