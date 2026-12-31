import { motionCases } from '../../core/test/scroll-motion-cases.ts';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

const { App } = await loadPrimitives('ios', '../test/scroll-motion');
motionCases(octaneRenderer, App);
