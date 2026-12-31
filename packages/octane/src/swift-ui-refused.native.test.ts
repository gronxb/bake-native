import { refusedValueCases } from '../../core/test/swift-ui-refused-cases.ts';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

const { App } = await loadPrimitives('ios', '../test/swift-ui-refused');
refusedValueCases(octaneRenderer, App);
