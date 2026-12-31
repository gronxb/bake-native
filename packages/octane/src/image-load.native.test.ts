import { imageLoadCases } from '../../core/test/image-load-cases.ts';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

const { App } = await loadPrimitives('ios', '../test/image-load');
imageLoadCases(octaneRenderer, App);
