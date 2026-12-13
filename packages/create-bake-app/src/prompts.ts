import { THEMES, type BakeTheme } from './themes.ts';
import { multiselect, select, text } from '@clack/prompts';
import { answer } from '../../cli/src/terminal.ts';
import {
  APP_NAME_PATTERN,
  TARGETS,
  TEMPLATES,
  TEMPLATE_INFO,
  type BakeRenderer,
  type BakeTemplate,
  type BakeTarget,
} from './create.ts';

const defaultName = 'my-bake-app';

export async function projectName() {
  const value = answer(
    await text({
      message: 'Project name',
      placeholder: defaultName,
      defaultValue: defaultName,
      validate: (input) =>
        APP_NAME_PATTERN.test(input?.trim() || defaultName)
          ? undefined
          : 'Use lowercase letters, digits and dashes starting with a letter (e.g. my-app).',
    }),
  );
  return value.trim() || defaultName;
}

export async function theme() {
  return answer(
    await select<BakeTheme>({
      message: 'Accent color',
      options: THEMES.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) })),
      initialValue: 'teal',
    }),
  );
}
export async function template(renderer: BakeRenderer = 'react') {
  return answer(
    await select<BakeTemplate>({
      message: 'Starter',
      options: TEMPLATES.map((value) => ({
        value,
        label: value === 'shadcn' && renderer === 'react' ? 'shadcn/ui (Base UI)' : TEMPLATE_INFO[value].label,
        hint:
          value === 'shadcn' && renderer === 'react'
            ? 'Nova dashboard with a chart and project list'
            : TEMPLATE_INFO[value].hint,
      })),
      initialValue: 'blank',
    }),
  );
}

export async function renderer() {
  return answer(
    await select<BakeRenderer>({
      message: 'Renderer',
      options: [
        { value: 'react', label: 'React', hint: 'React 19 (.tsx)' },
        { value: 'octane', label: 'Octane', hint: 'Strong Mode (.tsrx)' },
      ],
      initialValue: 'react',
    }),
  );
}

export async function platforms() {
  const chosen = answer(
    await multiselect<BakeTarget>({
      message: 'Target platforms',
      options: [
        { value: 'web', label: 'Web', hint: 'Browser DOM (Vite)' },
        { value: 'ios', label: 'iOS', hint: 'iOS 16+ (UIKit / SwiftPM)' },
        { value: 'android', label: 'Android', hint: 'Android 10+ (Gradle / Views)' },
        { value: 'mac', label: 'macOS', hint: 'macOS 14+ (GPUI / Metal)' },
        { value: 'windows', label: 'Windows', hint: 'Windows 10/11 x64 (GPUI / DirectX 11)' },
      ],
      initialValues: [...TARGETS],
      required: true,
    }),
  );
  return TARGETS.filter((target) => chosen.includes(target));
}
