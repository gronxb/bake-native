import { layoutSettleCases } from '../../core/test/layout-settle-cases.ts';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

const { App } = await loadPrimitives('ios', '../test/layout-settle');
layoutSettleCases(octaneRenderer, App);
