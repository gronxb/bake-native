import { Pressable, Text, View } from '@bake-native/octane';
import { useState } from 'octane';
import { ArrangementView, Primary, Secondary, useArrangementLayout, useSystemLayout } from '../native/arrangement-view/index.tsrx';
import { useHinge } from '../native/hinge/index.tsrx';

function Counter() @{
  const [count, setCount] = useState(0);
  const layout = useArrangementLayout();
  const system = useSystemLayout();
  const hinge = useHinge();
  <View style={{ backgroundColor: '#dbeafe', padding: 10, height: '100%' }}>
    <style>
      .btn { align-self: flex-start; align-items: center; justify-content: center; padding: 6px 10px; border: 1px solid #94a3b8; border-radius: 6px; background-color: #ffffff; color: #0f172a; font-size: 13px; }
    </style>
    <Pressable class="btn" testID="fold-count" onPress={() => setCount(n => n + 1)}>{'Count ' + count}</Pressable>
    <Text accessibilityRole="paragraph" style={{ color: '#142345' }} testID="fold-axis">{layout?.hingeSplit ? 'Fold ' + layout.axis : layout?.isOverlapping ? 'Overlay' : layout?.axis ?? 'Single'}</Text>
    <Text accessibilityRole="paragraph" style={{ color: '#142345' }} testID="fold-state">{(hinge ? Math.round(hinge.angle) + '° ' + hinge.status : 'No angle') + ' · ' + (system?.folds.length ?? 0) + ' folds'}</Text>
  </View>
}

export function FoldDemo() @{
  const [open, setOpen] = useState(false);
  const [overlay, setOverlay] = useState(true);
  const [preview, setPreview] = useState(false);
  const split = () => {
    setPreview(false);
    setOverlay(false);
  };
  <>
    <style>
      .fold-btn {
        align-self: flex-start;
        padding: 4px 12px;
        border: 1px solid rgba(127, 127, 127, 0.32);
        border-radius: 6px;
        background-color: rgba(127, 127, 127, 0.16);
        font-size: 14px;
        align-items: center;
        justify-content: center;
      }
    </style>
    <View>
      <Pressable class="fold-btn" testID="fold-demo" onPress={() => setOpen(value => !value)}>{open ? 'Close panes' : 'Try foldable panes'}</Pressable>
      @if (open) { <>
        <Pressable class="fold-btn" testID="fold-mode" onPress={() => overlay ? split() : setOverlay(true)}>{overlay ? 'Use split' : 'Use overlay'}</Pressable>
        @if (overlay) { <Pressable class="fold-btn" testID="fold-switch" onPress={() => setPreview(value => !value)}>{preview ? 'Show editor' : 'Show preview'}</Pressable> }
        <ArrangementView arrangement={overlay ? 'overlay' : 'split'} axes="both" style={{ width: '100%', height: 190 }}>
          <Primary hidden={preview}><Counter /></Primary>
          <Secondary>
            <View testID="fold-preview" style={{ backgroundColor: '#ccfbf1', padding: 10, height: '100%' }}>
              @if (preview) { <Pressable class="fold-btn" testID="fold-restore" onPress={split}>{'Back to split'}</Pressable> } @else { <Text style={{ color: '#134e4a' }}>{'Preview'}</Text> }
            </View>
          </Secondary>
        </ArrangementView></>
      }
    </View>
  </>
}
