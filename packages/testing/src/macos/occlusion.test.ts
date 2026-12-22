import { describe, expect, test } from 'vitest';
import {
  axRolesToAria,
  checkTapOcclusion,
  matchesTarget,
  type AxElementInfo,
  type HitTestResult,
} from './occlusion.ts';

describe('macos pre-tap occlusion check', () => {
  test('maps AX roles and subroles to ARIA roles', () => {
    expect(axRolesToAria('AXButton')).toContain('button');
    expect(axRolesToAria('AXCheckBox', 'AXSwitch')).toContain('switch');
    expect(axRolesToAria('AXRadioButton', 'AXTabButton')).toContain('tab');
    expect(axRolesToAria('AXPopUpButton')).toContain('combobox');
    expect(axRolesToAria('AXGroup', 'AXDialog')).toEqual(expect.arrayContaining(['dialog', 'alertdialog']));
  });

  test('passes when the hit element IS the target itself (depth 0)', () => {
    const button: AxElementInfo = {
      role: 'AXButton',
      title: 'Behind',
      identifier: 'behind-btn',
      frame: { x: 16, y: 440, width: 88, height: 36 },
    };
    const hit: HitTestResult = {
      ownerPid: 100,
      appPid: 100,
      chain: [button, { role: 'AXWindow', title: 'BakeNative E2E' }],
    };
    const result = checkTapOcclusion(
      hit,
      { role: 'button', name: 'Behind', testId: 'behind-btn', rect: { x: 16, y: 440, width: 88, height: 36 } },
      { x: 60, y: 458 },
    );
    expect(result).toEqual({ occluded: false, matchedAtDepth: 0 });
  });

  test('passes when the hit element is a descendant of the target (depth > 0)', () => {
    const labelText: AxElementInfo = {
      role: 'AXStaticText',
      value: 'Save changes',
      frame: { x: 28, y: 110, width: 90, height: 18 },
    };
    const button: AxElementInfo = {
      role: 'AXButton',
      title: 'Save changes',
      frame: { x: 16, y: 100, width: 120, height: 38 },
    };
    const hit: HitTestResult = {
      ownerPid: 100,
      appPid: 100,
      chain: [labelText, button, { role: 'AXGroup' }, { role: 'AXWindow' }],
    };
    const result = checkTapOcclusion(
      hit,
      { role: 'button', name: 'Save changes', rect: { x: 16, y: 100, width: 120, height: 38 } },
      { x: 76, y: 119 },
    );
    expect(result).toEqual({ occluded: false, matchedAtDepth: 1 });
  });

  test('fails loudly and names the covering element when an overlay covers the target', () => {
    const overlay: AxElementInfo = {
      role: 'AXGroup',
      description: 'Front cover card',
      identifier: 'po-abs-overlay',
      frame: { x: 16, y: 420, width: 320, height: 80 },
    };
    const hit: HitTestResult = {
      ownerPid: 100,
      appPid: 100,
      chain: [overlay, { role: 'AXGroup', subrole: 'AXLandmarkMain' }, { role: 'AXWindow' }],
    };
    const result = checkTapOcclusion(
      hit,
      { role: 'button', name: 'Behind', testId: 'po-abs-under', rect: { x: 16, y: 440, width: 100, height: 36 } },
      { x: 66, y: 458 },
    );
    expect(result.occluded).toBe(true);
    if (result.occluded) {
      expect(result.coveringElement).toContain('po-abs-overlay');
      expect(result.coveringElement).toContain('Front cover card');
      expect(result.message).toContain('Behind');
      expect(result.message).toContain('po-abs-overlay');
      expect(result.message).toContain('covered by');
    }
  });

  test('fails loudly when another application covers the tap point', () => {
    const hit: HitTestResult = {
      ownerPid: 999,
      appPid: 100,
      ownerAppName: 'Finder',
      chain: [{ role: 'AXWindow', title: 'Desktop' }],
    };
    const result = checkTapOcclusion(
      hit,
      { role: 'button', name: 'Continue', rect: { x: 20, y: 200, width: 90, height: 32 } },
      { x: 65, y: 216 },
    );
    expect(result.occluded).toBe(true);
    if (result.occluded) {
      expect(result.message).toContain('Finder');
      expect(result.message).toContain('pid 999');
    }
  });

  test('rejects elements with matching label but far-away rect (different duplicate control)', () => {
    const otherButton: AxElementInfo = {
      role: 'AXButton',
      title: 'Delete',
      frame: { x: 16, y: 100, width: 80, height: 32 },
    };
    expect(
      matchesTarget(otherButton, {
        role: 'button',
        name: 'Delete',
        rect: { x: 16, y: 440, width: 80, height: 32 },
      }),
    ).toBe(false);
  });
});
