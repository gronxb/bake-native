// The shared table of the /ui components, as React's components are.
// @ts-ignore -- bake-native/compiler is built into packages/cli/dist/compiler.js without .d.ts
import { UI_COMPONENTS, UI_ROOT } from 'bake-native/compiler';

interface Spec {
  props: string[];
  values?: Record<string, string[]>;
}

/** Without `appearance="native"`, the control of the browser: React's Slider and Picker do not draw it. */
function forReact(table: Record<string, Spec>): Record<string, Spec> {
  return Object.fromEntries(
    Object.entries(table).map(([name, spec]) => {
      if (!spec.values?.appearance) return [name, spec];
      const appearance = spec.values.appearance.filter((value) => value !== 'native');
      return [
        name,
        {
          props: appearance.length ? spec.props : spec.props.filter((prop) => prop !== 'appearance'),
          values: { ...spec.values, appearance },
        },
      ];
    }),
  );
}

export const REACT_UI = forReact(UI_COMPONENTS);
export const REACT_UI_ROOT = forReact(UI_ROOT);
