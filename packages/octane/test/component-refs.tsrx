import { CustomView, defineCustomView, ScrollView, Text } from '@bake-native/octane';

const Named = defineCustomView({ name: 'ref-test-view' });

// The page of `component-refs.native.test.ts`.
export function App({ scroller, horizontal, custom, named, shown }) @{
  @if (shown) {
    <>
    <ScrollView ref={scroller} horizontal={horizontal}>
      <Text>row</Text>
    </ScrollView>
    <CustomView ref={custom} customTypeId={201} />
    <Named ref={named} />
    </>
  }
}
