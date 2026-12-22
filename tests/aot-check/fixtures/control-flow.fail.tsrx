// Rule 3 (aot-control-flow): dynamic tag, host spread / key / children / repeated prop,
// JSX values in child holes.
// expect: aot-control-flow 12 13 14 15 16 17 18 19 20
import { useState } from 'octane';
import { Pressable, View } from '@bake-native/octane';
const ITEMS = [{ id: 1, name: 'a' }];

export function App(props) @{
  const [open, setOpen] = useState(false);

  <View>
    <{props.tag} />
    <svg {...props.rest} />
    <svg key={props.id} />
    <svg children={props.label} />
    <svg class="a" className="b" />
    {open && <View>{'open'}</View>}
    {open ? <View>{'yes'}</View> : <View>{'no'}</View>}
    {ITEMS.map((i) => <View>{i.name}</View>)}
    {<View>{'braced'}</View>}
    <Pressable onClick={() => setOpen(!open)}>{'toggle'}</Pressable>
  </View>
}
