import { Slider as SliderPrimitive } from '../components/ui/slider';

// The generated wrapper counts thumbs from the array length and defaults to two for a scalar.
export function Slider({
  id,
  value,
  onValueChange,
}: {
  id: string;
  value: number;
  onValueChange: (next: number) => void;
}) {
  return (
    <SliderPrimitive
      id={id}
      value={[value]}
      onValueChange={(next) => onValueChange(Array.isArray(next) ? next[0] : next)}
    />
  );
}
