import { layoutLoopCases } from '../../core/test/layout-loop-cases.ts';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

const { App } = await loadPrimitives('ios', '../test/layout-loop');
layoutLoopCases(octaneRenderer, App);
