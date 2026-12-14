import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { describe, test } from 'vitest';
import {
  analyzeBodyContrast,
  assertNonBlankBody,
  findAndroidClickableNode,
  inspectAndroidRouterState,
  inspectIosRouterState,
  parseAndroidUiDump,
  parseIosSnapshot,
} from './scaffold-checks.ts';

function solidPng(width: number, height: number, r: number, g: number, b: number): PNG {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = r;
    png.data[i + 1] = g;
    png.data[i + 2] = b;
    png.data[i + 3] = 255;
  }
  return png;
}

describe('analyzeBodyContrast / assertNonBlankBody', () => {
  test('rejects a blank white screen body (e.g. Android stuck alpha=0 regression)', () => {
    const blank = solidPng(400, 800, 255, 255, 255);
    const stats = analyzeBodyContrast(blank);
    assert.equal(stats.distinctFromBackground, 0);
    assert.throws(() => assertNonBlankBody(blank, 'About'), /blank\/invisible/);
  });

  test('passes when the screen body contains visible foreground content', () => {
    const img = solidPng(400, 800, 255, 252, 248);
    // Draw a visible CTA button rectangle in the center of the body.
    for (let y = 360; y < 420; y++) {
      for (let x = 140; x < 260; x++) {
        const idx = (y * img.width + x) * 4;
        img.data[idx] = 182;
        img.data[idx + 1] = 64;
        img.data[idx + 2] = 24;
      }
    }
    const stats = assertNonBlankBody(img, 'Home');
    assert.ok(stats.distinctFromBackground > 100);
    assert.ok(stats.ratio > 0.02);
  });
});

describe('Android UI dump router state inspection', () => {
  const homeXml = `
    <hierarchy>
      <node text="Hello World" content-desc="Hello World" class="android.widget.TextView" clickable="false" selected="false" bounds="[267,951][813,1074]" />
      <node text="Go About" content-desc="Go About" class="android.widget.Button" clickable="true" selected="false" bounds="[398,1223][682,1349]" />
      <node text="Home" content-desc="" class="android.widget.TextView" clickable="false" selected="false" bounds="[53,177][1027,240]" />
      <node text="" content-desc="" class="android.widget.TabWidget" clickable="false" selected="false" bounds="[0,2151][1080,2424]">
        <node text="" content-desc="Home" class="android.widget.FrameLayout" clickable="true" selected="true" bounds="[0,2151][360,2361]" />
        <node text="" content-desc="Inbox" class="android.widget.FrameLayout" clickable="true" selected="false" bounds="[360,2151][720,2361]" />
        <node text="" content-desc="Settings" class="android.widget.FrameLayout" clickable="true" selected="false" bounds="[720,2151][1080,2361]" />
      </node>
    </hierarchy>
  `;

  const aboutXml = `
    <hierarchy>
      <node text="Bake Router React" content-desc="Bake Router React" class="android.widget.TextView" clickable="false" selected="false" bounds="[103,982][977,1105]" />
      <node text="" content-desc="Navigate up" class="android.widget.ImageButton" clickable="true" selected="false" bounds="[0,142][147,289]" />
      <node text="About" content-desc="" class="android.widget.TextView" clickable="false" selected="false" bounds="[189,180][345,251]" />
    </hierarchy>
  `;

  test('detects Home header without back button and visible bottom tab bar', () => {
    const nodes = parseAndroidUiDump(homeXml);
    const state = inspectAndroidRouterState(nodes, 2424);
    assert.equal(state.headerTitle, 'Home');
    assert.equal(state.backButton, null);
    assert.equal(state.tabBarVisible, true);
    assert.deepEqual(
      state.tabs.map((t) => t.contentDesc),
      ['Home', 'Inbox', 'Settings'],
    );
    assert.equal(state.selectedTab, 'Home');
    assert.equal(findAndroidClickableNode(nodes, 'Go About')?.bounds?.x, 398);
  });

  test('detects About header with Navigate up back button and hidden bottom tab bar', () => {
    const nodes = parseAndroidUiDump(aboutXml);
    const state = inspectAndroidRouterState(nodes, 2424);
    assert.equal(state.headerTitle, 'About');
    assert.equal(state.backButton?.contentDesc, 'Navigate up');
    assert.equal(state.tabBarVisible, false);
    assert.deepEqual(state.tabs, []);
  });
});

describe('iOS snapshot router state inspection', () => {
  test('detects Home header without back button and visible tab bar', () => {
    const nodes = parseIosSnapshot({
      data: {
        nodes: [
          { type: 'application', label: 'Bake Router React' },
          { type: 'navigation-bar', label: 'Home' },
          { type: 'text', label: 'Home' },
          { type: 'scroll-area', label: 'bn-root-0-home' },
          { type: 'button', label: 'Go About' },
          { type: 'tab-bar', label: 'Tab Bar' },
          { type: 'button', label: 'Home', selected: true },
          { type: 'button', label: 'Inbox', selected: false },
          { type: 'button', label: 'Settings', selected: false },
        ],
      },
    });
    const state = inspectIosRouterState(nodes);
    assert.equal(state.headerTitle, 'Home');
    assert.equal(state.backButton, null);
    assert.equal(state.tabBarVisible, true);
    assert.equal(state.selectedTab, 'Home');
    assert.deepEqual(
      state.tabs.map((t) => t.label),
      ['Home', 'Inbox', 'Settings'],
    );
  });

  test('detects About header with native back button and hidden tab bar', () => {
    const nodes = parseIosSnapshot({
      data: {
        nodes: [
          { type: 'application', label: 'Bake Router React' },
          { type: 'navigation-bar', label: 'About' },
          { type: 'button', label: 'Home' },
          { type: 'text', label: 'About' },
          { type: 'scroll-area', label: 'bn-screen-1' },
          { type: 'text', label: 'Bake Router React' },
          { type: 'button', label: 'Back' },
        ],
      },
    });
    const state = inspectIosRouterState(nodes);
    assert.equal(state.headerTitle, 'About');
    assert.equal(state.backButton?.label, 'Home');
    assert.equal(state.tabBarVisible, false);
    assert.deepEqual(state.tabs, []);
  });

  test('parses raw agent-device JSON where NavigationBar uses identifier and parentIndex links children', () => {
    const nodes = parseIosSnapshot({
      data: {
        nodes: [
          { index: 3, parentIndex: 2, type: 'NavigationBar', kind: 'navigation-bar', identifier: 'Home', ref: 'e4' },
          { index: 4, parentIndex: 3, type: 'StaticText', kind: 'text', label: 'Home', ref: 'e5' },
          {
            index: 5,
            parentIndex: 2,
            type: 'ScrollView',
            kind: 'scroll-area',
            identifier: 'bn-root-0-home',
            ref: 'e6',
          },
          { index: 13, parentIndex: 0, type: 'TabBar', kind: 'tab-bar', label: 'Tab Bar', ref: 'e14' },
          { index: 14, parentIndex: 13, type: 'Button', kind: 'button', label: 'Home', selected: true, ref: 'e15' },
          { index: 15, parentIndex: 13, type: 'Button', kind: 'button', label: 'Inbox', selected: false, ref: 'e16' },
        ],
      },
    });
    const state = inspectIosRouterState(nodes);
    assert.equal(state.headerTitle, 'Home');
    assert.equal(state.backButton, null);
    assert.equal(state.tabBarVisible, true);
    assert.equal(state.selectedTab, 'Home');
    assert.equal(state.tabs[1]?.ref, 'e16');
  });
});
