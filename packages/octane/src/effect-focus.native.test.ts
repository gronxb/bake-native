import { effectFocusCases } from '../../core/test/effect-focus-cases.ts';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

const { App } = await loadPrimitives('ios', '../test/effect-focus');
effectFocusCases(octaneRenderer, App);
