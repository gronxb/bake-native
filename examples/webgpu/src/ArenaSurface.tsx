import { CustomView } from '@bake-native/react';

export function ArenaSurface({ attach }: { attach: (element: unknown) => void }) {
  return <CustomView className="arena" customTypeId={6} ref={attach} testID="arena" accessibilityLabel="Arena" />;
}
