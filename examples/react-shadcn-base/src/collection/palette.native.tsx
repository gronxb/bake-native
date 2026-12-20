import { Text, View } from '@bake-native/react';
import { useState } from 'react';
import { Button } from '../components/ui/button';
import { colors } from './palette-options';

export function Poll({ vote }: { vote: (color: string) => void }) {
  const [choice, select] = useState('');
  return (
    <View className="flex flex-col gap-3" role="radiogroup" aria-label="Pick a palette">
      <Text className="text-base font-semibold">Pick a palette</Text>
      {colors.map((color) => (
        <Button
          key={color}
          variant={choice === color ? 'secondary' : 'outline'}
          role="radio"
          aria-checked={color === choice}
          className="h-10 justify-start"
          onClick={() => select(color)}
        >
          {color}
        </Button>
      ))}
      <Button disabled={!choice} onClick={() => vote(choice)}>
        Vote
      </Button>
    </View>
  );
}
