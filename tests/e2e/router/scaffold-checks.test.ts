import assert from 'node:assert/strict';
import { PNG } from 'pngjs';
import { describe, test } from 'vitest';
import {
  analyzeBodyContrast,
  analyzeBrandLogoColor,
  analyzeHeaderTransitionMotion,
  analyzeTransitionMotion,
  assertAnimatedTransition,
  assertBrandLogoColored,
  assertHeaderAnimatesWithPage,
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

describe('assertBrandLogoColored', () => {
  test('rejects solid black SVG logo pixels (Android currentColor regression)', () => {
    const img = solidPng(400, 800, 255, 252, 248);
    // Paint a solid black 32x32 icon immediately to the left of the BakeNative label at x=160..280, y=300..324.
    for (let y = 296; y < 328; y++) {
      for (let x = 120; x < 152; x++) {
        const idx = (y * img.width + x) * 4;
        img.data[idx] = 0;
        img.data[idx + 1] = 0;
        img.data[idx + 2] = 0;
      }
    }
    const bounds = { x: 160, y: 300, width: 120, height: 24 };
    const stats = analyzeBrandLogoColor(img, bounds);
    assert.equal(stats.warmColoredPixels, 0);
    assert.ok(stats.darkNeutralPixels > 500);
    assert.throws(() => assertBrandLogoColored(img, bounds, 'android/react Home'), /uncolored\/black/);
  });

  test('passes when the SVG logo carries the terracotta light-dark tint', () => {
    const img = solidPng(400, 800, 255, 252, 248);
    for (let y = 296; y < 328; y++) {
      for (let x = 120; x < 152; x++) {
        const idx = (y * img.width + x) * 4;
        img.data[idx] = 0xc6;
        img.data[idx + 1] = 0x4d;
        img.data[idx + 2] = 0x21;
      }
    }
    const bounds = { x: 160, y: 300, width: 120, height: 24 };
    const stats = assertBrandLogoColored(img, bounds, 'android/react Home');
    assert.ok(stats.warmColoredPixels > 500);
  });
});

describe('assertAnimatedTransition', () => {
  function drawBlock(img: PNG, x0: number, y0: number, w: number, h: number, rgb: [number, number, number]) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        const idx = (y * img.width + x) * 4;
        img.data[idx] = rgb[0];
        img.data[idx + 1] = rgb[1];
        img.data[idx + 2] = rgb[2];
      }
    }
  }

  test('rejects a 0ms snap or single-frame tap ripple before a snap', () => {
    const before = solidPng(200, 400, 255, 252, 248);
    drawBlock(before, 40, 140, 120, 60, [182, 64, 24]);
    const after = solidPng(200, 400, 255, 252, 248);
    drawBlock(after, 40, 220, 120, 60, [39, 33, 29]);
    const ripple = solidPng(200, 400, 255, 252, 248);
    drawBlock(ripple, 30, 140, 120, 60, [210, 130, 100]);

    const stats = analyzeTransitionMotion(before, after, [before, before, after, after]);
    assert.equal(stats.intermediateFrames, 0);
    assert.throws(() => assertAnimatedTransition(before, after, [before, after], 'android push'), /snapped/);
    assert.throws(() => assertAnimatedTransition(before, after, [before, ripple, after], 'android ripple snap'), /snapped/);
  });

  test('passes when multiple mid-transition frames differ from both endpoints', () => {
    const before = solidPng(200, 400, 255, 252, 248);
    drawBlock(before, 40, 140, 120, 60, [182, 64, 24]);
    const after = solidPng(200, 400, 255, 252, 248);
    drawBlock(after, 40, 220, 120, 60, [39, 33, 29]);
    const mid1 = solidPng(200, 400, 255, 252, 248);
    drawBlock(mid1, 28, 140, 120, 60, [205, 115, 85]);
    drawBlock(mid1, 52, 220, 120, 60, [150, 140, 135]);
    const mid2 = solidPng(200, 400, 255, 252, 248);
    drawBlock(mid2, 20, 140, 120, 60, [225, 175, 160]);
    drawBlock(mid2, 46, 220, 120, 60, [80, 74, 70]);

    const stats = assertAnimatedTransition(before, after, [before, mid1, mid2, after], 'android push');
    assert.equal(stats.intermediateFrames, 2);
  });
});

describe('assertHeaderAnimatesWithPage', () => {
  function drawBlock(img: PNG, x0: number, y0: number, w: number, h: number, rgb: [number, number, number]) {
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        const idx = (y * img.width + x) * 4;
        img.data[idx] = rgb[0];
        img.data[idx + 1] = rgb[1];
        img.data[idx + 2] = rgb[2];
      }
    }
  }

  test('rejects a static ActionBar header that snaps while only the body animates', () => {
    const before = solidPng(200, 400, 248, 250, 252);
    // Header title bar in y=24..44 (6%..11% of 400px)
    drawBlock(before, 20, 28, 60, 12, [20, 24, 30]);
    drawBlock(before, 20, 150, 160, 100, [255, 255, 255]);

    const after = solidPng(200, 400, 248, 250, 252);
    drawBlock(after, 40, 28, 70, 12, [20, 24, 30]);
    drawBlock(after, 20, 150, 160, 100, [29, 111, 66]);

    // Body slides in mid1/mid2, but header stays frozen as `before`!
    const mid1 = solidPng(200, 400, 248, 250, 252);
    drawBlock(mid1, 20, 28, 60, 12, [20, 24, 30]);
    drawBlock(mid1, 90, 150, 110, 100, [29, 111, 66]);

    const mid2 = solidPng(200, 400, 248, 250, 252);
    drawBlock(mid2, 20, 28, 60, 12, [20, 24, 30]);
    drawBlock(mid2, 50, 150, 150, 100, [29, 111, 66]);

    // Whole-frame check sees body motion, while header check catches the static ActionBar regression!
    assertAnimatedTransition(before, after, [before, mid1, mid2, after], 'body only');
    const headerStats = analyzeHeaderTransitionMotion(before, after, [before, mid1, mid2, after]);
    assert.equal(headerStats.intermediateFrames, 0);
    assert.throws(
      () => assertHeaderAnimatesWithPage(before, after, [before, mid1, mid2, after], 'android push'),
      /native header stayed static/,
    );
  });

  test('passes when per-Fragment header slides/fades alongside the body', () => {
    const before = solidPng(200, 400, 248, 250, 252);
    drawBlock(before, 20, 28, 60, 12, [20, 24, 30]);

    const after = solidPng(200, 400, 248, 250, 252);
    drawBlock(after, 40, 28, 70, 12, [20, 24, 30]);

    const mid1 = solidPng(200, 400, 248, 250, 252);
    drawBlock(mid1, 120, 28, 70, 12, [20, 24, 30]);

    const mid2 = solidPng(200, 400, 248, 250, 252);
    drawBlock(mid2, 80, 28, 70, 12, [20, 24, 30]);

    const headerStats = assertHeaderAnimatesWithPage(before, after, [before, mid1, mid2, after], 'android push');
    assert.equal(headerStats.intermediateFrames, 2);
  });
});
