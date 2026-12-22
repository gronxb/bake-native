import { defineUniversalComponent, universalPlan, universalValue } from 'octane/universal/native';

const plan = universalPlan('native', {
  kind: 'host',
  type: 'bake-text',
  props: { style: { width: 160, height: 32 } },
  children: [{ kind: 'text', slot: 0 }],
});
export const App = defineUniversalComponent('native', ({ label = '1000' }: { label?: string }) =>
  universalValue(plan, [label]),
);
