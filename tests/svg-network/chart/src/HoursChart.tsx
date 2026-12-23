import { Text, View } from '@bake-native/react';

const days = ['Mon', 'Tue', 'Wed', 'Thu'];

export function HoursChart() {
  return (
    <View style={{ position: 'relative', width: 160 }}>
      <svg viewBox="0 0 160 100" width="160" height="100">
        <path d="M8 50h24v30H8z M48 20h24v60H48z M88 40h24v40H88z M128 0h24v80H128z" fill="#3b82f6" />
      </svg>
      {/* [!code ++:5] */}
      <View style={{ position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row' }}>
        {days.map((day) => (
          <Text key={day} style={{ flex: 1, textAlign: 'center', fontSize: 12 }}>{day}</Text>
        ))}
      </View>
    </View>
  );
}
