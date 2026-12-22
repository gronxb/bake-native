import { Image, Text, View } from '@bake-native/octane';
import logo from './logo.png';

// Rows 1-3: the same box without the filter on the left and with it on the right.
// Row 4: the same network picture in an Image (left) and as a CSS background (right).
function Box(props) @{
  <View class={props.class}>
    <Image source={logo} alt="" class="logo" />
    <Text class="label">{'Text ' + props.label}</Text>
  </View>
}

export function App() @{
  <View class="page">
    <Text class="title">filter: blur(4px)</Text>
    <View class="row"><Box class="box" label="plain" /><Box class="box blur" label="blur" /></View>
    <Text class="title">filter: drop-shadow(0 8px 4px red)</Text>
    <View class="row"><Box class="box" label="plain" /><Box class="box drop" label="shadow" /></View>
    <Text class="title">backdrop-filter: blur(8px)</Text>
    <View class="row">
      <View class="stack"><Box class="box" label="behind" /><View class="glass" /></View>
      <View class="stack"><Box class="box" label="behind" /><View class="glass frost" /></View>
    </View>
    <Text class="title">background-image: url(https://...)</Text>
    <View class="row">
      <View class="box"><Image source="https://www.google.com/images/branding/googlelogo/2x/googlelogo_color_272x92dp.png" alt="" class="net" /><Text class="label">Text Image</Text></View>
      <View class="box"><View class="net tile" /><Text class="label">Text url()</Text></View>
    </View>
    <style>
      .page { padding: 8px 16px; gap: 12px; background-color: #ffffff; }
      .title { font-size: 14px; color: #111827; }
      .row { flex-direction: row; gap: 24px; }
      .box { width: 150px; height: 96px; padding: 8px; gap: 8px; align-items: center; background-color: #bfdbfe; border-radius: 12px; }
      .logo { width: 48px; height: 48px; }
      .label { font-size: 16px; color: #111827; }
      .blur { filter: blur(4px); }
      .drop { filter: drop-shadow(0 8px 4px red); }
      .stack { position: relative; width: 150px; height: 96px; }
      .net { width: 72px; height: 24px; }
      .tile { background-image: url(https://www.google.com/images/branding/googlelogo/2x/googlelogo_color_272x92dp.png); background-size: 72px 24px; background-repeat: no-repeat; }
      .glass { position: absolute; left: 0; top: 48px; width: 150px; height: 48px; background-color: rgba(255, 255, 255, 0.3); }
      .frost { backdrop-filter: blur(8px); }
    </style>
  </View>
}
