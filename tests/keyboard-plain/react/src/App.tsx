import { Pressable, ScrollView, Text, TextInput, View, type ScrollViewHandle } from '@bake-native/react';
import { useRef } from 'react';
import './styles.css';

const FIELDS = ['Name', 'Email', 'Phone', 'Company', 'Street', 'City', 'Postal code', 'Notes'];

/** The form of examples/keyboard in a ScrollView that does not follow the keyboard. "End" scrolls it to its end and keeps the focus. */
export default function App() {
  const form = useRef<ScrollViewHandle>(null);
  return (
    <View className="screen">
      <View className="top">
        <Text className="title">Keyboard, plain form</Text>
        <Pressable
          className="control"
          testID="scroll-end"
          accessibilityLabel="End"
          onPressIn={(e) => (e as Event).preventDefault()}
          onPress={() => form.current?.scrollToEnd({ animated: false })}
        >
          <Text>End</Text>
        </Pressable>
      </View>
      <ScrollView ref={form} testID="form-scroll">
        <View className="form">
          {FIELDS.map((label) => (
            <View className="field" key={label}>
              <Text className="label">{label}</Text>
              <TextInput
                className={label === 'Notes' ? 'input notes' : 'input'}
                multiline={label === 'Notes'}
                accessibilityLabel={label}
                placeholder={label}
              />
            </View>
          ))}
        </View>
      </ScrollView>
    </View>
  );
}
