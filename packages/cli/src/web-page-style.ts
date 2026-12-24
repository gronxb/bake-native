import { BASELINE_LAYER } from '@bake-native/compiler';

/**
 * The font of a page `bake build` or `bake dev` makes, as the native document root has it
 * (native/rust/crates/bake-css/src/user_agent.rs). Only these pages carry the rule: the stylesheets of
 * the packages also load in pages that are not ours, which keep their own fonts.
 *
 * It must come before every other stylesheet. The first layer is the weakest, so a rule of the app
 * wins with or without a layer of its own.
 */
export const WEB_PAGE_STYLE = `<style>@layer ${BASELINE_LAYER}{:where(html){font-family:system-ui}}</style>`;
