// expect: first-screen-read
// bake: yes
// Three reads in one first render, one of them in a child component: one bake reports them all.
import { host, View, Text } from '@bake-native/octane';

function Greeting() @{
  const name = host.props.name ?? 'there';
  <Text>{'Hi ' + name}</Text>
}

export function App() @{
  const tip = ['Drink water', 'Stretch'][Math.floor(Math.random() * 2)];
  const year = new Date(Date.now()).getFullYear();
  <View>
    <Greeting />
    <Text>{tip + ' · ' + year}</Text>
  </View>
}
