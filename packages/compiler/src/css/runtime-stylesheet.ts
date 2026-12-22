// CSS an app hands to the native engine while it runs. The build cannot check it, so app code and
// its dependencies may not: only the compiler's own output registers a component's `<style>`.

/** The functions of BakeNative's packages that add a stylesheet to a native screen. */
const REGISTER = /^(?:registerUniversalStyles|sendStyles|addStylesheet)$/;

/** A cheap first answer: false means `runtimeStylesheetIssues` finds nothing. */
export const mayRegisterStylesheet = (code: string): boolean =>
  /@bake-native\//.test(code) && /\b(?:registerUniversalStyles|sendStyles|addStylesheet)\b/.test(code);

/** Each use of such a function in a module that gets it from a BakeNative package. */
export function runtimeStylesheetIssues(
  program: any,
): { id: string; start: number; subject: string; message: string }[] {
  const uses: { name: string; start: number }[] = [];
  let fromBake = false;
  const visit = (node: any): void => {
    if (!node || typeof node.type !== 'string') return;
    if (/^(?:Import|Export)\w*Declaration$/.test(node.type) && /^@bake-native\//.test(node.source?.value ?? '')) {
      fromBake = true;
      for (const { imported, local } of node.specifiers ?? []) {
        const name = (imported ?? local)?.name ?? (imported ?? local)?.value;
        if (REGISTER.test(name)) uses.push({ name, start: (imported ?? local).start });
      }
    } else if (node.type === 'MemberExpression') {
      const name = node.computed ? node.property.value : node.property.name;
      if (REGISTER.test(name)) uses.push({ name, start: node.property.start });
    }
    for (const key in node) {
      const child = node[key];
      if (Array.isArray(child)) child.forEach(visit);
      else if (child && typeof child === 'object') visit(child);
    }
  };
  visit(program);
  if (!fromBake) return [];
  return uses.map(({ name, start }) => ({
    id: 'css-runtime-stylesheet',
    start,
    subject: name,
    message: `\`${name}\` is not supported in an app on native targets: the build cannot check CSS that is added while the app runs. Instead: import the stylesheet (import './styles.css') or write a component <style> (css-runtime-stylesheet).`,
  }));
}
