import { Pressable } from '@bake-native/octane';
import { useState, useEffect } from 'octane';

export function Counter(props) @{
	const [count, setCount] = useState(0);

	// A hook behind a condition is fine — slots are
	// assigned by call site, not call order.
	if (!props.paused) {
		useEffect(() => {
			console.log('count is now', count);
		}); // the compiler infers [count]
	}

	<Pressable class="counter-btn" onPress={() => setCount(count + 1)}>{'Count: ' + count}</Pressable>
}
