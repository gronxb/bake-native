import { firstMountCases } from '../../core/test/first-mount-cases.ts';
import { loadPrimitives } from '../test/native-templates.ts';

const { First, Second } = await loadPrimitives('ios', '../test/first-mount');
firstMountCases(() => import('./renderer.js'), First, Second);
