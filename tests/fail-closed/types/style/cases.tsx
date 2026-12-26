// What `style` takes, for each renderer: `tsconfig.<renderer>.json` says what `renderer` is.
// `tests/fail-closed/style-types.test.ts` compares the errors of `tsc` with the `expect-error` lines.
import { List, ScrollView, StyleSheet, Text, TextInput, View, type ViewProps } from 'renderer';
import type { StyleProp, TextStyle, ViewStyle } from '@bake-native/core';

type Style = ViewProps['style'];

interface Size {
  readonly width: number;
  readonly height: number;
}
type SizeAlias = { readonly width: number; readonly height: number };
interface Panel extends ViewStyle {
  readonly width: number;
}
interface Label {
  readonly color: string;
  readonly fontSize: number;
}
interface Misspelled {
  readonly width: number;
  readonly heigth?: number;
}
interface Switched {
  readonly width: boolean;
}

declare const size: Size;
declare const alias: SizeAlias;
declare const panel: Panel;
declare const label: Label;
declare const optional: Misspelled;
declare const switched: Switched;
declare const variables: Record<`--${string}`, string>;
declare const on: boolean;

// An interface, an alias and an interface that extends `ViewStyle`.
export const fitting = [<View style={size} />, <View style={alias} />, <View style={panel} />];
export const annotated: ViewStyle[] = [size, alias, panel];
export const spread: Style = { ...size, opacity: 1 };
export const list: Style = [size, alias, panel, on && size, null, [size, { opacity: 1 }]];

// The text components and the content of a scroll view.
export const text = <Text style={[label, size, { '--gap': 8 }]} />;
export const input = <TextInput style={[label, { '--gap': 8 }]} />;
export const textStyle: StyleProp<TextStyle> = label;
export const scroll = <ScrollView style={size} contentContainerStyle={[size, { '--gap': 8 }]} />;
export const rows = <List data={[1]} estimatedItemHeight={20} renderItem={() => null} style={[size, { '--gap': 8 }]} />;

// TypeScript looks for unknown names in an object literal only, so `heigth` of a variable passes, here as in any type.
export const misspelledInVariable = <View style={optional} />;

// CSS variables, alone and next to the others.
export const inline = <View style={{ '--accent': '#2563eb', '--gap': 8, '--gone': undefined, width: 1 }} />;
export const inlineSpread = <View style={{ ...size, '--gap': 8 }} />;
export const inlineList = <View style={[{ '--gap': 8 }, size, variables]} />;
export const inlineChoice = <View style={on ? { '--gap': 8 } : size} />;
export const named: StyleProp<TextStyle> = { '--gap': 8, color: 'red' };

export const sheet = StyleSheet.create({ size, row: { flexDirection: 'row', '--gap': 8 } });
export const sheetStyles = <View style={[sheet.size, sheet.row]} />;
export const flat: Style = StyleSheet.flatten(size);
export const flatList: Style = StyleSheet.flatten([size, { '--gap': 8 }]);
export const composed: Style = StyleSheet.compose(size, { '--gap': 8 });

// A misspelled name.
export const misspelled = <View style={{ widht: 1 }} />; // expect-error
export const misspelledSpread = <View style={{ ...size, widht: 1 }} />; // expect-error
export const misspelledInList = <View style={[size, { widht: 1 }]} />; // expect-error
export const misspelledByVariable = <View style={{ '--gap': 8, widht: 1 }} />; // expect-error
export const misspelledByVariableInList = <View style={[{ '--gap': 8, widht: 1 }]} />; // expect-error
export const misspelledInSheet = StyleSheet.create({ row: { widht: 1 } }); // expect-error
export const misspelledByVariableInSheet = StyleSheet.create({ row: { '--gap': 8, widht: 1 } }); // expect-error
export const misspelledText = <Text style={[{ '--gap': 8, colour: 'red' }]} />; // expect-error
export const misspelledContent = <ScrollView contentContainerStyle={[{ '--gap': 8, widht: 1 }]} />; // expect-error
export const oneDash = <View style={{ '-gap': 8 }} />; // expect-error

// A value that the name does not take.
export const objectVariable = <View style={{ '--gap': {} }} />; // expect-error
export const booleanVariable = <View style={{ '--gap': true, width: 1 }} />; // expect-error
export const objectVariableInSheet = StyleSheet.create({ row: { '--gap': {} } }); // expect-error
export const wrongInterface = <View style={switched} />; // expect-error
export const wrongInList = <View style={[{ '--gap': 8, width: 'wide' }]} />; // expect-error
export const wrongInSheet = StyleSheet.create({ row: { '--gap': 8, flexDirection: 'rwo' } }); // expect-error
