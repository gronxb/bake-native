import { modalKeyboardCases } from '../../core/test/modal-keyboard-cases.ts';
import { loadPrimitives } from '../test/native-templates.ts';
import { octaneRenderer } from './octane-renderer.js';

const { App } = await loadPrimitives('ios', '../test/modal-keyboard');
modalKeyboardCases(octaneRenderer, App);
