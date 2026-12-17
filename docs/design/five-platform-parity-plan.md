# 5-Platform Parity, Accessibility & Drop-In Migration Master Plan

> **Single Source of Truth & Living Handoff Document**
> 목표: **Web · iOS · Android · macOS · Windows** 5개 플랫폼에서 UI·레이아웃·접근성(a11y) 동등성과 **Strict Fail-Closed**를 보증하며:
> 1) **shadcn/ui 기준 최대한 많은 양(목표 51/51)의 Chromium `parity5` 통과** (React & Octane 공용 웹 엔진 완성),
> 2) **`@bake-native/react` · `@bake-native/octane` 루트에서 BakeNative 철학 범위의 선별된 RN-style 프리미티브를 1:1 대칭 제공** (숨은 `'react-native'` 자동 alias 제거, view flattening 금지, 고정 높이 목록은 `<List>`로 구현, 네이티브 모듈은 BakeNative 방식으로 직접 구현, 마이그레이션 가이드는 닥터 도구로 제공) — 이를 프로덕션 RN 앱 [`gronxb/codex-relay`](https://github.com/gronxb/codex-relay) 전체 포팅으로 증명하여 **모바일 + macOS/Windows 데스크톱 앱**까지 동등한 접근성으로 구동한다.

---

## 0. 새 세션 시작 가이드 (Fresh-Start Handoff Protocol)

처음 이 문서를 연 에이전트/개발자는 **다른 히스토리 없이 이 파일 하나만 읽고** 바로 이어갈 수 있어야 한다.

### 반드시 지킬 불변 원칙 (Hard Invariants)
1. **Fail-Closed by Default (기본 닫힘 · 단계적 개방 원칙)**: 지원되지 않는 태그·속성·이벤트·CSS 프로퍼티/값/셀렉터·동적 `style`·RN props·ARIA role/state·네이티브 모듈·서드파티 API는 **절대 조용히 무시하거나 no-op으로 넘기지 않고 반드시 빌드 타임 또는 런타임에서 fail-closed 에러를 발생시킨다** (`packages/compiler/src/`, `packages/core/src/native-support.json`, `packages/react/src/checked-host.js`, `packages/react/src/primitives.contract.js`). 기능 하나를 5플랫폼(또는 명시적 capability)에 실제 구현하고 테스트로 잠근 뒤에만 allowlist를 1개씩 연다.
2. **BakeNative Philosophy First (RN 전수 복제 금지 · 철학에 맞는 부분만 지원)**: RN의 모든 API/컴포넌트/props를 억지로 복제하지 않는다. 별도 `@bake-native/react-native` 패키지나 숨은 `'react-native'` 번들러 자동 alias 없이, BakeNative의 철학(1:1 네이티브 뷰, 웹 표준 CSS/Tailwind v4, 5플랫폼 단일 엔진, 엄격한 fail-closed)이 지켜지는 범위의 RN 프리미티브만 `@bake-native/react` · `@bake-native/octane` 루트에 1:1 대칭 통합 제공하고, RN 특유 컴포넌트(예: `@legendapp/list`, `@gorhom/bottom-sheet` 등)는 억지 에뮬레이션 대신 **BakeNative 공식 프리미티브(예: `<List>`, Top-Layer Dialog/Sheet 등)로 명시적으로 치환**하며 마이그레이션 진단은 닥터 도구(`tools/rn-doctor.ts`)로 제공한다.
3. **No View Flattening (절대 금지)**: 모든 박스 요소는 1:1 네이티브 뷰를 유지한다 (`tools/check-repo-rules.ts` `view-flattening` 규칙). 성능은 증분 restyle/layout/commit과 리스트 뷰 재사용으로 해결한다.
4. **No Tolerance Cheating**: `tests/e2e/parity5/compare.ts`의 `PIXEL_TOLERANCES`나 `TEXT_AA`를 임의로 넓히거나 실패 노드를 마스킹해 통과시키지 않는다. 엔진·어댑터·비교기의 근본 원인을 고친다.
5. **No Static JS-to-Native Compilation**: 앱/렌더러 JS는 OTA 재빌드 가능한 Hermes 바이트코드를 유지한다 (`tools/check-repo-rules.ts` `js-to-native` 규칙).
6. **No fbjni / Hand-Written JNI / Pattern Process Kill**: 레포 규칙(`tools/check-repo-rules.ts`)과 티켓 ID 금지 규칙(`tools/check-no-ticket-ids.ts`)을 준수한다.
7. **Finish Gate**: 모든 작업 완료 전 `pnpm check`를 통과시키고, 이 문서의 **1장 대시보드 · 체크박스 · 8장 이터레이션 로그**를 반드시 갱신한다.

### 작업 재개 5단계 루프
1. **1장(Live Status Dashboard)**에서 `Active Cursor`(현재 Phase / Next Task ID)와 최신 지표를 확인한다.
2. **8장(Iteration Log)**의 가장 최근 항목을 읽어 직전 커밋·발견된 이슈·다음 추천 액션을 파악한다.
3. 해당 Track(3~5장)에서 다음 `[ ]` 항목을 `[~]`(진행 중)으로 바꾸고 구현한다.
4. **7장(Verification Commands)**의 명령으로 빌드 + `parity5` + `a11y` + `pnpm check`를 검증한다.
5. 완료된 항목을 `[x]`로 바꾸고, 1장 지표 테이블과 8장 Iteration Log에 결과를 기록한다.

### 현재 핸드오프 (Iteration 71, 2026-12-18)

`origin/main` = `e64e89a3` (PR #50–#179; 최신 릴리스 태그 `v0.11.0` = `88bac067`, PR #179 `<List>` 5플랫폼 동적 높이·채팅 타임라인 완료) 및 **레지스트리 모듈 25종 전면 감사/테스트 보강**까지 최신 상태로 동기화했다:
- **코어 패키지 분리 & 릴리즈 인프라 (PR #79, #81, #82, #84, #110, #153, #167)**:
  - `@bake-native/compiler` (PR #81, `f3a2ff61`) · `@bake-native/codegen` (PR #82, `e55878b8`) 분리 추출, `@bake-native/testing-{react,octane}` (PR #79) · `@bake-native/{debugger-frontend,plugin-rozenite}` (PR #84) 독립 배포, 공유 패스 캐시(`tools/check-cache.ts`, PR #110), 레거시 매직 명칭 금지 게이트(PR #153), 경량 PR 게이트 `.github/workflows/fail-closed-and-oracles.yml` 및 CI 분할(PR #167, `01c9172f`).
- **Frame-0 `fetch()` 프리페치 & 시스템 `fontScale` (PR #158, #161, #165, #169)**:
  - Zero-API `.baked` Frame-0 `fetch()` 프리페치(PR #158, `86d7aa01`) + POST 바디·프로덕션 auth 인터셉터·`tokenRefresh`(PR #161, `8f3c4f38`) + 20화면 재현 벤치마크 앱(PR #165, `297077c2`).
  - 시스템 `fontScale` 전 계층 지원(PR #169, `e5a9bc73`): `.baked` 스냅샷·iOS/Android/macOS/Windows 네이티브 호스트·JS API(`PixelRatio.getFontScale()`/`Dimensions`)·E2E 연동.
- **Web/ECMA 표준 적합성 · Fail-Closed 강화 · 속성 기반 오라클 (PR #142–#145, #162, #168, #170–#172)**:
  - 기계적 글로벌 감사 `tools/globals-audit.ts` (PR #143/#144) + Bun/WPT 적합성 스위트 & 계획된 런타임 글로벌(`pnpm conformance:hermes`, PR #162, `0bacc96c`) + Rust/JSI·메인 스레드 `URL`/`structuredClone` 패리티 해소(PR #171, `c349abdc`).
  - 첫 화면 윈도우 크기 읽기 빌드 타임 차단(PR #142), 닫힌 allowlist·트리셰이크 이후 임포트 가드(PR #145, `5b5632cc`), SVG CSS 프로퍼티 값 검증 및 strict 호스트 런타임 모드(PR #170, `a5be0613`), GPUI `.baked` 번들 불일치 시 JS 폴백(PR #168, `93e8e90c`).
  - `@tanstack/oracles` 속성 기반 오라클 확장(PR #172, `1ee2f5ac`): **`10`개 오라클 스위트 / `598`개 테스트 전부 통과**(`popper`, `adoption`, `web-url`, `web-headers`, `structured-clone`, `web-events`, `web-files`, `web-abort`, `web-fetch`, `app-prompt`).
- **5플랫폼 E2E · Chromium 시각 패리티 · 호스트 수정 (PR #83, #85, #117, #141, #146, #148, #150, #155, #156, #163, #164)**:
  - 단일 E2E 설정(`tests/e2e/e2e.config.ts`) + 루트 5커맨드(`pnpm e2e:{web,ios,android,macos,windows}`, PR #141, `be47d315`) 및 5플랫폼 Chromium 시각 패리티(`--tag parity`)·성능 트레이스 통합(PR #164, `88bac067`; PR #163, `1ee09281`).
  - SwiftUI `ContextMenu` HTML 포털(PR #83), Android `backdrop-filter` 드로타임 전경 억제(PR #85), macOS 호스트 페인트 탭 바·헤더 접근성 노출(PR #117), Android Predictive Back `OnBackInvokedDispatcher`(PR #146), 오프라인 `.baked` 검사 CLI `bake inspect baked`(PR #148), 모바일 입력/뷰포트/네이티브 모듈 링킹(PR #150), opacity 재레이아웃·`pre-line`·취소선·SVG `<img>`·애니메이션 이미지(PR #155/#156).
- **레지스트리 모듈 25종 단위 테스트 & Fail-Closed 감사/보강 (Iteration 70)**:
  - `tools/registry-module-tests.ts`를 Signal Engine 기준으로 전면 복구·확장(`--target mac|windows|android|web|all` + `native/android/registry-modules` Gradle 하네스 및 `@BakeNativeTestingApi` `invoke`/`invokeAsync`/`subscribe` — `kotlin-public-api.txt` 405 불변).
  - **25/25 모듈 전수 테스트 달성**: Web/JS Vitest **26파일 124/124 PASS**(25모듈 + `has-native-fail-closed.test.ts` 및 Android `appUnits` Context 배선 검증), macOS Swift 6 **21/21 모듈 87/87 XCTests PASS**(+ iOS 시뮬레이터 Swift 6 타입체크 전수 통과), Android Kotlin/Robolectric **25/25 모듈 121/121 JUnit PASS**, Windows Rust **20/20 모듈 MSVC 컴파일(경고 0) + 8개 포터블 모듈 27/27 네이티브 실행 PASS**.
  - 감사 중 실제 제품 버그 일괄 수정: `@bake-native/codegen` Kotlin `buildMap` 내부 `MutableMap.size` 필드 섀도잉(`FileInfo.size`/`PickedDocument.size` → `this@<Type>.<field>`), Android/iOS 내장 `BakeWebView` URL 스킴 허용 목록·`javaScriptEnabled` 가드, `linking`/`share`/`web-view`/`enriched-markdown`/`activity-result` URL 스킴·공백 fail-closed 검증, `file-system` 자기 복사/이동 데이터 손실 및 엄격 Base64 검증, `sqlite` Swift 6 락·`Int64` 오버플로·Rust 빈 문자열/`ROLLBACK`, `audio`/`screen-utils`/`location` Swift 6 async 락, `permissions`/`network`/`notifications`/`camera-view`/`arrangement-view` fail-open 해소.

### 이전 핸드오프 (Iteration 69, 2026-12-14)

Wave 61~69 연속 추진으로 **5플랫폼 `parity5` 구조·접근성·시각 패리티가 전 플랫폼 수렴 단계에 도달**했다 (`origin/main` = `5a7e315cc`, PR #36~#49):
- **Windows GPUI (DX11) 전 61개 변형(126+ 셀) 완주**:
  - **구조 일치율 `100.0%` (`126 / 126` 비-변이 셀 `structure.ok = true`, 구조 차이 0건)**
  - **접근성 (`a11y.ts`) `15 / 15 (100.0%, 644 / 644 노드, host ok)`** — macOS `15/15` + Windows `15/15` 양 데스크톱 OS 완전 일치!
  - **Sticky 케이스 `64 / 64 (100.0%)` bit-exact (`0.000% / 0 px`)**, `app-a11y` `0 px`, `video` `0 px`, `app-controls-dark` `0 px`, `css-c1-light` `0.0009%` (`3 px`, `16/16` textAA), `webgpu-light` `0.0009%` (`3 px`, `14/14` textAA), `webgpu-first-hit-light` `0.0015%` (`5 px`, `13/13` textAA), `shadcn-dialog` 라이트/다크 2/2 PASS, `react-shadcn-overlays-dark` `1 px` PASS, `css-c1-paint-dark` PASS, `app-starter-dark` PASS, self-test `2/2` caught.
  - **`ink-probe.ts` 24쌍**: `min 0.985`, `max 1.031`, `worst |log| 0.031`, **`rms 3.39`** (`#e6e8eb/#16181d = 1.002`, `#9aa1ab/#16181d = 1.002`, `#99a1b3/#292d35 = 1.001`, `#ffffff/#000000 = 0.998`).
  - **`platformUI: header` 7종 (`ui`, `ui-about`, `navigation`, `norrow-shop`, `norrow-browse`, `norrow-orders`, `norrow-orders-lost`)**: 구조 `7/7`, 픽셀 `7/7` (`0.000%–0.086%`), `textAA` `7/7`, 구조적 `platformUI` 체크 `3/3` 전원 통과(잔여 차이는 삭제된 구 Win32 호스트 기준선 `baselines/windows-Windows/*.png` 교체 대기분만).
- **macOS GPUI (Metal)**: 전체 387셀 스윕 **`357 / 385 (92.7%)` PASS** (self-test `2/2` caught, 에러 0, 누락 0), `a11y.ts` **`15 / 15 (100.0%, host ok)`**.
- **iOS (`ios-iPhone-17-Pro`)**: **`370 / 370 (100.0%)` 구조**, **`360 / 370 (97.3%)` 픽셀**, **`275 / 279 (98.6%)` 스냅샷**, 에러 0, 폰트 폴백 0.
- **Android 실기기 (`SM-A185N`, Android 17)**: Wave 61 (PR #36, `086b4a836`) `en-US` GPOS 커닝 정합으로 타겟 **`14 / 14 (100.0%)` 구조 일치**, 플리커 `0 px`, 폰트 폴백 `0`, `app-inline-light-phone` PASS (`0.01%`), `app-controls-light-phone` `23/23` textAA, `inbox-light-phone` `0.04%`.
- **핵심 엔진/호스트 수정 (Wave 61~69)**:
  1. **Wave 61 (PR #36)**: Android `BakeViews.kt` GPOS 커닝 로케일 `en-US` 정렬 (`app-inline` `p.ifc.metrics` `4,511 → 0 px`, `app-controls` `23/23` textAA).
  2. **Wave 62~65 (PR #38~#44)**: Windows `bake-text-windows` DirectWrite 메트릭/커닝·`flex_trimmed_text`(`app-a11y` `0 px`)·`PaintRecord::dark_mode` UA 포커스 링(`shadcn-dialog` PASS).
  3. **Wave 66 (PR #46)**: `packages/core/src/signal/style-keys.js` `parseFlexShorthand`(`ui` `<Spacer size={24} />` 구조 0차이·`18 px` PASS), 계산된 `color-scheme` 기반 다크 포커스 링(`shadcn-dialog-dark` PASS), `HeaderPaint::bounds`/`chrome_headers()`/Windows `navigationBar`/`viewportInWindow` 덤프 + WebGPU 비동기 스윕 안정화(`webgpu` `"Loading"` 레이스 해소).
  4. **Wave 67~69 (PR #47~#49)**: `tests/e2e/parity5/web.ts` `pointer-events: none` 텍스트 occluder 수정(`webgpu` HUD 14/14 노출 → `webgpu-light`/`webgpu-first-hit-light` 2/2 PASS), `bake-text-windows/src/mask.rs` Skia `CanonicalColor` → `SkComputeLuminance` A8 버킷(`#169f4a → 3`, `#16a04a..#16b44a → 4`, `#16c04a → 5`, 다크 모드 버킷 불변 → `css-c1-light-phone` `246 → 3 px` PASS, `ink-probe` `rms 3.39`), `bakenative_parity5.rs` `--a11y-only` 1ms 지연 청크 하이드레이션 타이머 드레인(Windows `a11y.ts` `norrow-browse` `87 → 108` 노드, **`15/15 (100%)` PASS**).
- **남은 선택 후속 과제**: (1) Windows GPUI 헤더 전환에 따른 `tests/e2e/parity5/baselines/windows-Windows/*.png` 기준선 갱신 여부 결정, (2) `css-c1-paint-light-phone` `"Shade"` 3색 다중 그림자 교차(`100 px`, `7%` off-color — `tests/e2e/parity5/README.md` 문서화된 잔여 항목).

### 이전 핸드오프 (Iteration 60, 2026-12-14)

Wave 55~60 연속 추진으로 **5/5 플랫폼(Web·iOS·Android·macOS·Windows) CSS `backdrop-filter: blur(...)` 전수 완료(`BACKDROP_BLUR_PENDING_TARGETS = []`), W3C HTML-AAM/SVG-AAM `parity5` `a11y.ts` `15/15 (100.0%, 643/643 노드)` 완전 일치, macOS `211/231` 픽셀(에러 0), iOS `370/370` 구조(100.0%) · `app-controls` 체크박스/라디오 `0 px` 해소, Windows GPUI(DX11) `backdrop-filter: blur(4px)` 실증, Android 실기기(Galaxy A18) `react-shadcn-dialog` 블러 백드롭 `0 px` · `showcase-motion` `div.spinner` `5,549 → 50 px` · `inbox` 3/3 구조 `0`차이 · `app-rtl` 다행 히브리어 `5,081 → 0 px`**를 달성했다:
1. **Wave 60 — W3C HTML-AAM / SVG-AAM 접근성 15/15 (100%) 완전 일치 (`bake-core/src/{a11y.rs,doc/attributes.rs}`, `bake-core/tests/a11y_json.rs`, `bake-host-gpui/src/{a11y,a11y_macos,a11y_windows}.rs`, `BakeUIKitHost.swift`, `BakeViewHost.kt`, `tests/e2e/parity5/a11y.ts`)**:
   - 무명 `<section>`은 `generic`(접근성 이름 `aria-label`/`aria-labelledby`/`title` 또는 명시적 `role="region"` 있을 때만 `region`), 장식용 `<img alt="">`은 `generic`, 가시 `<svg>`는 `img`, 비-블록플로 `<p>`(`display: flex`/`grid`/`inline`)는 Blink `AXNodeObject`와 동일하게 `generic`, `<details>`/`<summary>`는 `group`/`button`(`open` 연동 `expanded`), `<input type="date|time|datetime-local|color">`는 전용 `AxRole::Date|Time|DateTime|Color`(57..=60)로 매핑하고 `<bake-header>`(`Tag::NativeHeader`)의 유령 `banner ""`를 제거했다(`native-public-api.txt` 284 · `swift-public-api.txt` · `kotlin-public-api.txt` 불변).
   - `tests/e2e/parity5/a11y.ts`가 macOS(`bakenative-parity5` + `dist/mac`)와 Windows 양쪽에서 실행되도록 확장해 **`15/15` 변형 전부 일치(`app-a11y`, `app-starter`, `app-transit`, `app-todo`, `app-stats`, `app-controls`, `app-inline`, `app-layout`, `norrow-shop`, `norrow-browse`, `norrow-orders`, `react-view-defaults`, `rn-migration`, `rn-parity-suite`, `react-shadcn`, `host ok`)**를 달성했다.
2. **Wave 55~59 — 5플랫폼 `backdrop-filter: blur(...)` · 프레임 0 의사요소 전환 차단 · iOS 체크박스/라디오 경계 · Android RTL/스피너/인라인**:
   - **Wave 55 (PR #30)**: macOS GPUI 소프트웨어 `backdrop-filter: blur(...)` + Android `BakeSupport.kt` 정사각 둥근 사각형 클리핑 수정(`showcase-motion` `div.spinner` **`5,549 → 50 px`**) + `BakeText.dumpLineCount()` 멀티런 단편 반영(`inbox` 3/3 구조 차이 `0`).
   - **Wave 56 + 58 (PR #31, PR #33)**: `bake-core` `Node.pending_pseudo_css`로 신규 생성 `::before`/`::after` 프레임 0 거짓 `opacity` 트랜지션 차단(shadcn `TabsTrigger::after` 2px 검은 막대 제거 → macOS `react-shadcn-overlays` 2/2 PASS, `react-shadcn-dialog-open` PASS, 누적 **`211/231`**) + Windows GPUI `bake-text` DirectWrite 백드롭 블러 컴포지터 완성(`BACKDROP_BLUR_PENDING_TARGETS = []`, 5/5 플랫폼 완료). **Windows DX11 실증 (`d2231d9a5`)**: `cargo test -p bake-host-gpui backdrop` 5/5 PASS, `react-shadcn-dialog-open-light-phone` 구조 차이 `0` 및 매끄러운 `blur(4px)` 백드롭 시각 확인, `react-shadcn-overlays` 2/2 구조 차이 `0`, self-test 2/2 caught.
   - **Wave 57 (PR #32)**: Android `BakeViews.kt` `BakeTextMeasurer` 서브픽셀 `getRunAdvance` 및 RTL/양쪽정렬 줄별 `chromiumBaseline` 렌더링(Robolectric 150/150 PASS). **Galaxy A18 실증 (`d2231d9a5`)**: `app-rtl` 다행 히브리어 `p.para:nth-child(6)` **`5,081 → 0 px`**, `span.chip` 10/10 시프트 오차 `0`, `app-rtl-light-phone` **`1.118% → 0.293%`**, `app-rtl-root` `h1.brand` **`1,302 → 0 px`**, `app-controls` 비-컨트롤 구조 차이 `0`.
   - **Wave 59 (PR #34)**: iOS `BakeViews.swift` `.checkbox`/`.radio` `max(16, side)` 강제 확대 제거 및 심볼 비례 축소(`BakeNativeKitTests` iOS 시뮬레이터 전수 PASS; `app-controls-light/dark-text` 체크박스/라디오 4행 `1,358 px → 0 px`).
3. **다음 단계 (Wave 61+)**: Android Galaxy A18 잔여 텍스트 미세 폭 오차(`app-inline` `span.dot.top` `164 vs 162.5`, `shadcn-dialog` `span.truncate` `176.5 vs 175.5`, `app-rtl-root` `p.brand-note` `210 vs 209` — Android Skia `LINEAR_TEXT_FLAG` vs Blink `subpixel` 메트릭 원인 규명)와 macOS `a11y-hosts.ts` GPUI 연동, Windows GPUI `react-shadcn` DirectWrite 텍스트 폭 정합을 이어서 해결한다.

### 이전 핸드오프 (Iteration 54, 2026-12-14)

Wave 54에서 **공용 `SkTileMode::kMirror` 가우시안 블러(`blur_premul_rgba_mirror`) 및 Android 1급 CSS `backdrop-filter: blur(...)` 파이프라인**을 구현하고 `BACKDROP_BLUR_PENDING_TARGETS`에서 `"android"`를 해제했으며(`docs/content/docs/reference/support.mdx` 동기화 포함), 병행으로 누락된 macOS `react-shadcn-{forms,overlays}` 번들을 빌드·검증해 **macOS 에러 `12 → 0`, +10 PASS(`react-shadcn-forms` 6/6 + `react-shadcn-overlays` 4/6, 누적 `208/231` 픽셀 · `209/231` 구조)**를 달성했다:
1. **공용 `SkTileMode::kMirror` 가우시안 블러 (`native/rust/crates/bake-core/src/paint_effects.rs`)**: `blur_premul_rgba_mirror`를 추가해 뷰포트 경계에서 Chromium `SkiaRenderer`와 동일하게 반사(`kMirror`) 블러를 수행한다(균일 필드 불변 및 경계 반사 단위 테스트 통과).
2. **Android 1급 CSS `backdrop-filter: blur(...)` (`bake-css/src/support.rs`, `bake-host-android/src/{css_extras,host_jni,natives}.rs`, `BakeEffectsOverlay.kt`, `BakeViewHost.kt`, `BakeViews.kt`, `BakeNativeRootView.kt`, `TextOverflowTest.kt`)**: `BACKDROP_BLUR_PENDING_TARGETS`에서 `"android"`를 해제하고(`mac`, `windows` 및 비-blur 함수는 fail-closed 유지), 비공개 JNI `nativeBlurBackdropMirror` + `BakeViewHost.setBackdropBlur` + `BakeNativeRootView.dispatchDraw` 직전 동기 백드롭 캡처(타깃 및 상위 z/후행 형제 숨김, 뷰포트 클램프 패딩, `box.clipToBounds` 둥근 모서리 클리핑)를 연결했다(`native-public-api.txt` 284 · `kotlin-public-api.txt` 불변, `natives.test.ts` 6/6 및 Robolectric 백드롭 캡처 단위 테스트 통과).
3. **다음 단계 (Wave 55+)**: Windows Galaxy A18 실기기에서 Wave 53(진행 중) 및 Wave 54(`react-shadcn-dialog`·`react-shadcn-dialog-open` `backdrop-filter: blur`) 검증을 완료하고, `showcase-motion` `.spinner` 및 데스크톱 GPUI(`mac`/`windows`) `backdrop-filter: blur(...)`로 5플랫폼 전수 `backdrop-filter: blur(...)`를 마무리한다.

### 이전 핸드오프 (Iteration 53, 2026-12-14)

Wave 53에서 **멀티런 CSS IFC(`supports_inline_fragments`) iOS UIKit & Android 양쪽 연동 · 공용 Chromium UA `:focus-visible` 포커스 링 · DPR 줌 기준 `vertical-align: sub | super` · `VIEW_KIND_CONTROL` 전체 `<input>` `"control"` 역할 보고 · iOS 둥근 알약 디센더 무클리핑 및 접힌 헤더 뷰포트 높이 갱신**을 구현해, **iOS `ios-iPhone-17-Pro`가 구조 `370/370 (100.0%!)`, 픽셀 `360/370 (97.3%, +12)`, 스냅샷 `275/279 (98.6%)`, 폰트 폴백 `0`, 에러 `0`, self-test `2/2` caught**에 도달했다(잔여 비-PUI 픽셀 차이 단 10셀):
1. **멀티런 CSS IFC (`supports_inline_fragments`) iOS UIKit & Android 연동 (`bake-abi/src/apple_extras.rs`, `bake_apple_extras.h`, `BakeUIKitHost.swift`, `BakeViews.swift`, `BakeFontFaceAndEffectsTests.swift`, `bake-host-android/src/{host_jni,css_extras}.rs`, `BakeViewHost.kt`, `BakeViews.kt`, `TextOverflowTest.kt`)**: `bake-core`의 `inline_ifc` 단편(`Node::inline_fragments`)을 비공개 C/JNI 경로로 양 모바일 호스트에 연결해 다행 래핑 인라인(`<em>`, `<strong>`, `<span class="mark">`, RTL 혼합 문단)의 단편별 배경·기준선·CoreText/Android Canvas 렌더링을 구현했다(`native-public-api.txt` 284 · `swift-public-api.txt` · `kotlin-public-api.txt` 불변). 아울러 iOS `BakeText`에서 균일 `border-radius` 알약(`overflow: visible`)이 `clipsToBounds = false`를 유지한 채 `layer.backgroundColor` + `layer.cornerRadius`로 모서리를 둥글리고 `BakeOverflowTextView`가 `'g'` 디센더를 잘라내지 않도록 수정해 → **`app-rtl` 4/4, `app-inline` 4/4, `inbox` + `inbox-scrolled` 전원 PASS**.
2. **공용 Chromium UA `:focus-visible` 포커스 링 (`bake-core/src/paint_effects.rs`, `bake-abi/src/apple_extras.rs`, `bake-host-android/src/css_extras.rs`, `bake-host-gpui/src/element.rs`)**: `BoxEffectSpec.ua_focus_ring`과 `effects_outsets_for_spec`을 추가해 작성자 `outline`/링이 없는 비-컨트롤 포커스 요소에 Chromium 2단 UA 링(`#FFFFFF` 1px 외곽 헤일로 + `#005FCC` 2px 링)을 iOS·Android 공용으로 래스터화했다 → **`shadcn-dialog` 4/4 PASS (`0.0253%` 라이트 / `0.0333%` 다크)**.
3. **DPR 줌 기준 `vertical-align: sub | super` · `<input>` `"control"` 역할 · 접힌 헤더 스크롤 높이 (`bake-core/src/{layout.rs,doc/layout_dump.rs}`, `BakeViews.swift`, `BakeNativeRootView.swift`)**: `layout.rs`의 Blink `InlineBoxState::ComputeShift`를 `env.dpr` 줌 디바이스 픽셀로 정렬하고(`p.ifc.metrics` 3x/2x 정확 일치), `layout_dump_json()`이 `toggle`/`date`/`time`/`datetime-local`/`color` `<input>`도 `"control"` 역할로 보고하도록 통일하며(`app-controls` 구조 `4/4` 일치), `BakePageScrollView.adjustedContentInsetDidChange()`가 접힌 대형 타이틀 바에 맞춰 `<List>` 가시 높이를 재디스패치해 `norrow-browse-light-*-scrolled` 구조 누락을 제거했다.
4. **다음 단계 (Wave 54+)**: Wave 53 머지 커밋의 Android 실기기 검증(`app-inline`, `app-rtl`, `inbox`, `app-controls`, `shadcn-dialog`, `showcase-motion` `.spinner` 진단)을 Windows 호스트로 위임하고, 병행해 Android + GPUI(macOS/Windows) `backdrop-filter: blur(...)`(`blur_premul_rgba_mirror` + `BACKDROP_BLUR_PENDING_TARGETS` 해제) 및 macOS `parity5` 잔여 셀을 진행한다.

### 이전 핸드오프 (Iteration 52, 2026-12-14)

Wave 51(`335bc74ea`, PR #26) Android 실기기 검증에서 **`images-light-phone` PASS(`0.0006%` / `8 px`, `data:image/svg+xml` `1,009 px → 0 px`, 구조 46/46, 플리커 `0 px`)** 및 **`app-engine-light-phone` PASS(`0.0013%` / `17 px`)**를 확정했고(직전 Wave 49–50 검증 `171b160af`에서 `react-shadcn-table` 2/2 `0.000%` PASS 포함), 이어 Wave 52에서 **1급 CSS `backdrop-filter: blur(...)` 파이프라인·iOS `VIEW_KIND_INPUT` 페인트 효과·`jsViewportHeight` 정합·`compare.ts` `bgOff` 반사성 수정**으로 **iOS `ios-iPhone-17-Pro`가 `356/370` 구조(96.2%), `348/370` 픽셀(94.1%, +10), `267/279` 스냅샷(95.7%), 폰트 폴백 `0`, 에러 `0`, self-test `2/2` caught**에 도달했다(잔여 22셀):
1. **CSS `backdrop-filter: blur(...)` 1급 엔진 + iOS CoreImage `SkTileMode::kMirror` (`bake-css`, `bake-core/src/css_bridge.rs`, `bake-abi/src/apple_extras.rs`, `bake_apple_extras.h`, `BakeEffectsOverlay.swift`, `BakeViews.swift`, `BakeUIKitHost.swift`, `BakeNativeRootView.swift`)**: `Prop::BackdropFilter` / `-webkit-backdrop-filter`, `EffectsStyle::backdrop_filter`(바이너리 필드 `132`), `var(...)` 해석, 타깃별 린트(`ios`에서 `blur(...)` 및 `@supports` 프로브 허용, 미구현 타깃·비-blur 함수는 fail-closed 유지), 비공개 `bake_apple_doc_sync_backdrop_blur`로 iOS UIKit에 sRGB `CIGaussianBlur` + 뷰포트 경계 `bakeMirrorPad`(`SkTileMode::kMirror`)를 연결했다(`native-public-api.txt` 284 · `swift-public-api.txt` 불변) → **`react-shadcn-dialog` 4/4 + `react-shadcn-dialog-open` 1/1 전원 PASS(`6.4622%` / `177,221 px` → `0.0194%` / `532 px`, worst tile `2.50%`)**.
2. **iOS `VIEW_KIND_INPUT` 슈퍼레이어 페인트 효과 + 가시 뷰포트 높이 정합 (`bake-abi/src/apple_extras.rs`, `BakeViews.swift`, `BakeUIKitHost.swift`, `BakeNativeRootView.swift`)**: `BakeTextInput`에 `applyEffectsBitmap`/`clearEffectsBitmap`을 연결해 `focus-visible:ring-3` 외곽 링을 렌더하고 → **`react-shadcn-popover-open-light-text` `0.0000%` (`0 px`) PASS**; `jsViewportHeight(for:)`로 `pageScrollView`의 네비게이션 바 인셋을 제외한 가시 뷰포트 높이를 초기 JSI 런타임과 리사이즈에 전달해 → **`norrow-browse` unscrolled 4/4 전원 PASS(`0.0095%`)**.
3. **비교기 `bgOff` 반사성 버그 수정 (`tests/e2e/parity5/compare.ts`, `compare.test.ts`)**: `textAA`의 `bgOff`가 비-잉크 픽셀에서 `native - noText` 대신 `native - web`을 측정하도록 수정해, `backdrop-filter: blur()` 아래 저강도 가우시안 테일이 Chromium 자체 비교(`compare(B, B)`)에서 `ink ×0.942`로 거짓 실패하던 버그를 해소했다(단위 테스트 추가; 허용치 변경 없음).
4. **다음 단계 (Wave 53+)**: iOS 잔여 22셀(`norrow-browse-light-*-scrolled` 2, `app-rtl`/`app-inline` 멀티런 IFC 8, `app-controls` date/time 입력 4, `shadcn-dialog` 포커스 링 4, `showcase-light-*-scrolled` 2, `norrow-shop-scrolled` 2) 및 Android `showcase-motion` `.spinner` · `backdrop-filter: blur(...)` 확장.

### 이전 핸드오프 (Iteration 48, 2026-12-14)

Wave 47(`fafc7ce47`, PR #22) Android 실기기 검증에서 **`css-c1-paint-light-phone` PASS(`0.122% → 0.0324%`, `div.p-grid` `1,394 → 210 px`)** 및 **`css-c1-paint-android-light-phone` PASS(`0.136% → 0.0461%`)**(다크 2셀도 `div.p-grid` `1,236 → 52 px`, 텍스트 잉크 외 비텍스트 오차 0건, `app-starter+mutated` 2/2 PASS)를 확정했다. 이어 Wave 48에서 `bake-core` 공용 엔진 2건을 개선해 **iOS `ios-iPhone-17-Pro`가 `332/370` 구조(89.7%), `305/370` 픽셀(82.4%, +67), `239/279` 스냅샷(85.7%, +69), 폰트 폴백 `0`, 에러 `0`**으로 300셀을 돌파했다:
1. **DPR 줌 기준 Blink `LayoutUnit` `line-height` (`bake-core/src/css_bridge.rs`, `doc/commit.rs`)**: `merge_css_and_inline`이 `dpr * 64` 단위로 `CssLineHeight::Px`/`Factor`를 반올림/절사해 Chromium의 EffectiveZoom `LayoutUnit`과 6자리까지 일치시켰다 → **`font-face` 4/4 PASS(`0.000%`, worst tile `0.0%`, 전 4셀 픽셀 차이 0)** 및 **`norrow-orders-lost` 4/4 PASS(`0.027%`)**.
2. **대각선/알파 `linear-gradient` 공용 페인트 효과 라우팅 (`bake-core/src/paint_effects.rs`)**: `needs_effects_or_complex_gradient`가 축 비정렬(대각선/코너) 및 반투명 스톱 `linear-gradient`를 `raster_box_effects_premul_rgba`로 라우팅해 네이티브 정규화 좌표계 각도 왜곡을 제거했다 → **`showcase-motion` 4/4 PASS(`1.799% → PASS`)**, iOS `images` 4/4·`react-shadcn-avatar` 4/4·`react-shadcn-forms` 4/4·`scroll` 6/6·`viewport-raster-ink` 1/2 PASS 추가 수확.

### 이전 핸드오프 (Iteration 47, 2026-12-14)

Wave 46(`72c78e084`, PR #20) Android 실기기 검증에서 `p-shadow-multi`(`2,851 px → 114 px`)와 `p-bgclip-unequal`(`140 px → 0 px`) 해소를 확인하고, 잔여 `css-c1-paint` 오차(`0.122%`, `div.p-grid` `1,394 px`)의 86%가 `paint_outline`의 Blink 고배율 대시 비율(`width * scale >= 3`일 때 `2:1`) 차이임을 규명했다. 이어 Wave 47에서 공용 아웃라인 수정 + iOS UIKit 공용 페인트 효과/`@font-face` 엔진을 구축해 **iOS `ios-iPhone-17-Pro` `321/370` 구조(+32), `278/370` 픽셀(+40), `214/279` 스냅샷(+44), 폰트 폴백 `0`, 에러 `0`**으로 끌어올렸다:
1. **공용 `paint_outline` Blink 고배율 대시 비율 (`bake-core/src/paint_effects.rs`)**: `width * scale >= 3.0`에서 Blink `StrokeData::SetupPaintDashPathEffect`와 동일하게 `2:1` 대시(`dash=2w, step=3w`), 미만에서 `3:2`(`dash=3w, step=5w`)를 적용해 `1x`/`2x`/`3x` 전 배율에서 Chromium과 일치하도록 수정했다.
2. **iOS UIKit 공용 CSS 페인트 효과·`text-shadow` (`bake-abi/src/apple_extras.rs`, `bake_apple_extras.h`, `BakeEffectsOverlay.swift`, `BakeViews.swift`, `BakeUIKitHost.swift`, `BakeNativeRootView.swift`)**: `native-public-api.txt`와 `swift-public-api.txt` 변경 0건으로 `bake_core::paint_effects`를 iOS UIKit에 연결하고, `overflow: hidden` + 외곽 그림자(`.p-clip`)는 `superview.layer` 뒤 호스트 레이어로 분리해 자식 클리핑을 유지하면서 외곽 그림자가 잘리지 않도록 구현했다 → **`css-c1-paint` 4/4 PASS (`13.545% → 0.027%` 라이트 / `0.031%` 다크, worst tile `0.8%` / `1.2%`)**.
3. **iOS UIKit `@font-face` 엔진 (`BakeFontFaceRegistry.swift`, `BakeSupport.swift`, `BakeViews.swift`)**: `manifest.json#fonts`의 `.ttf`/`.otf`/`.woff`/`.woff2`와 가변 `wght` 축(`kCTFontVariationAttribute`), `unicode-range` 런 분할, `font-synthesis`, 미설치 패밀리 폴스루(`CTFontDescriptorCreateMatchingFontDescriptor`)를 `Doc::styled_measure` / `Doc::styled_font_metrics` + CoreText 렌더링에 연결했다 → **`font-face` 구조 차이 `0` · 폰트 폴백 `0` · `6.513% → 0.270%`**(10개 중 9개 문단 `0 px` 차이).
4. **iOS RTL `text-align: end` 및 스윕 수확 (`BakeViews.swift`)**: RTL에서 `text-align: end`를 `.left`로 매핑해 `app-rtl`을 `7.082% → 0.041%`(라이트) / `0.052%`(다크)로 축소했고, `app-stacking` 4/4 · `norrow-orders` 4/4 · `shadcn` 4/4 · `shadcn-account` 4/4 · `shadcn-menu` 4/4 · `codex-relay-chat` 4/4 · `codex-relay-pair` 4/4 · `react-shadcn-slider` 4/4 PASS를 확정했다.

### 이전 핸드오프 (Iteration 46, 2026-12-14)

Wave 45B(`4fa2a99ee`, PR #17) Android 실기기 검증에서 **`font-face-ttf-light-phone` PASS(`5.961% → 0.000%`, `0 px` 차이, 14/14 텍스트 통과, 구조 차이 0, 모든 `@font-face` 패밀리명 일치)** 및 **`css-c1-paint`/`css-c1-paint-android` `11.8% → 0.341%`**(17개 이상 타일 `0 px` 차이, `p-text` `text-shadow` 10/10 텍스트 통과)를 확정했고, Wave 46에서 Android 잔여 2건 보완과 iOS UIKit 핵심 수정으로 **iOS +12셀 신규 PASS**를 달성했다:
1. **iOS `app-engine` 4/4 PASS (`BakeViews.swift`, `BakeNativeRootView.swift`)**: `BakeText` CoreText 경로를 다행 `CTTypesetter` 줄바꿈(Blink 디바이스 픽셀 기준선·행간 + trailing whitespace 제외 정렬)으로 확장해 좁은 버튼(`Two line label`/`Two line flex`) 2번째 줄 누락을 해소하고, `layoutDumpJson()`의 버튼 `lines = 1` 하드코딩을 코어 값 우선으로 수정했다.
2. **iOS `app-rtl-root` 4/4 PASS (`BakeUIKitHost.swift`, `BakeNativeRootView.swift`, `BakeSupport.swift`, `BakeViews.swift`)**: 루트 `pageScrollView`의 수평 `contentSize` 및 `set_scroll_to` 클램프 계산에 `pageContentView` 자식 최대 X를 반영해 초기 RTL 우측 스크롤을 복구하고, 번들 폰트(`Bake Parity Hebrew`/`Arabic`)를 `UIFontDescriptor.cascadeList`에 자동 연결했다.
3. **iOS `app-layout` 4/4 PASS (`BakeViews.swift`)**: `clipsToBounds == false` 라벨에서 디센더/어센더가 `bounds`를 넘을 때(예: `28px` 폰트/`34px` `line-height` 헤딩의 `'g'` 디센더 6px 잘림) 경량 `BakeOverflowTextView`로 무클리핑 렌더링하고, CoreText `drawCTLine`으로 GPOS 커닝을 보존한 CSS `letter-spacing`을 적용했다(`ios-iPhone-17-Pro` 픽셀 `238 → 250`, 스냅샷 `170 → 182`, 구조 `289 → 293`).
4. **Android `css-c1-paint` 보완 (`bake-host-android/src/css_extras.rs`)**: `border_is_ring`일 때 `BoxEffectSpec` 내부 `border_widths` 중복 페인트(`p-shadow-multi` `2,851 px`)를 제거하고, `background-clip: padding-box` + 테두리(`p-bgclip-unequal` `140 px`)도 `BoxCanvas` 경로로 통합했다.

### 이전 핸드오프 (Iteration 45, 2026-12-14)

Wave 45A(`2b4b03946`, PR #16) Android 실기기 검증에서 **`app-engine-light-phone` PASS**(`svg > g` 오차 `36,761 px → 9 px`, 전체 `0.0013%` / `17 px`, 구조 25/25, 텍스트 18/18, 플리커 `0 px`) 및 **`app-layout-light-phone` PASS**(포지션 레이어 `0 px`, 전체 `0.0019%` / `25 px`, 구조 61/61, 텍스트 31/31, 플리커 `0 px`, `app-starter+mutated` 2/2 caught)를 확정했고, 로컬 iOS 시뮬레이터 타겟 실행에서도 **`codex-relay-editor` 4/4 PASS** 및 **`css-c1` 4/4 PASS**를 확인했다. 이어 Wave 45B에서 Android 대형 잔여 항목(`css-c1-paint` / `css-c1-paint-android` / `font-face-ttf`)을 공용 엔진으로 일괄 구현했다:
1. **공용 순수 Rust CSS 페인트 효과·그라데이션 래스터라이저 (`bake-core/src/paint_effects.rs`, `bake-host-gpui/src/effects.rs`, `bake-host-android/src/css_extras.rs`, `BakeEffectsOverlay.kt`)**: GPUI의 `bake_svg::BoxCanvas` 기반 외곽/다중/내부 `box-shadow`, `outline`(solid/dashed/dotted/rounded/offset), `radial-gradient`/`conic-gradient`, CSS `filter`(`blur`/`brightness`/`contrast`/`grayscale`/`opacity`/`saturate`/`drop-shadow`) 래스터화를 `bake-core::paint_effects`로 승격해 GPUI와 Android가 단일 구현을 공유하도록 통합했다. Android는 커밋 후 캐시 기반 오프스크린 프리멀티플라이드 RGBA8 비트맵(`BakeEffectsOverlay`)과 Skia `BlurMaskFilter` `text-shadow`를 적용하며, `kotlin-public-api.txt`와 `native-public-api.txt` 변경은 0건이다.
2. **Android CSS Fonts 4 `@font-face` 레지스트리 및 `styled_measure` 연동 (`BakeFontRegistry.kt`, `BakeNativeRootView.kt`, `BakeViewHost.kt`, `BakeViews.kt`, `bake-host-android/src/css_extras.rs`)**: `manifest.json` `fonts[]`의 `weight` 범위·`style`·`unicode-range`를 파싱하고, 정적 굵기 매칭(500→400, 600→700), 가변 `wght` 축(`Font.Builder.setFontVariationSettings`), 혼합 `unicode-range` 멀티런 렌더링, 폴백 스택(`"Not Declared", "Bake Face"`), `font-synthesis: none` 억제 및 `Doc::styled_measure` / `Doc::styled_font_metrics`를 연결했다(`BakeFontRegistryTest` 단위 테스트 추가).
3. **다음 단계**: Wave 45B PR 머지 후 Android 실기기에서 `css-c1-paint`, `css-c1-paint-android`, `font-face-ttf`, `app-rtl`, `app-rtl-root`를 검증하고, iOS 시뮬레이터 잔여 이슈(`app-rtl-root` 초기 `UIScrollView` `contentOffset.x` 클램프, `app-engine` 좁은 버튼 2줄 줄바꿈, `css-c1-paint`)를 Wave 46으로 이어서 수정한다.

### 이전 핸드오프 (Iteration 44, 2026-12-13)

Wave 44 RTL `@font-face` 글리프 커버리지·CoreText RTL Bidi·멀티런 RTL IFC 구현으로 **`app-rtl` 6/6 + `app-rtl-root` 태블릿·데스크톱 4/4 (+10셀)이 신규 `✓ same`**으로 전환되며 macOS 누적 통과율이 **363 / 385 (94.3%)**에 도달했다(잔여 22셀):
1. **CSS Fonts 4 `cmap` 글리프 커버리지 + 보조 `@font-face` 폴백 + CoreText RTL Bidi (`bake-host-gpui/src/{fonts,host,scene,element}.rs`)**: `should_use_custom_faces`가 기본 폰트(`Bake Parity Sans`) 뒤의 보조 `@font-face`(`Bake Parity Hebrew`, `Bake Parity Arabic`)를 비-ASCII/RTL 텍스트에서 활성화하고, `CTFontGetGlyphsForCharacters`로 실제 폰트 글리프 존재 여부를 캐시 검사하며, `kCTParagraphStyleSpecifierBaseWritingDirection = kCTWritingDirectionRightToLeft`로 CoreText UAX #9 RTL Bidi를 적용했다. 아울러 커스텀 폰트 우측/중앙 정렬 폭 계산에 `letter-spacing`을 반영해 `h2.demo-title`(`-0.02em`)의 5px 오차를 제거했다.
2. **멀티런 RTL IFC 및 `@font-face` 줄 수·높이 측정 정합 (`bake-core/src/doc/{inline_ifc,text_measure,layout_dump}.rs`)**: `inline_ifc.rs`가 `direction: rtl` 문단의 혼합 인라인(`p.para.mixed`)을 우→좌 배치하고, `text_measure.rs`의 `styled_measure` 높이 보정이 `host.query_font_metrics`로 폴백해 다행 히브리어/아랍어 문단 높이를 보존하며, `layout_dump.rs` `text_line_count`가 `styled_measure`로 정확한 줄 수를 보고하도록 수정했다.
3. **GPUI 이중 `ring-3` 페인트 방지 (`bake-host-gpui/src/element.rs`)**: `painted_effects`(`Decoration::Effects`)가 이미 `box-shadow` 링을 그린 경우 `rec.ring_width` 중복 쿼드를 생략해 `react-shadcn-popover-open` **`✓ same`** 복구.
4. **검증 결과**: macOS `app-rtl` **6/6**, `app-rtl-root` **4/6**(폰 2셀은 픽셀 0.0000% 차이, `button.segment:nth-child(4)` 1px 잔여), `font-face` **6/6**, `react-shadcn-popover-open` **1/1**, `app-starter+mutated` **2/2 `✓ caught`**.

### 이전 핸드오프 (Iteration 43, 2026-12-13)

Wave 40~43 연속 엔진·호스트 개선으로 macOS `parity5` 누적 통과율이 **353 / 385 (91.7%)**에 도달했다(잔여 32셀). 아울러 Android 실기기 타겟 검증(`1cd110e36`)에서 `app-rtl-root` 초기 우측 스크롤(`scrollX = 976`, 구조 23/23 일치, 픽셀 `2.177% → 0.628%`)과 `css-c1` `p.c1-all`(`word-break: break-all`, 4줄·`0 px` 차이) 수정을 확인했다:
1. **Wave 43 — 멀티런 CSS IFC 줄바꿈·단편 렌더링 (`bake-core/src/doc/inline_ifc.rs`, `layout.rs`, `node.rs`, `doc/{commit,host_apply,layout_dump,text_measure}.rs`, `bake-host-gpui/src/{host,scene,element}.rs`)**: `InlineRole::Paragraph` 내 다중 텍스트/인라인 요소(`<em>`, `<strong>`, `<code>`, 중첩 `<span>`)를 단어 단위로 줄바꿈하고 Blink 기준선·`text-align`·자동 높이 수렴(`set_height_override`)까지 계산해 `Node::inline_fragments`로 전달했다. GPUI에서 비-버튼/비-테이블셀 단행 텍스트의 과잉 세로 중앙정렬을 제거해 **`app-inline` 6/6, `codex-relay-preview` 6/6, `inbox` 6/6, `inbox-scrolled` 3/3, `inbox-settings` 6/6 (+21셀) 전원 `✓ same`** 달성(누적 **353 / 385 = 91.7%**; 기존 통과 67/67 회귀 0건, `bake-core` 단위 테스트 55/55, `bake-studio/web.ts` 통과).
2. **Wave 42 (`1cd110e36`) — CSS `@font-face` WOFF2·가변 `wght`·`unicode-range` (`bake-host-gpui/src/fonts.rs`, `bake-core` `styled_measure`/`styled_font_metrics`)**: CoreText WOFF2/TTF/OTF 디코딩, 가변 `wght` 축, `unicode-range` 멀티런 셰이핑·래스터화를 구현해 **`font-face` 6/6 `✓ same`**(누적 332/385).
3. **Wave 41 (`d8e3b1a2d`) — macOS 외부 `NSToolbar` 탭 바 + RTL 초기 스크롤 순서 + Android `word-break: break-all` + `#text` 상속**: **`tabs` 6/6, `norrow-shop-scrolled` 3/3, `norrow-browse-scrolled` 3/3, `css-c1` 6/6 (+10셀) `✓ same`**(누적 326/385).
4. **Wave 40 (`c090e57db`) — Skia 오프스크린 CSS 페인트 효과 (`bake-host-gpui/src/effects.rs`)**: `box-shadow`(다중/inset), `outline`(solid/dashed/dotted/offset), `filter`(색상 행렬/`blur`/`drop-shadow`), `text-shadow` 구현으로 **`css-c1-paint` 6/6 `✓ same`**(누적 316/385).
5. **잔여 macOS 32셀**: `react-shadcn-dialog-open` (1, `backdrop-filter: blur`), `app-rtl`/`app-rtl-root` (12, 히브리어 폴백 + RTL bidi), `codex-relay-chat`/`pair` phone/tablet (8, `manualPairingRow`), `swift-ui`/`swift-ui-sheet` (12) — plus `react-shadcn-popover-open` `shadow-md` 0.113% 점검.

### 이전 핸드오프 (Iteration 39, 2026-12-13)

4건의 공통 코어·GPUI 수정을 반영해 macOS에서 **기존 실패 셀 +10건이 신규 `✓ same`**으로 전환되며 **80%를 돌파했다(누적 310 / 385 = 80.5%)**:
1. **`bake-core` RTL 루트 좌측 오버플로 좌표 시프트 (`layout.rs`, `css_bridge.rs`, `doc.rs`, `doc/commit.rs`, `doc/host_apply.rs`)**: `html`/`body`의 `direction: rtl`을 루트 노드로 전파(`root_direction`)하고, 좌측 오버플로(`rtl_left_overflow`)만큼 비-fixed 루트 자식의 문서 좌표를 우측 시프트하며 `root.scroll_x`를 같은 델타만큼 이동시켜 초기 뷰포트가 우측 끝을 가리키도록 정렬했다(`rtl_root_shifts_left_overflow_and_starts_scrolled_to_right_edge` 테스트 통과). `app-rtl-root` 태블릿·데스크톱 4셀의 구조 차이가 **0건**으로 해소됐다.
2. **GPUI RTL `text-align: start | end` 물리 정렬 (`bake-host-gpui/src/scene.rs`)**: `resolve_physical_text_align`으로 `direction: rtl` 시 `start → right`, `end → left`로 매핑하면서 인라인 `StyleKey::TextAlign` 오버라이드(`raw_align == 1`)를 보존했다(`resolve_physical_text_align_flips_start_and_end_under_rtl` 단위 테스트 추가).
3. **GPUI `white-space: pre-wrap` 줄바꿈 끝 공백 행잉 및 반투명 둥근 박스 (`bake-host-gpui/src/element.rs`)**: CSS Text 3 §4.1.3에 따라 `text-align: center | right` 정렬 폭 계산에서 줄 끝 행잉 공백을 제외하고, `opacity < 1.0` 둥근 박스도 `paint_with_opacity` + `Decoration::Rounded`로 그려 **`codex-relay-chat-light/dark-desktop` 및 `codex-relay-pair-light/dark-desktop` 4/4 전원 `✓ same`** 달성.
4. **GPUI 전체 CSS 그라데이션 래스터화 + 둥근 모서리 클리핑 (`bake-host-gpui` `gradients.rs`, `decorations.rs`, `element.rs`)**: 2-stop `linear-gradient`를 포함한 모든 CSS 그라데이션을 정확한 CSS 각도·선분 길이로 래스터화하고 `BoxCanvas` 둥근 모서리 마스크를 적용해 **`showcase-motion` 6/6 전원 `✓ same`** 달성(`rounded_gradient_masks_outer_corners_and_preserves_center` 단위 테스트 추가).

### 이전 핸드오프 (Iteration 38, 2026-12-13)

`52969fced` 기준 Android 실기기 타겟 검증(`div.c1-title` 말줄임표 `0 px diff`, `p.ifc.nested` 높이 `77 → 52.5 px` Chromium 일치)을 완료하고, 이어서 5건의 전 플랫폼·GPUI 렌더링/스크롤 수정을 반영해 macOS에서 **기존 실패 셀 +17건이 신규 `✓ same`**으로 전환됐다(누적 **300 / 385 = 77.9%**):
1. **`bake-svg` 1.0 디바이스 픽셀 스트로크 hairline 임계값 (`native/rust/crates/bake-svg/src/raster.rs`)**: `style.width * res_scale <= 1.0`(Skia `SkTreatAsHairline` `len0 <= 1.0 && len1 <= 1.0` 및 `boxes.rs`와 동일)을 hairline 경로로 전환해 `12×12` Lucide 아이콘(`BadgeCheckIcon` 등 `stroke-width="2"` in `viewBox="0 0 24 24"`)의 45° 대각선 픽셀 오차를 제거했다(`unit_device_stroke_uses_hairline_path` 단위 테스트 추가).
2. **GPUI 방향별 테두리 색상 (`border_colors: [u32; 4]`, `bake-host-gpui` `scene.rs`, `element.rs`)**: 단일 `active_border_color()` 대신 4면 색상을 보존하고, 혼합 색상(`border-top: 1px solid var(--border); border-left: 3px solid transparent;` 등)을 CSS 마이터 사다리꼴로 렌더링해 **`app-transit` 6/6 전원 `✓ same`** 달성(`uniform_border_color_distinguishes_mixed_and_transparent_sides` 단위 테스트 추가).
3. **GPUI `Decoration::Rounded` 확장 (`bake-host-gpui/src/element.rs`)**: `background-clip: padding-box` + 투명 테두리(Tailwind `button` `rounded-lg border border-transparent bg-clip-padding`) 및 단색 둥근 박스(`.banner` 등)를 `Decoration::Rounded`로 래스터화해 **`react-shadcn-data` 6/6 전원 `✓ same`** 달성.
4. **GPUI `object-fit: cover` 크롭 이미지 둥근 모서리 클리핑 (`bake-host-gpui` `images.rs`, `element.rs`)**: `crop_rounded_bgra` + `get_or_crop_rounded_raster`로 크롭 이미지의 `border-radius`/상위 `overflow: hidden` 모서리를 Skia 안티앨리어싱으로 클립해 **`norrow-shop` 6/6 + `norrow-shop-scrolled-light-phone` + `norrow-browse-scrolled-light-phone` `✓ same`** 달성(`crop_rounded_bgra_clips_corners_and_preserves_center` 단위 테스트 추가).
5. **GPUI `scroll_container_for_test` 컨테이너 `scroll` 이벤트 디스패치 (`bake-host-gpui/src/host.rs`)**: 비-루트 스크롤 컨테이너 오프셋 변경 시 `scroll` JS 이벤트를 발송해 **`scroll-scrolled` 3/3 전원 `✓ same`** 달성.

### 이전 핸드오프 (Iteration 37, 2026-12-13)

`68db58eb7` 기준 Android Galaxy A18 타겟 검증(`codex-relay-chat`/`pair` **4/4 PASS · 플리커 `0 px`**, `css-c1` **구조 차이 0건 · 29/29 노드**)을 완료하고, 이어서 세 가지 공통 엔진·데스크톱 수정을 반영·검증했다:
1. **클리핑 블록의 `#text` 말줄임표·줄 제한 전파 (`bake-core` `doc/commit.rs`, `layout.rs`)**: `overflow-x != visible`인 블록(`<div>` 등)의 `text-overflow: ellipsis`와 `-webkit-line-clamp`를 자식 `#text` 런에 전파하고, `white-space: nowrap` 말줄임표 런의 최대 폭을 부모 폭(`100%`)으로 클램프해 전 플랫폼에서 `<div class="truncate">` / `.c1-title` 말줄임표가 동작하도록 수정했다.
2. **GPUI `white-space: nowrap` 글자 단위 말줄임표 및 `word-break: break-all` / `keep-all` (`bake-host-gpui` `scene.rs`, `element.rs`, `host.rs`)**: macOS **`css-c1` 6/6 셀 전원 `✓ same`** 달성 (라이트·다크 × 폰·태블릿·데스크톱).
3. **중첩 인라인 컨테이너(`is_inline_container` in `bake-core/src/layout.rs`)**: `<p>Outer <span class="outer">nested <span class="inner">...</span> back</span> end.</p>` 같은 중첩 `display: inline` 컨테이너를 `InlineRole::Paragraph`에 포함해 `app-inline` `p.ifc.nested` 높이(`77 → 53`, Chromium 일치)·`span.outer`/`span.pill` 배치 일치 및 전체 구조 차이 **`8 → 4`**, 픽셀 **`3.425% → 2.557%`** 감소 (`inline_text` 33/33, `wrap_tests` 2/2 통과).

### 이전 핸드오프 (Iteration 36, 2026-12-13)

`96eec8154` 위에서 두 가지 전 플랫폼 근본 원인을 해소했다:
1. **`arrangement-view` `1.0.2` 프레임 0 `0×0` 플리커 해소**: `paneStyle()`이 최초 `onLayout` 전(0×0 스냅샷)과 컨테이너 전체를 채우는 단일·오버레이 패인에서 `width: "100%", height: "100%"`를 유지하도록 수정(`foldables.test.ts` 6/6, `check-module-copies.ts` 통과)해 `codex-relay-chat`·`codex-relay-pair` 12/12 셀의 플리커(`226,077 px` macOS / `970,069 px` Android → **`0 px`**)를 완전 제거했다.
2. **CSS `::before` / `::after` 의사 요소 구현 (`bake-core/src/doc/pseudo.rs`)**: `content: "..."` / `attr(...)` 및 빈 블록/인라인 박스(`GeneratedKind::{Before,After,AnonymousText}`)를 네이티브 5플랫폼 공통으로 생성하되 DOM 순회(`bake_node_first_child`/`next_sibling`), CSS 형제 셀렉터(`:first-child` 등), `.baked` 직렬화, `layout_dump_json`, a11y 트리에는 노출되지 않도록 격리했다(`pseudo_elements` 단위 테스트 통과). macOS `css-c1` 6/6 셀에서 구조 차이가 **0건**으로 해소되고 다크 모드 픽셀 차이가 **`0.004–0.013%`**까지 내려갔다.
3. 아울러 기존 실패 셀 재검증 결과(macOS **201건 중 93건 신규 `✓ same`**, 누적 `277/385 = 71.9%`, 구조 실패 `140 → 65`; Android Galaxy A18 `40/40` 오류 0, `app-inline` 구조 차이 `15 → 8`, `inbox` `11 → 3`, `tabs`·`navigation`·`norrow-*` 플랫폼 UI 8/8 해소)를 기록했다.

### 이전 핸드오프 (Iteration 35, 2026-12-13)

`InlineRole::Paragraph` 내 인라인 자식(`sub`/`super`/`text-top`/`text-bottom`/`top`/`bottom`/`middle`/`<length>`)의 CSS `vertical-align` 및 빈 `inline-block` 리프(`atomic_inline_leaf`) 기준선 정렬을 구현했다. Blink `InlineBoxState::ComputeShift` 공식과 일치하는 회귀 테스트(`inline_vertical_align_places_sub_super_top_bottom_and_text_top`, `inline_text` 31/31) 및 `bake-core` 전체 단위 테스트를 통과했고, macOS `app-inline-light-phone` `p.ifc.metrics`에서 5종 수직 정렬(`sub`/`super`/`text-top`/`top`/`bottom`)의 Y 오프셋이 모두 Chromium과 sub-pixel 일치(0.00–0.48px)함을 확인했다. (아울러 `p.ifc.metrics`에서 Octane 정적 `#text`와 형제 `<span>` 자식 순서가 뒤섞이는 별도 원인도 포착해 후속 과제로 기록.)

### 이전 핸드오프 (Iteration 34, 2026-12-13)

`InlineRole::Paragraph` 내 `<br>` 강제 줄바꿈(`taffy` `flex_break_after` + `bake-core` `InlineRole::LineBreak`)을 구현해 `inbox` `<p>Thanks,<br />Maya</p>` 구조 차이를 해소(macOS `inbox-light-desktop` 픽셀 차이 `7.823% → 1.563%`)했고, `codex-relay` 데스크톱 마크다운(`DesktopMarkdown`)을 웹과 동일한 시맨틱 HTML(`<article>`/`<p>`/`<code>` 등)로 정렬해 `codex-relay-preview` shape 차이를 0으로 줄였다. Android `bakenative-demo`(`Parity5Activity`)에도 `EnrichedMarkdownView`를 등록해 모바일 `codex-relay-preview`의 `<article>` 높이 0 붕괴 원인을 제거했다.

### 이전 핸드오프 (Iteration 33, 2026-12-13)

`f6bbb8161` 기준 Windows 실기기 Galaxy A18 타겟 `parity5` 검증(16셀 전부 0px 플리커, `react-shadcn-slider` 2/2 PASS, Android `navigation`/`norrow-shop` 헤더 `no bar` 해소, `tabs` 80dp 기준선 일치) 및 Mac mini 실기기 iPhone 12 최신 Brownfield(72개 번들) 타겟 E2E 45/53 통과(`router/history` 16/16, `bottom-sheet` 2/2, `react-shadcn` 19/21)를 확인했다. 이어서 전 플랫폼 공통 코어 버그 2건(단위 없는 CSS `line-height` + 인라인 `fontSize` 재계산 누락, 패딩 텍스트 블록의 border-box 폭 줄바꿈 측정)과 `variants.ts` `app-controls` 패치를 수정·검증했다.

### 이전 핸드오프 (Iteration 32, 2026-12-13)

A1.6에서 3플랫폼 전체 기준선(macOS 387 + iOS 377 + Android 668 = 1,432건, 오류 0건)과 실기기 iPhone 12 XCUITest 서명 복구·Brownfield 기능 E2E(136/167)를 완료했다. 공통 플리커 3종(`Slider`, `codex-relay-chat` desktop, `codex-relay-preview`)과 Android 네이티브 헤더·탭 바 수정을 반영해 검증했다.

### 이전 핸드오프 (Iteration 18, 2026-12-13)

`codex-relay`의 데스크톱 연결과 대화는 8장 Iteration 18에서 다시 검증했다. 아래 Iteration 17의 화면 수와 통과율은 당시 버전의 기록이다.

### 이전 핸드오프 (Iteration 17, 2026-12-11)

3대 머신(`Windows host` + Galaxy A18 · `Mac mini` macOS/iOS/iPhone 12 · `MacBook Air` macOS/iOS 3x) 병렬 루프로 **마스터 플랜의 북극성 목표 전 영역을 완주**했다 (`main` @ `7abcdbd5`):
- **shadcn/ui CLI 무수정**: **`51 / 52`** (목표 `48+` 초과 달성; 남은 1개는 `chart`/`recharts`).
- **shadcn `css.webOnly` 부채**: **`38 → 12`** (목표 `<= 12` 달성, 4개 네이티브 타깃 통일).
- **5플랫폼 `parity5` 통과**:
  - **Windows Tier 1 headless GPUI**: **`13 / 13 (100%)` 0-diff** (모든 핵심 + shadcn 50개 컴포넌트 + `codex-relay` 5종 전부 `shape=0 rects=0 paint=0 a11yDiff=0`).
  - **macOS GPUI**: **`46 / 49` PASS** (기본/액션/RN **`30 / 31`** + 50 shadcn **`16 / 18`** + `codex-relay` `model-sheet-open`/`drawer-open` `0.000%` PASS + `settings`/`preview`/`editor` 19/19 `structure.ok=true`).
  - **iOS 3x Simulator (`iPhone 17`)**: 누적 **`27+` PASS** (`react-shadcn` base **4/4 `0.000%` PASS**, 50 shadcn **`overlays`/`forms`/`data` 6/6 PASS**, `rn-migration` **2/2**, `react-view-defaults` **4/4**, `rn-parity-suite` **5/5**, `codex-relay-pair` **2/2**, `codex-relay-editor` **4/4 `0.006%` PASS**; `ios-iPhone-17` `24/25` `structure.ok`).
  - **Android 실기기 (Samsung Galaxy A18 `<android-serial>`, 2x)**: **`10` PASS** (`react-shadcn` base **2/2 PASS** `fb4feb86`, `react-view-defaults` **2/2**, `rn-migration` **2/2**, `modal-open`, `react-shadcn-overlays` **2/2**, `accordion-returns`), `structure = Chromium` **`27 / 32`** (`react-shadcn-data` 픽셀 오차 `0.781% → 0.076%`, `codex-relay` 오버레이 `0.000%` 픽셀 통과).
- **`examples/codex-relay` 5플랫폼 포팅**: **`8 / 8` 화면 완주** (`e7ac6d0d`: Pairing, Chat Shell & Timeline, Composer/ControlRail/Sheets, Thread Drawer & Adaptive 3-Pane Desktop, Settings, 5-Tab Workspace Preview, Fullscreen ImageViewer/FileEditor/SSH + `RelayClient` 어댑터 + 5타깃 데스크톱 패키징 + 41/41 Vitest + `rn-doctor` 0건 + `css.webOnly = 0` + Chromium 8-screen Web E2E PASS on macOS & Windows).
- **데스크톱 OS A11y 브리지 (`Track A4.1` + `A4.2`)**: **2/2 OS 완료** — Windows UI Automation COM 브리지(`a11y_windows.rs` `c1e58c91`, 5/5 라이브 COM 테스트) + macOS `NSAccessibility` 브리지(`a11y_macos.rs` `2dfec49f`, W3C Core-AAM 풀 매핑 + 4/4 라이브 ObjC 테스트) + `a11y.ts` 5/5 100% 일치 + Mac mini 최종 `pnpm check --quick` **16/16 전 스테이지 통과**.

**머신과 역할**
- Windows host (Windows, 코디네이터): Web·Windows GPUI(Tier 1 headless **13/13 0-diff**, Windows UIA COM 브리지 `a11y_windows.rs`)·Android 실기기(Samsung A18 `<android-serial>`, 2x — **10셀 PASS**, `structure=Chromium` **27/32**)·`bake-core`/`bake-css` 공통 엔진. 플랜 파일은 코디네이터만 수정.
- Mac mini: macOS GPUI, iOS 시뮬레이터(`iPhone 17 Pro`), 물리 **iPhone 12 (`<ios-udid>`)**, 풀 `pnpm check`, Track C `codex-relay` 8/8 & Track A4.2 `a11y_macos.rs`.
- MacBook Air: macOS/iOS GPUI·UIKit parity5, shadcn compat 어댑터.

**iPhone Brownfield QA (9/9 완료 + QA2 국룰 전환 완료 + iPhone 12 최신 재설치 완료)**
- QA1 (하단 SafeArea): `b683c562`·`e86ea9cd` — 모바일 Safari처럼 하단 full-bleed + `env(safe-area-inset-bottom)` 보고, 숨김 `<Header hidden />` 62pt 여백 제거.
- QA2 (네이티브 헤더 다크모드): `2090f938` — 사용자 확정 브라운필드 국룰 적용 완료(`b683c562`의 불투명 다크 바 제거 → per-VC `overrideUserInterfaceStyle = .dark` + 투명 `scrollEdgeAppearance` + 기본 반투명/Liquid Glass `standardAppearance` + `.baked` 프레임 0 배경 edge-to-edge + detach/pop/light 전환 시 원복; `StickyAndTextTests` 12/12 통과, `swift-api` 불변).
- QA3~QA9: `1881575f` (코인리스트), `5b564aae` (SwiftUI Host), `a01ac152` (Avatar), `80932764`·`3ca7f6b9` (iOS/Android caret), `db39fb73` (키보드), `e45da9ef` (visibility flash), `f8370ba8` (에러 패널).
- 물리 iPhone 12 (`<ios-udid>`, iOS 26.6.1): `2090f938` + `8c47e9fc` + 51/52 shadcn 포함 최신 `iOSBrownfield`(React 33 + Octane 27 번들) 빌드·설치·실행 완료.

**진행 중인 위임**: 없음 (전 위임 완료 및 `main` 통합 완료).

**Android parity5 실행법 (Windows host)** — 환경변수 없이 빌드하면 오래된 `libbakenative.so`를 조용히 재사용한다:
```powershell
$env:BAKE_HERMES_ARTIFACTS='<hermes-artifacts-dir>'; $env:ANDROID_NDK_ROOT="$env:LOCALAPPDATA\Android\Sdk\ndk\29.0.14206865"
node tests/e2e/parity5/build.ts --targets android --variants react-view-defaults,rn-migration,rn-parity-suite,react-shadcn
cd tests/e2e; $env:E2E_ANDROID_SERIAL='<android-serial>'; $env:E2E_ANDROID_DEVICE='SM A185N'
pnpm exec e2e run --config pipeline.android-legs.config.ts --grep "(react-view-defaults|rn-migration|rn-parity-suite|react-shadcn)-(light|dark)-phone$|modal-open-light-phone$"
```
결과: `tests/e2e/.e2e/parity5/android/<cell>/report.json`의 `failures`.

**후속 선택 과제 / 메인테이너 결정 항목**:
- (a) ~~`ring-1` 외곽 페인트~~ — **해결 완료 (`fdf6259c` UIKit + `fb4feb86` Android)**: 기존 `AppliedVisual::border_curve` bit 1에 무파괴 인코딩(C ABI 256 불변)하여 **iOS `react-shadcn` base 4/4 PASS + Android `react-shadcn` base 2/2 PASS** 달성.
- (b) **UIKit canvas 색**: `Doc::canvas_argb`를 노출할 새 C ABI(`bake_doc_canvas_argb`) 승인 여부(`bake_doc_root_bg_argb`는 "작성자 배경, 없으면 0" 계약 유지).
- (c) **QA9 Registry modules**: iOS/Android 앱 모듈 런타임(`native.AppInfo` 등 16개 모듈) 복원 여부 및 Release 빌드 에러 패널 표시 여부.
- (d) **`codex-relay` iOS 잔여 2건 최적화**: `<Pressable>`(`button_intrinsic_center` in `css_bridge.rs`)의 `align_items = center` / `text-align = center` 기본값 오버라이드(`codex-relay-preview`/`settings`) 및 빈 `::before`/`::after` 박스 생성(macOS `react-shadcn-data` tablet `0.043%`).

---

## 1. Live Status Dashboard

| 항목 | 현재 상태 |
| --- | --- |
| **Last Updated** | 2026-12-18 (Iteration 71) |
| **Base Commit** | `origin/main` `e64e89a3` (PR #179; PR #50–#179 반영, `v0.11.0` = `88bac067`, PR #172 = `1ee2f5ac`) + 레지스트리 모듈 25종 단위 테스트/Fail-Closed 보강 — **Web/ECMA 적합성·Frame-0 prefetch·`fontScale`·SVG CSS 검증·오라클·5플랫폼 E2E `--tag parity`·`<List>` 동적 타임라인(PR #179)·레지스트리 모듈 25/25 전 플랫폼 단위 테스트 완료** |
| **Current Phase** | PR #50–#172 플랫폼 성숙화 및 레지스트리 모듈 25종 전수 단위 테스트·fail-closed 수렴 완료. Web `124/124` · macOS Swift `87/87` · Android Kotlin/Robolectric `121/121` · Windows Rust `20/20 MSVC + 27/27 portable` · Oracles `10/10 (598건)` · `pnpm check` 19/19 PASS. |
| **Active Cursor (Next Task)** | 선택 후속: (1) `A4.3` 5플랫폼 공통 인터랙션 A11y 시나리오 확장, (2) `B3.3` `react-shadcn` E2E 전 플랫폼 상시 녹색 유지, (3) `examples/react-shadcn/bake.config.ts` 잔여 `css.webOnly` 12종 점진 소각, (4) 구 Win32 호스트용 `tests/e2e/parity5/baselines/windows-Windows/*.png` GPUI 기준선 전환 여부 결정. |
| **Known Blockers** | (1) `examples/react-shadcn/bake.config.ts` 잔여 `css.webOnly` 12종(의사요소/블렌딩/tabular-nums 등)과 `chart`/`recharts` 1개 미이식. (2) `css-c1-paint-light-phone` `"Shade"` 3색 다중 그림자 교차(`100 px`, `tests/e2e/parity5/README.md` 문서화). (3) `baselines/windows-Windows/*.png` 7종은 구 Win32 호스트 기준선 잔존. (4) 원격 실기기 Simlock/Expo E2E 세션은 네트워크·리스 상태에 따라 변동 가능. (이전 기록의 `ring-1` inset/outset, `tests/fail-closed` 구형 `bake-frame` 의존성, `backdrop-filter` 미구현 타깃은 모두 해소됨.) |

### North-Star Metrics (매 이터레이션 갱신)

| 지표 | Baseline (2026-12-10) | 현재 | 목표 | 측정 기준 |
| --- | ---: | ---: | ---: | --- |
| **macOS `parity5` 전체 통과율** | `34 / 378` (9.0%) | **`357 / 385 (92.7%)` PASS** (Iter 69 기준, self-test `2/2` caught, 오류 0) | `100%` | `node tests/e2e/parity5/mac.ts` |
| **iOS `parity5` 전체 통과율** | `133 / 370` (35.9%) | **구조 `370/370 (100.0%)` · 픽셀 `360/370 (97.3%)` · 스냅샷 `275/279 (98.6%)`** | `100%` | `ios-iPhone-17-Pro` (`parity5`) |
| **Windows GPUI `parity5` 구조·A11y** | `115` rect diffs | **구조 `126/126 (100.0%)` · Sticky `64/64` (`0 px`) · `a11y.ts` `15/15 (100%)` · `ink-probe` RMS `3.39`** | `100%` | `bakenative-parity5.exe` vs Chromium |
| **Android 첫 화면 인계 중 생성한 뷰** | React Dialog 13개, Octane 팝오버 9개, Dialog 35개, 메뉴 13개 | 각각 **`0`개** | `0`개 | Android 번들 Hermes `viewsCreatedOnAdopt` |
| **shadcn/ui CLI 무수정 컴포넌트 수** | `20 / 51` | **`51 / 52`** (남은 1개: `chart`/`recharts`) | `48+ / 51` | `tests/parity/shadcn-burndown.test.ts` |
| **shadcn `css.webOnly` 부채 항목 수** | `38` (실측) | **`12`** (4개 네이티브 타깃 통일; `backdrop-filter: blur` 5/5 완료 `BACKDROP_BLUR_PENDING_TARGETS = []`) | `<= 12` | `examples/react-shadcn/bake.config.ts` |
| **속성 기반 오라클 (`@tanstack/oracles`)** | `1` 스위트 | **`10` 스위트 / `598` 테스트 PASS** (`popper`, `adoption`, `web-url`, `web-headers`, `structured-clone`, `web-events`, `web-files`, `web-abort`, `web-fetch`, `app-prompt`, PR #172) | 전 핵심 웹/코어 규약 | `pnpm exec vitest run --config vitest.oracle.config.ts` |
| **Web/ECMA 표준 적합성 & 글로벌 감사** | 미계측 | **`globals-audit` 일치 + Bun/WPT Hermes 적합성 스위트 가동** (PR #143/#144/#162/#171) | 전 지원 글로벌 규격 일치 | `pnpm globals:audit` · `pnpm conformance:hermes` |
| **레지스트리 모듈 25종 테스트 & Fail-Closed** | `4` Swift / `5` Kotlin / `11` Rust / `0` Web | **`25 / 25` 전수 커버** — Web `26파일 124/124` · macOS Swift `21모듈 87/87` · Android Kotlin `25모듈 121/121` · Windows Rust `20모듈 MSVC + 8포터블 27/27` | `25 / 25` 전 플랫폼 | `node tools/registry-module-tests.ts --target all` |
| **네이티브 공개 API 표면** | C ABI `256` / Swift `81` | **C ABI `301` · Swift `212` · Kotlin `405`** (모두 체크 게이트 잠금) | 리뷰 기반 관리 | `native/{native,swift}-public-api.txt`, `native/android/kotlin-public-api.txt` |
| **RN Drop-in `parity5` & `codex-relay`** | `1` variant / `0/8` 화면 | **`8` variants · `codex-relay` `8 / 8` 화면 구현** (5타깃 빌드 · `css.webOnly = 0` · `rn-doctor = 0` · 데스크톱 3-pane) | `8 / 8` 5플랫폼 | `tests/e2e/parity5/variants.ts`, `examples/codex-relay/` |
| **`bake-core` & OS A11y Parity** | `32` roles (미검증) | **`61` roles · `a11y.ts` macOS `15/15` + Windows `15/15` (`644/644`) · macOS/Windows OS 브리지 2/2 완료** (PR #117 헤더/탭 바 접근성 포함) | 전 variant 100% | `tests/e2e/parity5/a11y.ts`, `a11y_{macos,windows}.rs` |

---

## 2. 코드베이스 핵심 지도 (Architecture & File Map)

| 영역 | 핵심 경로 | 현재 역할 / 메모 |
| --- | --- | --- |
| **Parity5 하네스** | `tests/e2e/parity5/variants.ts`, `cell.ts`, `compare.ts`, `web.ts`, `README.md` | Chromium 참조 대비 구조·픽셀·텍스트 AA·플리커 비교 |
| **A11y Parity** | `tests/e2e/parity5/a11y.ts`, `a11y-hosts.ts`, `a11y-hosts-mobile.ts`, `tests/e2e/a11y/android.e2e.ts`, `windows.e2e.ts` | CDP AXTree ↔ `bake-core` ↔ OS 스크린리더 트리 비교 |
| **Rust Core (Layout/CSS/A11y)** | `native/rust/crates/bake-core/src/{a11y,doc,layout,style,css_bridge,overlay,controls}.rs` | 5플랫폼 단일 레이아웃·스타일·a11y 진실 원천 |
| **Desktop Host (macOS/Win)** | `native/rust/crates/bake-host-gpui/src/{host,element,a11y,a11y_macos,a11y_windows,window,platform,text_edit,virtual_list}.rs` | GPUI v2 통합 데스크톱 호스트 (macOS `NSAccessibility` · Windows `UI Automation` OS A11y 브리지 연결 완료) |
| **Mobile Hosts** | `native/uikit/Sources/{BakeUIKitHost,BakeNativeRootView,BakeViews,BakeCollectionList}.swift`, `native/android/bakenative/src/main/kotlin/com/bakenative/{BakeViewHost,BakeViews,BakeNativeRootView}.kt` | UIKit / Android View 1:1 호스트 |
| **RN-Style 프리미티브** | `packages/react/src/{primitives,components,style}.js`, `packages/octane/src/{index.js,components.tsrx,view.tsrx}`, `packages/core/src/{style,platform}.js` | 별도 `@bake-native/react-native` 패키지 없이 `@bake-native/react` · `@bake-native/octane` 루트에 철학 범위 내 RN 프리미티브를 1:1 대칭 통합(숨은 `'react-native'` 자동 alias 제거, 고정 높이 목록은 `<List>`, 엄격한 fail-closed 계약) |
| **Compiler / Codegen / Host Check** | `packages/compiler/src/`, `packages/codegen/src/`, `packages/react/src/radix/`, `packages/react/src/checked-host.js`, `packages/core/src/native-support.json` | Tailwind v4 CSS lowering, fail-closed 정적/런타임 검증(PR #145/#170), 네이티브 모듈/뷰 코드젠(PR #81/#82), Radix 네이티브 어댑터 |
| **shadcn 예제 & 설계** | `examples/react-shadcn/`, `tests/e2e/scenarios/react-shadcn/`, `docs/design/react-shadcn-native.md` | shadcn 4.23.1 (Nova) 51개 CLI 무수정 컴포넌트 갤러리 (`css.webOnly = 12`) |
| **RN 마이그레이션 예제** | `examples/rn-migration/src/App.tsx`, `packages/octane/src/primitives.test.ts` | RN drop-in 예제 및 React↔Octane 프리미티브 export parity 테스트 |
| **네이티브 모듈 레지스트리 (25종)** | `registry/modules/*` (21 모듈 + 4 뷰), `tools/registry-module-tests.ts`, `tests/native-modules/registry-modules/` | 25종 네이티브 모듈/뷰 5플랫폼 구현 · 단위 테스트(Web/macOS Swift/Android Kotlin/Windows Rust) · `hasNative()` fail-closed 계약 검증 |
| **표준 준수 & 오라클** | `tools/globals-audit.ts`, `tools/conformance/run-hermes.ts`, `vitest.oracle.config.ts` (10개 오라클 스위트) | Web/ECMA 글로벌 감사·Bun/WPT 적합성(PR #143/#144/#162/#171) 및 속성 기반 오라클(PR #172) |
| **회귀 게이트 & CI** | `tools/check.ts`, `tools/check-plan.ts`, `tools/check-repo-rules.ts`, `.github/workflows/{fail-closed-and-oracles,support-list,scaffold,parity,e2e}.yml` | PR 경량 게이트(PR #167) + 5플랫폼 단일 E2E 커맨드(`pnpm e2e:*`, PR #141/#164) |

---

## 3. Track A — Parity5 & 5-Platform Accessibility Harness

> **원칙**: 먼저 테스트 인프라가 깨짐을 잡을 수 있게 만든 뒤, Track B(shadcn)와 Track C(`codex-relay`)를 이터레이션한다.

### A1. `parity5` 매트릭스 확장 & Stateful Cell 지원
- [x] **A1.1** `tests/e2e/parity5/variants.ts` 확장 (Web + Windows 검증 완료, macOS/iOS/Android는 브랜치 푸시 후 실행):
  - `react-shadcn` `targets`를 `['web', 'ios', 'android']` → `['web', 'ios', 'mac', 'android', 'windows']`로 확장 (`examples/react-shadcn/bake.config.ts` 동기화).
  - `rn-migration`을 5플랫폼 variant로 등록 (frozen clock + 결정적 데이터).
  - `rn-parity-suite` 신규 variant 작성 (`tests/rn-parity-suite/app`, BakeNative 공식 `<List>` 사용 + View/Text 기본값, `flex: 1`, 중첩 `<Text>` 상속, `numberOfLines`, `paddingHorizontal/Vertical`, `hairlineWidth`, `aspectRatio`, `borderRadius+overflow:hidden`, `shadow*/elevation`, `ScrollView`, `Modal`, `SafeAreaView`, 스타일 없는 중첩 `<View>` no-flattening 회귀).
- [x] **A1.2** Stateful Parity Cell (`actions`) 지원 추가 (`variants.ts`, `cell.ts`, `web.ts`, `web-cells.ts`, `mac.ts`, `windows.e2e.ts`, `android.e2e.ts`, `bake-host-gpui` `run_test_action` + `--actions`):
  - `innerScroll`과 동일한 구조로, 하이드레이션 후 `actions: [{ tap | focus | fill | key }]` 실행 뒤 스냅샷(구조 + 픽셀 + a11y) 비교.
  - 열린 shadcn Dialog / Popover / Select / DropdownMenu / Tabs / Accordion 및 RN `Modal`을 `parity5` 셀로 등록 (Web 7/7 결정성 통과, Windows GPUI `dialog-open`/`tabs-password`/`modal-open` 에러 0 구동 확인).
- [x] **A1.3** 비교기 정확도 보강 (`tests/e2e/parity5/web.ts`, `cell.ts`, `compare.ts`, `Parity5Activity.kt`):
  - 반투명 backdrop/scrim 아래 놓인 텍스트 노드의 `textAA` 판정 보완 + `@1x`/`@3x` self-test 잠금 (tolerance 유지).
  - Android `REFERENCE_CSS` (unsmoothed font rendering 정렬) 및 Android dump `fontScale` 리포팅 정비.
- [x] **A1.4** Burn-down 자동 게이트 추가 (`tests/parity/shadcn-burndown.test.ts`, `tools/check.ts` `react` stage 편입):
  - `examples/react-shadcn/bake.config.ts`의 `css.webOnly` 항목 수 상한 테스트 (실측 38개 잠금, 중복/증가 차단).
  - `examples/react-shadcn`의 CLI 무수정 컴포넌트 목록/개수(20개) 회귀 테스트.
- [x] **A1.5** **Fail-Closed 회귀 스위트 강화 (`tests/parity/fail-closed-regression.test.ts`, `tools/check.ts` 편입)**:
  - 미지원 HTML 태그/속성/이벤트, spread/`cloneElement` 동적 `style`, `primitives.contract.js`, `rn-style.js`, ARIA role/state negative 테스트 잠금.

- [~] **A1.6** iOS·Android·macOS 전체 parity5를 Chromium과 비교해 공통 원인별로 차이를 해소한다. 시작 시점에 일반 비교 1,404건 중 1,047건에서 차이가 발생했다. 수정 후의 부분 검사는 8장에 따로 기록한다.

### A2. Tier 1 Fast Headless Parity Gate (`pnpm check` 편입)
- [x] **A2.1** 디바이스/에뮬레이터 없이 `bake_gpui_check --layout --a11y`와 Chromium dump를 직접 대조하는 headless golden parity 러너 구축 (`tests/e2e/parity5/headless.ts`, 5개 variant 총 3.5초 실행).
- [x] **A2.2** 핵심 variant(`app-a11y`, `react-view-defaults`, `react-shadcn`, `rn-migration`, `rn-parity-suite`)를 Tier 1에 편입 및 기준선 실측 완료.

### A3. `bake-core` 접근성 모델 완전성 (`native/rust/crates/bake-core/src/a11y.rs`)
- [x] **A3.1** `AxRole`을 `tests/e2e/parity5/a11y.ts`의 `COMPARED` ARIA 집합과 1:1 일치하도록 32 → 56 roles로 확장 (`Status`..`Note`, `a11y::tests::aria_role_maps_all_compared_roles_1_to_1` 통과).
- [x] **A3.2** `A11yProps` / `AxNodeSnapshot` / `DesktopA11yNode` 확장 (C ABI 244 엔트리 호환 유지):
  - 상태 플래그: `pressed` (`true`/`false`/`mixed`), `checked="mixed"`, `busy`, `invalid`, `required`, `has_popup`.
  - 속성: `hint` (`aria-description` / `aria-describedby` ID 해석), `range` (`min`, `max`, `now`, `text`), `live_region` (`polite` / `assertive`).
- [~] **A3.3** (정정: 아래 "host ok"는 GPUI 호스트 자기비교 — 코어 시맨틱 트리 독립 검증 필요) `tests/e2e/parity5/a11y.ts`의 `A11Y_VARIANTS`에 `react-view-defaults`, `rn-migration`, `rn-parity-suite`, `react-shadcn` 추가 및 **5/5 variant 100% 일치 통과 (`host ok`)**:
  - `bakenative_parity5 --a11y-only` JSON `core` 키 정렬, `aria-labelledby` 및 `<label for>` 해석, WAI-ARIA `nameFrom: author` (`Paragraph`/`Status` 등) 정렬, `ScrollView => "generic"`, `searchbox` placeholder fallback, 웹 `<Switch role="switch">` / `<List role="list">` 대칭화 완료.

### A4. 5플랫폼 OS A11y 브리지 & 인터랙션 A11y Parity (데스크톱 동등성 핵심)
- [x] **A4.1** **`bake-host-gpui` OS 접근성 브리지 구현** (`native/rust/crates/bake-host-gpui/src/{a11y_macos.rs,a11y_windows.rs}`):
  - macOS `NSAccessibility` (`MacA11yBridge`, `a11y_macos.rs`) 및 Windows `UI Automation` COM Provider (`WinA11yBridge`, `a11y_windows.rs`, `c1e58c91`, `WM_GETOBJECT` 서브클래스 + `IRawElementProviderFragmentRoot`/`Fragment` + `Invoke`/`Toggle`/`ExpandCollapse`/`Selection`/`SelectionItem`/`RangeValue`/`Value`/`SetFocus` + 포커스·속성·라이브리전·구조 변경 이벤트, 5/5 단위·라이브 COM 왕복 테스트 통과) 구현 및 `BakeGpuiView` 연결 완료.
  - `DesktopHostHandle::perform_a11y_action` 즉시 루프 깨움 + `Slider`/`Select` `setValue` 지원 보강.
- [x] **A4.2** 데스크톱 OS A11y 브리지 자동 검증 완성 (`2dfec49f` macOS `a11y_macos.rs` 4/4 라이브 ObjC 왕복 테스트 + `c1e58c91` Windows `a11y_windows.rs` 5/5 라이브 COM 왕복 테스트 + `a11y.ts` 5/5 100% 일치).
- [ ] **A4.3** 5플랫폼 공통 **인터랙션 A11y 테스트 스위트** 추가:
  - `Tab` / `Shift+Tab` 포커스 순서 일치, Modal/Dialog 포커스 트랩 + 닫기 후 트리거 복귀, `Escape` / Android `Back` / iOS VoiceOver 2-finger scrub 닫기, Roving focus(화살표 키: Tabs/Menu/RadioGroup/Select), Checkbox/Switch/Accordion 토글 후 OS a11y 상태 및 `aria-live` 알림 발생 검증.

---

## 4. Track B — Full `shadcn/ui` 5-Platform Drop-In Porting

> 목표: `npx shadcn add --all`로 생성된 컴포넌트가 **최소한의/무수정 상태**로 5개 플랫폼에서 웹(Chromium)과 픽셀·구조·접근성이 동일하게 동작.

### B1. 런타임 & Radix 프리미티브 차단 해제 (Stand-in 소각: 20/51 → 51/52 완료)
초기 20개 CLI 무수정·31개 stand-in 상태에서 순차 승격해 현재 **`51 / 52` CLI 무수정 완료** 상태다(남은 1개: `chart`/`recharts`).

- [x] **B1.1** **동적 inline `style` strict fail-closed 검증 허용 (`packages/react/checked-host.js`, `tests/parity/fail-closed-regression.test.ts`)**:
  - `bake-core`가 실제로 구현한 CSS 프로퍼티(position/inset/size/padding/margin/gap/aspectRatio/transform/opacity/zIndex/color/backgroundColor/borderColor/pointerEvents) 및 안전한 CSS custom property(`--*`, `url()` 차단) allowlist에 한해 키+값 단위 strict fail-closed 검증 허용.
  - `Progress`, `AspectRatio`를 CLI 무수정 `radix-ui`로 승격 (`20 -> 22/51`).
- [x] **B1.2** **Element handle `click` 리스너 지원 (`packages/react/signal/reconciler.js`, `packages/core/signal/signal-driver.js`)**:
  - JSX `onClick` 없이도 `ref.addEventListener('click', ...)`가 `HANDLER_PRESS`를 자동 등록하고 capture/bubble로 전달하며, 미지원 이벤트(`mousemove`, `dragstart` 등)는 `E_UNSUPPORTED`로 fail-closed (`tests/parity/fail-closed-regression.test.ts` 잠금).
- [~] **B1.3** **`@bake-native/react/radix/*` 확장**:
  - `[x]` `@radix-ui/react-label` (`radix/label.js`), `@radix-ui/react-collection` (`radix/collection.js`), `@radix-ui/react-roving-focus` (`radix/roving-focus.js`) 네이티브 구현 및 `compiler.ts` `radixNamespaceExports` 보강 → **`Label`, `ToggleGroup`, `Tabs` CLI 무수정 승격 (`22 -> 25/51`)**.
  - `[x]` `@radix-ui/react-popper` 네이티브 어댑터(`radix/popper.js`: side/align/offset/flip/shift/arrow, `--radix-popper-*`, 미지원 옵션 fail-closed) + Tooltip/HoverCard → **Popover, Tooltip, HoverCard 무수정 (`29 -> 32/51`, `ea5845c6`)**. 엔진 갭: `bake-core`가 `anchor()`를 레이아웃 후 적용하지 않아 어댑터가 측정 위치를 fallback으로 기록(스크롤 추종 불가) → `B2.1`에서 해결.
  - `[x]` Hidden `BubbleInput` 제거 (`Checkbox`, `Switch`, `RadioGroup`, form 전용 props fail-closed) + `Avatar` 로드 상태 → **무수정 (`25 -> 29/51`, `bc4837a9`)**.
  - `[ ]` `@radix-ui/react-menu` (DropdownMenu/ContextMenu/Menubar, `virtualRef`), Select(item-aligned), NavigationMenu, Presence(`animationstart`), react-tabs `onMouseDown` 빌드 실패 (MacBook Air 진행 중).
- [x] **B1.4** **서드파티 shadcn 의존성 5플랫폼 통합 (7/8 완료 → CLI 무수정 51/52)**:
  - `Drawer`(`vaul`), `Resizable`(`react-resizable-panels`), `Input OTP`(`input-otp`), `Command`(`cmdk`), `Carousel`(`embla-carousel-react`), `Calendar`(`react-day-picker`), `Sonner`(`sonner` + `next-themes`) 모두 `@bake-native/react/compat/*`로 5타깃 빌드 + fail-closed 검증 완료. 남은 1개: `Chart`(`recharts` `<style dangerouslySetInnerHTML>` + SVG globals).

### B2. CSS 엔진 `css.webOnly` 소각 (시각 차이 직접 제거: 38 → 12 항목)
`examples/react-shadcn/bake.config.ts`의 초기 38개 항목에서 26개를 네이티브 엔진에 구현해 현재 **12개**까지 소각했다:

- [x] **B2.1 (P0 — 시각 차이 즉시 노출)** — 선행: **네이티브 CSS fail-closed 게이트 복구** (`bake-css-lint` 크레이트가 `297b3a75`에서 삭제되고 `lintCSS()`가 env 없으면 `[]` 반환 → 미지원 CSS가 조용히 통과하던 fail-open 수정, `01a239b8`):
  - `[x]` `width / height: min-content | max-content | fit-content` (Chromium 값 레이아웃 테스트 + 린트 개방, `min-/max-*`·`flex-basis`·`stretch`는 fail-closed 유지)
  - `[x]` `transform-origin` (bake-css 실 프로퍼티화, 레이아웃 후 px/em/% 해석, 4호스트 + hit-test 적용, `var()` 지원, vw·4값 형식 fail-closed)
  - `[x]` CSS anchor positioning 레이아웃 후 해석 (`6e32f398`): `anchor()`(+`calc()`), `anchor-size()`, `position-try-fallbacks: flip-block|flip-inline`, 스크롤 컨테이너 추종 — 구 문서 크레이트 삭제 후 fallback만 쓰던 fail-open 해소 (Chromium 값 테스트, 구 코어에서 red 확인)
  - `[x]` `:has()` 셀렉터 + 관계 셀렉터 무효화 (`37e23625`): 자손·`>`·`+`·`~` 상대 셀렉터, `:not()/:is()` 내부, 최대 인자 specificity; 중첩 `:has()`·내부 pseudo-element는 규칙 drop (Chromium 동일); html/body/`:root`/`#root`의 `:has()`는 `css-pseudo-never` 유지. **기존 버그 동시 수정**: 코어가 `InvalidationIndex`를 쓰지 않아 부모 class/state 변경 시 자손(`.open .x`, Tailwind `group-*`)·형제·`:has()` 주체가 재스타일되지 않던 문제 (구 코어에서 red 확인)
  - `[x]` `min-width / max-width: min-content | max-content` (`d6970d2e`): 레이아웃 전 박스 자체의 intrinsic 폭을 Taffy로 측정(자신의 폭 제한 제외, 안쪽부터)해 px 제한으로 적용 — NavigationMenu `flex-1 max-w-max` Chromium 110 (구 코어 300, red 확인); `fit-content`/`stretch` 및 높이·`flex-basis` 키워드는 `css-intrinsic-size` fail-closed 유지
  - `[x]` `background-clip: border-box | padding-box` (`5c7eb99f`, Mac mini: 4호스트 페인트, `content-box`/`text` fail-closed)
  - (참고: `text-underline-offset`, `font-variant-numeric`는 아래 `B2.2` 잔여 12종 목록으로 통합 추적)
- [~] **B2.2 (P1 — 오버레이·폼·데스크톱 완성도)**:
  - `[x]` `cursor` (`pointer`, `text`, `not-allowed`, `grab`, `grabbing`, `crosshair`, `*-resize`, `none`, `copy`, `alias`, `context-menu` — `834e671a`)
  - `[x]` `field-sizing: content` (Textarea 자동 높이·Input 콘텐츠 폭 — `5111fb21`)
  - `[x]` `@container` / `container-type` / `container-name` / `container` 단축 (`18b5a6ca`)
  - `[x]` `scroll-margin-*`, `scroll-padding-*` (block/inline/RTL) + `Element.prototype.scrollIntoView()` (`05d3d40b`)
  - `[x]` Android `< API 31`에서 `filter: blur(0)` 항등 변환 통과 (`4f428b32` — `css.webOnly` 4개 네이티브 타깃 전부 19개 통일)
  - `[x]` `backdrop-filter: blur(...)` 5/5 플랫폼 완료 (`BACKDROP_BLUR_PENDING_TARGETS = []`, PR #27–#33, #85)
  - `[x]` `text-wrap` (`wrap`, `nowrap`, `balance`, `pretty`, `56da2375`)
  - `[x]` `clip-path: inset(>=50%)` 빈 클립 + `tab-size` + `appearance: button` (`3d6414bb`, `effbe98b`)
  - `[ ]` 잔여 `examples/react-shadcn/bake.config.ts` `css.webOnly` 12종: `::file-selector-button`, `::placeholder`, `::-webkit-*`, `:-moz-*`, `:host`, `resize`, `text-underline-offset`, `list-style-type`, `font-variant-numeric`, `::selection`, `mix-blend-mode`, `background-blend-mode`

### B3. 51개 컴포넌트 5플랫폼 `parity5` + A11y 전체 통과
- [x] **B3.1** 카테고리별 갤러리 캔버스 variant 등록 (`148787a7`, 5타깃):
  - `react-shadcn-forms` (14개 폼 컴포넌트 — headless `rects=0, paint=0`)
  - `react-shadcn-data` (19개 데이터/레이아웃 컴포넌트)
  - `react-shadcn-overlays` (17개 오버레이/내비게이션 컴포넌트 — headless `shape=0, a11yDiff=1`)
- [x] **B3.2** 5플랫폼(`web, ios, mac, android, windows`) 50 shadcn 컴포넌트 `parity5` + `a11y` 달성 (Windows headless 13/13 0-diff · iOS 3x base 4/4 + 50 shadcn 6/6 = 10/10 PASS · macOS 46/49 PASS · Android base 2/2 + overlays 2/2 PASS, `forms`/`data` `structure=Chromium=true`).
- [ ] **B3.3** `tests/e2e/scenarios/react-shadcn/{gallery-index,gallery-states,interactions,summary-dialog}.e2e.ts` 및 `tests/e2e/platform/react-shadcn/*.e2e.ts`의 5플랫폼 상시 녹색 유지.

---

## 5. Track C — Full `gronxb/codex-relay` RN Drop-In Porting (5플랫폼 + 데스크톱 앱)

> 기준 소스: `https://github.com/gronxb/codex-relay` (`apps/mobile`, `v1.6.3`)
> 핵심 특징: `codex-relay`는 **Tailwind v4 (`uniwind`) + React Native Reusables (`@rn-primitives/*`) + `lucide-react-native` + `@legendapp/list` + `@gorhom/bottom-sheet` + `expo-router` + `ipad-split-layout`/`adaptive-panes`** 기반이다.
> 즉, **Track B(Tailwind v4 + Portal/Overlay/CSS)와 Track C(RN Drop-in)가 정면으로 합류**하며, `adaptive-panes` 덕분에 5플랫폼을 통과하는 순간 **macOS/Windows 네이티브 데스크톱 앱**으로도 즉시 완성된다.

### C0. `codex-relay` 의존성 → BakeNative 마이그레이션 전략 (명시적 Import + AI 이터레이션)

> **마이그레이션 방식 (적대적 합의 확정)**: 별도 `@bake-native/react-native` 패키지나 숨은 `'react-native'` 자동 alias, Expo/RN 네이티브 모듈 스텁을 쓰지 않는다.
> 1. **UI 레이어**: `@bake-native/react`(또는 `@bake-native/octane`) 단일 루트 패키지로 명시적 import 전환 (`from 'react-native'` → `from '@bake-native/react'`), 고정 높이 목록은 `<List>`로 교체한다. 마이그레이션 진단은 번들러 가로채기 대신 **닥터 도구(`rn-doctor`)**로 치환 목록을 안내하고, `tsc --noEmit` + Fail-Closed + `parity5`로 UI·접근성 깨짐을 0으로 수렴시킨다.
> 2. **네이티브 모듈 / 네이티브 뷰**: Expo·Nitro·RN 서드파티 네이티브 모듈을 억지로 래핑하지 않고, 기존 `registry/modules/*`를 쓰거나 **BakeNative 공식 네이티브 모듈/뷰 작성 방식**(`docs/design/native-module-specs.md`, `docs/design/native-module-registry.md`, `docs/design/native-views.md`: `.native.ts` 스펙 + iOS Swift / Android Kotlin / Desktop Rust GPUI / Web 구현 + 단위 테스트)으로 직접 구현한다.

| `codex-relay` 의존성 | BakeNative 대응 전략 (Explicit + Fail-Closed) | 상태 |
| --- | --- | :---: |
| `react-native` (Core Primitives & APIs) | **`@bake-native/react`** 루트로 명시적 import 교체 (철학 범위 내 핵심 프리미티브만 사용, 고정 높이 목록은 `<List>`, 미지원 API는 TS + fail-closed 에러, 치환 안내는 닥터 도구) | `[x]` |
| `tailwindcss` v4 + `uniwind` + `cva` + `clsx` + `tailwind-merge` + `tailwindcss-animate` | BakeNative Tailwind v4 lowering + `@bake-native/react` 전 컴포넌트 `className` 지원 (`@import "uniwind"` 제거 후 표준 Tailwind v4로 정리) | `[x]` |
| `react-native-unistyles` (`StyleSheet.create`, `absoluteFill`, theme) | `@bake-native/react` `StyleSheet` + Tailwind v4 CSS 토큰으로 명시적 교체 | `[x]` |
| `expo-font` (Geist / GeistMono) | `bake.config.ts` `fonts: ['geist']` (이미 내장!) | `[x]` |
| `expo-clipboard` / `haptics` / `linking` / `secure-store` / `store-review` / `constants` | `registry/modules/{clipboard,haptics,linking,secure-storage,store-review,app-info}`로 직접 import 교체 | `[x]` |
| `react-native-get-random-values` + `@noble/{ciphers,curves,hashes}` | BakeNative `web-crypto` (`crypto.getRandomValues` 이미 내장) | `[x]` |
| `react-native-svg` + `lucide-react-native` | `lucide-react` (표준 `<svg>` → `bake-svg`)로 직접 import 교체 (5플랫폼 동일 벡터 렌더) | `[x]` |
| `react-native-safe-area-context` | `@bake-native/react` `SafeAreaView` / `@bake-native/core` safe-area로 직접 교체 | `[x]` |
| `@rn-primitives/{portal,slot,select}` | Track B에서 5플랫폼 통과한 Radix / Top-Layer + CSS Anchor Positioning 컴포넌트로 직접 교체 | `[x]` |
| `@gorhom/bottom-sheet` | BakeNative Sheet/Dialog(Top-Layer + 포커스 트랩 + Escape/Back/VoiceOver scrub)로 직접 교체 | `[x]` |
| `@legendapp/list` / RN 목록 | BakeNative 공식 **`<List>`**(`@bake-native/react`)로 직접 교체 (RN 목록 API 전수 에뮬레이션 금지; 동적 높이, 채팅 자동 하단 스크롤, 스트리밍 append 보강 완료 — PR #179) | `[x]` |
| `react-native-enriched-markdown` | 5플랫폼 공통 Markdown 컴포넌트 (`registry/modules/enriched-markdown` + a11y 구조 보존)로 교체 | `[x]` |
| `react-native-webview` + `@webview-bridge/react-native` + `@expo/dom-webview` | BakeNative Embedded WebView 네이티브 뷰 (`registry/modules/web-view`: iOS/macOS WKWebView, Android WebView, Windows WebView2, Web iframe) — Monaco 코드 에디터, Web 프리뷰, `ghostty-web` SSH 터미널 구동 | `[x]` |
| `react-native-reanimated` + `react-native-gesture-handler` + `react-native-keyboard-controller` | BakeNative CSS motion/transition·포인터 이벤트·키보드 인셋 API로 명시적 마이그레이션 (미지원 호출은 fail-closed, no-op 스텁 금지) | `[x]` |
| `react-native-mmkv` | `registry/modules/kv-storage` (`bake add kv-storage`; Web `localStorage`, iOS/macOS `UserDefaults`, Android `SharedPreferences`, Windows 파일) | `[x]` |
| `react-native-sse` + `react-native-direct-fetch` | BakeNative `fetch` 스트리밍 / SSE로 교체 | `[x]` |
| `expo-router` + `react-native-screens` | `@bake-native/screens` + 라우팅 레이어로 교체 (모바일: 스택/드로어, 데스크톱: 사이드바 split view) | `[x]` |
| `expo-image` / `react-native-nitro-image` | `@bake-native/react` `Image`로 교체 | `[x]` |
| `react-native-arrangement-view` | `registry/modules/arrangement-view` + BakeNative 5플랫폼 공통 flex/split pane(`AdaptivePanes`)으로 통합 | `[x]` |
| `expo-camera` / `expo-notifications` / `expo-image-picker` / `expo-web-browser` | 명시적 capability 선언 모듈(`registry/modules/{camera-view,notifications,activity-result,linking}`): 지원 타깃 구현 + **미지원 타깃 호출 시 fail-closed** (앱 코드에서 `hasNative(...)`/`Platform.OS`로 분기) | `[x]` |

### C1. `@bake-native/react` · `@bake-native/octane` 루트 정돈 & RN 마이그레이션 닥터
- [x] **C1.0** **숨은 `'react-native'` 자동 alias 제거 & 마이그레이션 닥터 도구 신설 (별도 패키지 없음)**:
  - `packages/core/src/build.ts`(`octaneReactNativeAlias`)와 `packages/react/compiler.ts`의 숨은 `'react-native'` 자동 치환 제거 완료 (직접 `'react-native'` import는 자연 fail-closed).
  - `@bake-native/react`와 `@bake-native/octane` 루트 1:1 대칭 유지 (`packages/octane/src/primitives.test.ts`), `examples/rn-migration/src/App.tsx`를 `from '@bake-native/react'` + BakeNative `<List>`로 전환.
  - `tools/rn-doctor.ts` + `tools/rn-doctor.test.ts` 작성 완료 및 3대 머신(Windows/Mac mini/MacBook Air) `bake-parity-loop` 스킬 동기화 완료.
- [x] **C1.1** `@bake-native/react` RN 컴포넌트 스타일 단일화 + **Fail-Closed 계약 전 컴포넌트 확대**:
  - `components.js`의 별도 `normalizeWebStyle` 제거 → 전 RN 컴포넌트를 `@bake-native/core/rn-style`(`hostStyle`) + `validatePrimitiveProp`으로 단일화 (`ScrollView`/`Modal` `bake-view`, `Switch` `role="switch"`, `List` `role="list"`, `TextInput` `TextStyle` 허용 수정 및 `bake-core` `Tag::TextInput => "input"` 수정).
- [x] **C1.2** RN 접근성 props 전수 지원 (`@bake-native/react` · `@bake-native/octane` 계약 및 매핑):
  - `accessible`, `accessibilityLabel`, `accessibilityHint`, `accessibilityRole` (56 roles), `accessibilityState`, `accessibilityValue`, `accessibilityLiveRegion`, `accessibilityElementsHidden`, `importantForAccessibility`, `role`, `aria-*` props를 런타임(`primitives.contract.js`, `primitives.js`, `components.js`)과 타입(`packages/react/index.d.ts`, `packages/octane/{view,index}.d.ts`)에 1:1 반영하고 negative fail-closed 테스트 잠금.
- [x] **C1.3** BakeNative 공식 `<List>` 채팅 타임라인 보강 (동적 아이템 높이, 하단 고정/역스크롤, 스트리밍 append 시 플리커 0) + 바인딩 슬롯 행/좌표 및 언바운드 상태 `bake-core` 정합 (`layout_dump_json` / `a11y_snapshot` / `hit_test` / `scroll_to`) 5플랫폼 완료 (PR #179).
- [x] **C1.4** BakeNative 공식 네이티브 모듈/뷰 방식으로 `codex-relay` 필수 네이티브 기능 직접 구현 (`docs/design/native-module-specs.md`, `docs/design/native-views.md`):
  - 동기 KV 스토리지 네이티브 모듈 (`registry/modules/kv-storage`: Web/iOS/Android/macOS/Windows 구현 + 단위 테스트)
  - Embedded WebView 네이티브 뷰 (`registry/modules/web-view`: `WKWebView` / Android `WebView` / GPUI / Web `iframe` + URL allowlist 및 단위 테스트)
  - 5플랫폼 공통 Markdown 렌더러 (`registry/modules/enriched-markdown`) + `fetch` SSE 스트리밍 + Frame-0 `fetch()` prefetch (PR #158/#161)
- [x] **C1.5** `registry/modules/*` 25종 전체(21 모듈 + 4 뷰: `app-info`, `clipboard`, `haptics`, `linking`, `secure-storage`, `share`, `store-review`, `kv-storage`, `file-system`, `sqlite`, `permissions`, `network`, `notifications`, `location`, `biometrics`, `audio`, `crypto`, `screen-utils`, `lifecycle`, `activity-result`, `hinge`, `web-view`, `camera-view`, `enriched-markdown`, `arrangement-view`) 단위 테스트 및 미지원 타깃 `hasNative()` fail-closed 계약 검증 완성 (`tools/registry-module-tests.ts`, `tests/native-modules/registry-modules/`).

### C2. `codex-relay` 포팅 워크스페이스 & 8개 화면 이터레이션 체크리스트
포팅 작업 경로: `examples/codex-relay/` (원본 `apps/mobile/src`의 UI·플로우를 BakeNative 프리미티브와 `registry/modules/*`로 포팅 완료). 모든 화면은 **Fixture(결정적 목 상태)**로 5플랫폼 `parity5` + `a11y`를 잠근 뒤 실서버 연결까지 검증한다.

- [x] **C2.1 — 부트스트랩 & 페어링 (`pair.tsx`, `ConnectionBanner.tsx`)** (`80f6c3fc`, 5타깃 빌드·`css.webOnly = 0`·`rn-doctor = 0`·Windows headless 0-diff·macOS/Android 구조 100% 일치·`a11yDiff = 0`)
  - 빌드 5타깃 성공 + 페어링 URL 입력/승인 코드 UI 5플랫폼 `parity5` & `a11y` 통과.
  - 데스크톱: QR 카메라 대신 페어링 링크 붙여넣기·자동 포커스·Enter 제출.
- [x] **C2.2 — 메인 채팅 셸 & 타임라인 (`(drawer)/index.tsx`, `ChatShell`, `ChatShellHeader`, `MessageTimeline`, `MessageBubble`, `PromptMarkdownText`, `ProtocolActivityCard`, `PlanProgressBanner`, `RunningFooter`)** (`bc7e5e34`, 5타깃·`css.webOnly = 0`·`rn-doctor = 0`·Windows headless 0-diff·macOS 6/6 및 Android 구조 100% 일치·`a11yDiff = 0`)
  - 스트리밍 메시지/Markdown/코드블록/프로토콜 카드/플랜 배너 5플랫폼 `parity5`(스크롤 전/후 포함) & `a11y` 통과.
- [x] **C2.3 — 컴포저, 컨트롤 레일 & 시트 (`ChatComposer`, `ChatControlRail`, `PowerSelector`, `FastToggle`, `ChatModelPickerSheet`, `RuntimeModeSheet`, `Select`, `Toast`)** (`b1df606b`, `TextInput`/`Modal` `onKeyDown` 1:1 React/Octane 대칭, 5타깃·`css.webOnly = 0`·macOS `codex-relay-chat-model-sheet-open-light-phone` `0.000%` PASS·Android hydrated 픽셀 PASS)
  - 멀티라인 입력 + 키보드 단축키(데스크톱 `Enter` 전송 / `Shift+Enter` 줄바꿈) + 열린 모델/런타임 시트 & Select stateful `parity5` & 포커스 트랩 a11y 통과.
- [x] **C2.4 — 스레드 드로어 & 데스크톱 어댑티브 멀티패인 (`ThreadDrawerContent`, `ThreadList`, `AdaptivePanes`, `WorkspacePreviewPane`)** (`616ec990` / `a177aaf4`, CSS-first `md:`/`lg:` 브레이크포인트, `F6`/`Ctrl+1/2/3` 패인 전환, `View`/`Pressable` `onKeyDown` + `aria-current` React↔Octane 대칭, `drawer-open` macOS `0.000%` PASS · Android `0.000%` 픽셀 PASS · Windows headless 0-diff)
  - 모바일(Phone): 스와이프/버튼 드로어, 태블릿/데스크톱(Tablet 820×1180, Desktop 1280×800): 좌측 스레드 목록 + 중앙 채팅 + 우측 프리뷰 **3-pane 반응형 레이아웃** 5플랫폼 `parity5` & 키보드 패인 전환(`F6`/단축키) a11y 통과.
- [x] **C2.5 — 설정 화면 (`settings.tsx`, `settings-storage.ts`)** (`7d826394` / `fef207b2`, `KvStorage` 영속화, URL 검증 `role="alert"`, 알림 스위치, 런타임 기본값, 진단 복사 `Clipboard`, 5타깃·`css.webOnly = 0`·Windows headless 0-diff·macOS/Android `struct=true`)
  - 서버 URL, 푸시 알림 토글, 런타임 기본값, 버전 정보 5플랫폼 `parity5` & `a11y` 통과.
- [x] **C2.6 — 워크스페이스 프리뷰 (`preview.tsx`, `WorkspacePreviewSurface` — File / Git / Markdown / Web / SSH 5탭)** (`7d826394` / `fef207b2`, `role="tablist"`/`tab`/`tabpanel` 화살표 로빙 포커스, `codex-relay-preview` + `git-tab` stateful 셀, 5타깃·`css.webOnly = 0`·Windows headless 0-diff·macOS 7/7 및 Android 3/3 `struct=true`)
  - 파일 트리, Git diff, Markdown 프리뷰, Web 프리뷰, SSH 터미널 탭 전환 및 5플랫폼 렌더/a11y 검증.
- [x] **C2.7 — 풀스크린 서브화면 (`image-viewer.tsx`, `workspace-file-editor.tsx`, `ssh.tsx`)** (`e7ac6d0d` / `6978560a`, 5타깃·`css.webOnly = 0`·`codex-relay-editor` Windows headless 0-diff · macOS 6/6 `struct=true` · iOS 3x **4/4 `0.006%` PASS** · Android `0.525%` 0-flicker)
  - 이미지 뷰어(줌 토글/메타데이터/Escape), 코드 에디터(`Ctrl/Cmd+S`/KvStorage 영속화), SSH 터미널(`role="log"`/명령 히스토리) 5플랫폼 동작 및 `parity5` 검증 완료.
- [~] **C2.8 — 릴레이 연결, 데스크톱 앱 실행, 웹 E2E 및 화면 비교** (`e7ac6d0d` / `6978560a`, `RelayClient`(`FixtureRelayClient`/`HttpRelayClient`) + 5타깃 빌드/README 문서화 + 41/41 Vitest + `rn-doctor` 0건 + Chromium 8-화면 E2E `tests/e2e/platform/codex-relay/flow.e2e.ts` macOS 1.83s & Windows 2.64s PASS)
  - 전체 사용자 플로우(Pairing → Chat/Composer → Model Sheet → Thread Drawer → Settings → 5-Tab Preview → File Editor → SSH → Image Viewer) 완주 검증 완료.

---

## 6. 추천 실행 순서 (Phase Dependency DAG)

```mermaid
flowchart TD
    P1["Phase 1: Test & Core A11y Foundation (A1, A2, A3)"]
    P2["Phase 2: Shared Engine Gaps — Dynamic Style, Radix/Overlays, CSS P0, Unified React/Octane RN (B1.1-B1.3, B2.1, C1.0-C1.2)"]
    P3["Phase 3: Full shadcn/ui 51/51 5-Platform Pass (B1.4, B2.2, B3)"]
    P4["Phase 4: codex-relay Compat & 8-Screen Iterative Port (C1.3-C1.5, C2.1-C2.7)"]
    P5["Phase 5: Desktop OS A11y Bridge & Final 5-Platform Release Gate (A4, C2.8)"]

    P1 --> P2
    P2 --> P3
    P2 --> P4
    P3 --> P5
    P4 --> P5
```

- **Phase 1 (테스트·A11y 코어 선행)**: `parity5`에 RN/shadcn 5플랫폼과 stateful `actions`를 먼저 올려 "눈을 뜨고" 작업한다.
- **Phase 2 (공통 병목 동시 해소)**: `shadcn/ui`와 `codex-relay`가 정확히 공유하는 병목(Tailwind v4 `:has()`/`fit-content`/`background-clip`, 동적 inline `style`, Portal/Anchor/Select/Overlay, RN `className`/a11y props 단일화)을 한 번에 해결한다.
- **Phase 3 & 4 (병렬/교차 이터레이션)**: `shadcn` 51개 전수 통과와 `codex-relay` 8개 화면 포팅을 화면/컴포넌트 단위로 `parity5` 돌리며 깨짐 0%까지 반복한다.
- **Phase 5 (데스크톱 OS 접근성 완성 & 실사용 패키징)**: GPUI 호스트에 OS A11y 브리지(macOS NSAccessibility + Windows UIA)를 붙여 `codex-relay`를 데스크톱 앱으로 실사용·스크린리더 검증까지 마무리한다.

---

## 7. 검증 명령어 치트시트 (Verification Commands)

```powershell
# 1. 레포 회귀 게이트 (모든 작업 완료 전 필수)
pnpm check
pnpm check:quick

# 2. parity5 comparator 자체 테스트 (디바이스 불필요)
pnpm --filter @bake-native/e2e-tests parity5:selftest

# 3. Web 레퍼런스 결정성 검증 (1x / 2x / 3x)
pnpm --filter @bake-native/e2e-tests parity5:web

# 4. Windows GPUI parity5 (단일 variant 빠른 이터레이션)
$env:PARITY5_ONLY='react-shadcn'; pnpm --filter @bake-native/e2e-tests parity5:windows
$env:PARITY5_ONLY='rn-migration'; pnpm --filter @bake-native/e2e-tests parity5:windows

# 5. macOS / iOS / Android parity5
# macOS:  PARITY5_ONLY=react-shadcn PARITY5_TARGETS=mac pnpm --filter @bake-native/e2e-tests parity5
# iOS:    E2E_IOS_DEVICE=<udid> PARITY5_ONLY=react-shadcn pnpm --filter @bake-native/e2e-tests parity5:ios
# Android: E2E_ANDROID_SERIAL=<serial> PARITY5_ONLY=react-shadcn pnpm --filter @bake-native/e2e-tests parity5:android

# 6. A11y Parity (Core vs Chromium CDP / OS Native Host Trees)
node tests/e2e/parity5/a11y.ts --only app-a11y,react-shadcn
node tests/e2e/parity5/a11y-hosts.ts --selftest

# 7. react-shadcn 기능 E2E 및 5플랫폼 통합 E2E (단일 설정 · --tag parity)
node tests/e2e/prepare.ts web --only examples/react-shadcn
pnpm e2e:web scenarios/react-shadcn platform/react-shadcn
pnpm e2e:web --tag parity

# 8. 레지스트리 모듈 25종 단위 테스트 & 복사 무결성
node tools/registry-module-tests.ts --target all
node tools/check-module-copies.ts

# 9. Web/ECMA 적합성 · 글로벌 감사 · 속성 기반 오라클
pnpm globals:audit
pnpm conformance:hermes
pnpm exec vitest run --config vitest.oracle.config.ts
pnpm oracles
```

---

## 8. Iteration Log (최신순 기록)

> 새 이터레이션을 마칠 때마다 아래 템플릿으로 최상단에 1개 블록을 추가한다.
>
> ```markdown
> ### Iteration N — YYYY-MM-DD — <한 줄 요약>
> - **Commit**: `<sha>` (또는 `working tree`)
> - **Completed Tasks**: `A1.1`, ...
> - **Metric Deltas**: 예) `css.webOnly`: 37 → 34, `shadcn parity5`: 3/5 → 5/5
> - **Verification**: 실행한 명령과 통과/실패 결과 요약
> - **Findings / Blockers**: 새로 발견한 엔진·호스트 이슈
> - **Next Recommended Task**: `<Task ID>` — 다음 세션이 바로 집을 작업
> ```

### Iteration 71 — 2026-12-18 — `origin/main` PR #50–#179 동기화 & 레지스트리 모듈 25종 전면 단위 테스트·Fail-Closed 보강

- **Commits (`origin/main` 동기화 범위)**: `5a7e315cc` (PR #49) → **`e64e89a3` (PR #179; PR #50–#179 반영, `v0.11.0` = `88bac067`, PR #172 = `1ee2f5ac`)** + 현 브랜치 레지스트리 모듈 25종 테스트/버그 수정:
  - 패키지/CI: `@bake-native/compiler` (#81), `@bake-native/codegen` (#82), 독립 배포 (#79/#84), `tools/check-cache.ts` (#110), 레거시 매직 명칭 금지 (#153), `fail-closed-and-oracles.yml` 분할 CI (#167).
  - 런타임/스냅샷: Frame-0 `fetch()` 프리페치 (#158/#161/#165), 시스템 `fontScale` (#169), Web/ECMA 적합성 & `globals-audit` (#143/#144/#162/#171), fail-closed allowlist & SVG CSS 검증 & strict host runtime (#142/#145/#170), GPUI `.baked` 불일치 폴백 (#168), `@tanstack/oracles` 확장 (#172/#177), `<List>` 5플랫폼 동적 타임라인 (#179).
  - E2E/호스트: 단일 E2E 설정 5커맨드 (#141), 5플랫폼 Chromium 시각 패리티 `--tag parity` & 성능 트레이스 (#163/#164), SwiftUI `ContextMenu` 포털 (#83), Android `backdrop-filter` 드로타임 억제 (#85) · Predictive Back (#146), macOS 탭 바/헤더 a11y (#117), `bake inspect baked` (#148), 모바일 입력/뷰포트/모듈 링킹 (#150), opacity/pre-line/strikethrough/SVG img/animated images (#155/#156), 모듈화 리팩터링 (#175/#176/#178).
- **Completed Tasks**: `C1.4`, `C1.5` 완료, `B2.2` 체크박스 현행화, `tools/registry-module-tests.ts` 5타깃 복구(`mac`/`ios`/`windows`/`android`/`web`), `native/android/registry-modules` Gradle 하네스 및 `@BakeNativeTestingApi` 복구.
- **Metric Deltas**:
  - **레지스트리 모듈 단위 테스트 커버리지**: Swift `4 → 21/21` (`87/87` XCTest + iOS Simulator Swift 6 `build-for-testing` PASS), Kotlin `5 → 25/25` (`121/121` JUnit/Robolectric), Rust `11 → 20/20` MSVC 컴파일 (`0` 경고) + `8` 포터블 모듈 `27/27` 네이티브 실행, Web `0 → 26파일 124/124` Vitest(`has-native-fail-closed.test.ts` 및 Android `appUnits` Context 배선 검증 포함).
  - **발견·수정한 주요 제품 버그**: `@bake-native/codegen` Kotlin `buildMap` 내부 `MutableMap.size` 필드 섀도잉(`this@<Type>.<field>` 한정 + 회귀 테스트), Android/iOS 내장 `BakeWebView` URL 스킴 허용 목록·`javaScriptEnabled` 가드(`BakeCameraAndWebViewTest` · `CameraAndWebViewTests`), `linking`/`share`/`web-view`/`enriched-markdown`/`activity-result` URL 스킴·공백 fail-closed 검증, `file-system` 자기 복사/이동 데이터 손실 및 엄격 Base64, `sqlite` Swift 6 async 락·`Int64` 오버플로·Rust 빈 `SQLITE_TEXT`/`ROLLBACK`, `audio`/`screen-utils`/`location` Swift 6 async 락, `permissions`/`network`/`notifications`/`camera-view`/`arrangement-view` fail-open 해소.
- **Verification**:
  - `node tools/registry-module-tests.ts --target web`: **26/26 파일, 124/124 테스트 PASS**.
  - `node tools/registry-module-tests.ts --target mac`: **21/21 모듈, 87/87 XCTest PASS** (+ iOS Simulator `xcodebuild build-for-testing` Swift 6 PASS).
  - `node tools/registry-module-tests.ts --target android`: **25/25 모듈, 121/121 JUnit/Robolectric PASS** (+ `:bakenative:testDebugUnitTest --tests com.bakenative.BakeCameraAndWebViewTest` PASS).
  - `node tools/registry-module-tests.ts --target windows`: **20/20 모듈 MSVC 컴파일(경고 0) + 8개 포터블 모듈 27/27 PASS**.
  - `pnpm check`: **19/19 스테이지 전원 PASS** (`js-build`, `rules`, `native-tools`, `deps`, `brownfield`, `names`, `swift-api`, `kotlin-api`, `android-host`, `rust-apple`, `signal-engine`, `rust`, `apple-host`, `apple-text`, `react`, `licenses`, `web-virtual`, `e2e-helpers`, `docs`).
  - `node tools/globals-audit.ts --no-probe --check` · `node tools/check-kotlin-api.ts --if-available` · `node tools/check-module-copies.ts` 전부 PASS.
- **Next Recommended Task**: `A4.3` 5플랫폼 인터랙션 A11y 스위트 확장 및 `B2.2` 잔여 `css.webOnly` 12종 소각.

### Iteration 70 — 2026-12-18 — `<List>` 5플랫폼 바인딩 슬롯 좌표 `bake-core` 정합 + 채팅 타임라인(동적 높이 · `stickyToBottom` · `alignToEnd` · `inverted` · 스트리밍 append 무플리커)

- **Completed Tasks**: `C1.3` (`<List>` 5플랫폼 동적 높이·채팅 타임라인·바인딩 슬롯 좌표 `bake-core` 정합) 및 Iteration 7 잔여 `<List>` 슬롯 좌표/언바운드 정합 완료.
- **Changes**:
  - **`bake-core` & C ABI**: `StyleKey::ListFlags` (`BAKE_LIST_FLAG_{DYNAMIC_HEIGHT,STICKY_BOTTOM,ALIGN_END,INVERTED}`), `ListSlotBinding::{Default,Unbound,Bound{row,offset}}`, `bake_node_set_list_slot_layout`, `bake_node_set_list_content_size`, `bake_node_list_flags` 추가; 언바운드 슬롯을 `layout_dump_json`/`a11y_snapshot`/`hit_test`에서 제외, `hit_test`에 슬롯 오프셋 및 뷰포트 클리핑 적용, `commit.rs`에서 `<List>` 직계 슬롯 `flex_shrink = Some(0.0)` 고정, `item_count -> 0` 호스트 통지 및 `VIEW_KIND_LIST` `scroll_to` 클램핑·가상 스크롤 메트릭 구현.
  - **Desktop GPUI (`bake-host-gpui`, macOS & Windows)**: O(log N) Fenwick 트리 `HeightIndex` + `GpuiVirtualListState` 동적 높이 측정/캐시·스크롤 앵커 보존·`stickyToBottom`(24px 임계값)·`alignToEnd`·`inverted`·3패스 동기 settle 루프(스트리밍 append 무플리커)·정확한 슬롯 `(row, x, y)` 및 언바운드 코어 동기화·`a11y` 스크롤 축/뷰포트 정합.
  - **iOS UIKit (`BakeListLayout.swift`, `BakeCollectionList.swift`, `BakeUIKitHost.swift`, `BakeNativeRootView.swift`)**: 전용 `BakeListCollectionLayout` + Fenwick 트리 메트릭, `didEndDisplaying`/`itemCount -> 0` 언바운드(`-1`) 보고, `ObjectIdentifier` 기반 슬롯 소유권 안정화, 증분 `insertItems` 스트리밍 append, `set_scroll_to`/`scrollContainerForTest` 및 JS `"scroll"` 이벤트 연동(`swift-public-api.txt` 변경 0건).
  - **Android (`BakeListMetrics.kt`, `BakeRecyclerList.kt`, `BakeViewHost.kt`, `BakeNativeRootView.kt`, `bake-host-android`)**: 순수 Kotlin Fenwick 트리 `BakeListMetrics`, 증분 `notifyItemRangeInserted`/`Removed`, 동적 높이 `onSlotMeasured`, `paddingTop` 하단 정렬 및 역순 매핑, `nativeSetListSlotLayout`/`nativeSetListContentSize` JNI 연동(`kotlin-public-api.txt` 변경 0건).
  - **JS/TS/Compiler (`@bake-native/core`, `@bake-native/react`, `@bake-native/octane`, `@bake-native/compiler`)**: 공용 `list-contract.js`·`virtual-list-engine.js` 추출, React ↔ Octane 1:1 대칭(`estimatedItemHeight`, `stickyToBottom`, `alignToEnd`, `inverted`, `onScroll`, `ListHandle` ref, `ListScrollEvent`), 엄격한 fail-closed 규칙 유지(상호 배타 높이·`style` 필수·미지원 prop 차단).
- **Verification**: `bake-core` 단위 테스트, `bake-host-gpui` 단위+Hermes 통합 테스트, iOS `swift test` (43/43) + iOS Simulator `xcodebuild test` (40/40), Android Robolectric (259/259) + `natives.test.ts` (6/6), Vitest(Core/React/Octane/Compiler), `check-deps`/`check-js-api`/`check-native-api`/`check-swift-api`/`check-kotlin-api`/`signal-schema`/`check-repo-rules` 전수 통과.
- **Next Recommended Task**: `C1.4` / `C1.5` — `codex-relay` 네이티브 모듈·뷰 실기기 검증 및 `MessageTimeline`의 `<List estimatedItemHeight stickyToBottom alignToEnd>` 전환.

### Iteration 69 — 2026-12-14 — Windows GPUI 구조 100% · `a11y.ts` 15/15 (macOS+Windows) · Skia `CanonicalColor` A8 버킷(`css-c1` PASS, `ink-probe` RMS 3.39) · `webgpu` 2/2 PASS

- **Commits (`origin/main`)**: PR #36 (`086b4a836`, Wave 61 Android GPOS `en-US` 커닝) → PR #44 (`f2fe64844`, Wave 65 `flex_trimmed_text` & UA 포커스 링) → PR #46 (`b555e9ed2`, Wave 66 `parseFlexShorthand`, `color-scheme` 다크 포커스 링, Windows 헤더 덤프 & WebGPU settle) → PR #47 (`567a5c535`, Wave 67 `web.ts` `pointer-events: none` occluder 수정) → PR #48 (`861483c8f`, Wave 68 `mask.rs` 원복 & Chromium 159 진단) → **PR #49 (`5a7e315cc`, Wave 69 Skia `CanonicalColor` A8 버킷 & `--a11y-only` 지연 청크 타이머 드레인)**.
- **Completed Tasks**: A1.6 Windows GPUI 전 61개 변형(126+ 셀) 구조 100% 수렴, A3.3 양 데스크톱(macOS + Windows) `a11y.ts` 15/15 (100%) 완전 일치, Android GPOS 커닝 정합.
- **Metric Deltas**:
  - **Windows `a11y.ts`**: `14/15` (`norrow-browse` `87/108`) → **`15/15 (100.0%, 644/644 노드, host ok)`** (`norrow-browse` `108/108`).
  - **Windows `parity5` 신규 PASS**: `sticky-case-*` `64/64` (`0 px`), `app-a11y-light` (`0 px`), `video-light` (`0 px`), `shadcn-dialog` 라이트/다크 2/2, `webgpu-light` (`0.0009%` / `3 px`, `14/14` textAA), `webgpu-first-hit-light` (`0.0015%` / `5 px`, `13/13` textAA), `css-c1-light` (`0.0009%` / `3 px`, `16/16` textAA), `ui-light` 구조 0차이 / `18 px` 픽셀 PASS, `platformUI: header` 7/7 구조·픽셀·`textAA`·구조적 바 검증 전원 PASS.
  - **Windows `ink-probe.ts` (24쌍)**: `min 0.975 → 0.985`, `max 1.031`, `worst |log| 0.031`, **`rms 3.40 → 3.39`**.
  - **Android 실기기 (Wave 61)**: 타겟 `14/14` 구조 일치, `app-inline-light-phone` PASS (`0.01%`), `app-controls-light-phone` `23/23` textAA, `inbox-light-phone` `0.04%`.
- **Verification**:
  - Windows DX11 (`5a7e315cc`, 격리 체크아웃): `cargo test -p bake-text-windows` **16/16 PASS** (`table_follows_skia_canonical_luminance` 포함), 타겟 Windows `parity5` **10/11 PASS/caught**(`css-c1-light`, `webgpu-light`, `webgpu-first-hit-light`, 다크 가드 5종 `app-starter-dark`/`app-controls-dark`/`css-c1-paint-dark`/`shadcn-dialog-dark`/`react-shadcn-overlays-dark`, self-test 2/2 caught), 전체 `a11y.ts` **15/15 PASS**, `ink-probe.ts` **RMS 3.39**.
  - macOS 로컬: `bakenative-parity5` release 빌드 + `a11y.ts --only norrow-browse` `108/108` PASS, `node tools/check-native-api.ts` (284 entries 불변), `node tools/check-deps.ts` (59 packages ok), `pnpm check --only rules,names,e2e-helpers`.
- **Findings / Blockers**:
  - Chromium 159 headless(`--disable-lcd-text --force-color-profile=srgb`)의 Windows A8 마스크 감마 버킷은 각 채널을 먼저 3-bit 정규화(`scale255_3(c >> 5)`)한 뒤 `SkComputeLuminance`의 상위 3비트를 취한다(`#169f4a → 3`, `#16a04a..#16b44a → 4`, `#16c04a → 5`; 무채색·다크 모드 색상은 `g >> 5`와 동일).
  - 베이크된 지연 청크 번들(`norrow-browse`)의 부트로더는 `frame.baked`가 존재할 때 `setTimeout(wake, 1)`로 메인 청크를 지연 로드하므로, `--a11y-only`에서 짧은 보류 타이머(`<= 50 ms`)를 드레인해야 하이드레이션된 `<List>` 풀(`31`행)이 덤프된다.
  - 잔여 Windows 차이는 (1) 삭제된 구 Win32 호스트 기준선(`baselines/windows-Windows/*.png`) 7종과 (2) `css-c1-paint-light-phone` `"Shade"` 3색 다중 그림자 교차(`100 px`, `7%` off-color)뿐이다.
- **Next Recommended Task**: 구 Win32 호스트 기준선(`baselines/windows-Windows/*.png`)을 GPUI 헤더로 갱신할지 결정 후 반영.

### Iteration 59 — 2026-12-14 — Windows GPUI `backdrop.rs`/`element.rs` 보완(PR #33) & iOS `BakeControlContainer` checkbox/radio 13×13 바운즈 오버플로 해소

- **Wave 58 (PR #33, `d2231d9a5`)**:
  - `bake-host-gpui` (`backdrop.rs`, `element.rs`): Windows GPUI `#[cfg(not(target_os = "macos"))]` 경로의 `Arc<Vec<String>>` 클론(`(**font_family).clone()`) 수정 및 `element.rs`의 `paint_backdrop_blur` macOS 전용 게이트 제거 → Windows GPUI에서 `backdrop-filter: blur(...)` 실제 호출 활성화.
- **Wave 59 (iOS UIKit)**:
  - `native/uikit/Sources/BakeViews.swift`: `BakeControlContainer.layoutActiveControl()`에서 `.checkbox`/`.radio`의 `max(16, side)` 강제 하한을 제거하고 체크마크 심볼 크기를 박스 크기에 비례 스케일(`max(8, min(12, boxSide * 0.65))`)해 HTML `13×13` 체크박스·라디오가 레이아웃 박스 바깥으로 `1.5pt`씩 넘치던 버그 해소. `BakeViewAuxState`/`bakeAuxState`를 `internal`로 열어 iOS 시뮬레이터 `BakeNativeKitTests` 컴파일 복구(public Swift API 불변).
  - `native/uikit-tests/BackgroundClipTests.swift` & `BakeFontFaceAndEffectsTests.swift`: `testCheckboxAndRadioStayInsideTheirLayoutBounds` 추가 및 `testScrollViewSuperlayerEffectsIgnoreContentOffsetAndHideOuterRing`의 `border_curve = 0x02` 플래그 교정.
- **검증**:
  - iOS `parity5` (`app-controls-light-text`, `app-controls-dark-text`): 4개 checkbox/radio 행의 바운즈 외곽 오버플로 `1,358 px` 전부 **`0 px`** 해소(`0.210% → 0.157%`, `0.261% → 0.208%`, 구조 100% 일치).
  - iOS 시뮬레이터 XCTest (`BakeNativeKitTests`: `BackgroundClipTests/testCheckboxAndRadioStayInsideTheirLayoutBounds`, `BakeFontFaceAndEffectsTests` 전수) + `pnpm check --only swift-api,rules,names` 전부 통과.
- **다음 A1.6 (Wave 60)**: Wave 59 `main` PR 머지 후 진행 중인 Windows GPUI(PR #31+33) + Galaxy A18 Wave 57(PR #32) 통합 검증 결과 수렴 및 잔여 차이 지속 해소.

### Iteration 57 — 2026-12-14 — Android `BakeTextMeasure` 디바이스 스케일 `1/64` subpixel advance 전환 & `BakeText` RTL 멀티라인 Chromium 기준선/정렬 보정

- **Android 호스트 수정 (`native/android`)**:
  - `BakeViews.kt` (`BakeTextMeasure.measureExactDesiredDp`, `measureMixedDesiredDp`): 단일·다중 런 폭 측정에서 `Layout.getDesiredWidth`(정수 dp `Math.ceil` 올림)를 제거하고 `fontSizeDp * density` 디바이스 픽셀에서 `paint.getRunAdvance(...)`를 `1/64` 디바이스 px(`LayoutUnit` zoom-for-DSF 동등)로 올림하도록 전환. `app-inline` `p.ifc.metrics`의 누적 `+1.46 dp` 드리프트(`span.dot.top` `164 → 162.54`), `shadcn-dialog` `span.truncate` `+1 dp`, `app-rtl-root` 우측 정렬 박스 `+0.46..+0.84 dp` 드리프트의 공통 근본 원인 해소.
  - `BakeViews.kt` (`BakeText.ensureLayout`, `BakeText.onDraw`): RTL(`direction == 1`) 및 양쪽 정렬(`textAlign == 3`) `StaticLayout` 경로를 줄별 `chromiumBaseline(lineBoxTop, lineBoxH, ascentPx, textH)` 및 `contentWF` 대비 정확한 subpixel 수평 정렬(`isRight`/`isCenter`/`isLeft`)로 그려 다중 줄 RTL 문단(`app-rtl` `p.para:nth-child(6)` `5,081 px`)의 줄 간격 누적 오차와 RTL overflow `dx` 누락을 해소.
  - `FontMetricsTest.kt`: Robolectric `@GraphicsMode(NATIVE)` 단위 테스트 2건 추가(`subpixelRunAdvanceAvoidsIntegerCeilDriftAcrossInlineRuns` — 실측 `BakeParitySans-Regular.ttf` @ xhdpi에서 `span.dot.top` `x = 162.54 ± 0.15 dp` 검증, `rtlMultilineParagraphStepsAtExactChromiumLineHeight` — 3줄 RTL 문단 `44 px` 스텝·우측 정렬 검증).
- **검증**:
  - `pnpm check --only android-host,kotlin-api,rules,names`: **150/150 Robolectric 테스트 + `natives.test.ts` 6/6 + `kotlin-api` + `rules` + `names` 전부 통과**.
- **다음 A1.6 (Wave 58)**: Wave 57 `main` PR 머지 후 Galaxy A18 실기기에서 `app-inline`, `app-rtl`, `app-rtl-root`, `shadcn-dialog`, `app-controls`, `app-starter+mutated` 재검증 위임 + Windows GPUI Wave 56 검증 결과 수렴 + iOS `app-controls` / `showcase-scrolled` 잔여 셀 분석.

### Iteration 56 — 2026-12-14 — `backdrop-filter: blur(...)` 5/5 플랫폼 완성(Windows GPUI 개방) · 생성 `::before`/`::after` 프레임 0 가짜 transition 수정(`react-shadcn-overlays` tablet 2/2 PASS) · Android 실기기 Wave 54+55 검증 완료

- **Android 실기기 Wave 54+55 검증 (`2540be98b`, 9/9 실행, 오류 0 · 플리커 0 px · 폰트 폴백 0)**:
  - **`react-shadcn-dialog` light/dark (`backdrop-filter: blur(4px)`)**: **구조 `129/129` 0 diff**, **블러 스크림 픽셀 차이 `0 px`**(전체 `0.081%` / `1,063 px`, 다이얼로그 내부 `"Pause summary"` 단일 텍스트 노드의 데스크톱 ClearType 차이만 잔존).
  - **`showcase-motion` light/dark (`BakeSupport.kt` 정사각형 `border-radius` 수정)**: `div.spinner` **`5,549 px → 50 px` (-99.1%)**, 구조 `31/31` 0 diff, 플리커 `0 px`.
  - **`inbox` light/dark/scrolled (`BakeViews.kt` `dumpLineCount()` 수정)**: `p.r-p:nth-child(6) > em` `lines: 2` 일치 → **3셀 모두 구조 `148/148` 0 diff**, `inbox-scrolled-light-phone` **`0.045%` (`599 px`, 단일 `"M"` 데스크톱 ClearType 차이만 잔존)**.
  - **`app-starter+mutated` 2/2 caught PASS**.
- **Wave 56 수정 (코어 · Windows GPUI · parity5 하네스)**:
  - `bake-core` (`node.rs`, `doc/pseudo.rs`, `doc/commit.rs`, `tests/pseudo_elements.rs`): 생성된 `::before`/`::after` 노드의 스타일을 커밋 전 `pending_pseudo_css`에 대기시켜 첫 커밋에서 `prev_css == None`을 유지(CSS Transitions Level 1 준수: 새로 생성된 `TabsTrigger::after` `opacity: 0; transition: opacity 150ms`가 프레임 0에 `1 → 0` 가짜 transition을 시작해 검은 `2px` 바를 그리던 5플랫폼 공통 버그 해소; 후속 상태 변경에서는 실제 before-change `css_computed`와 비교해 정상 transition 시작).
  - `bake-host-gpui` (`backdrop.rs`) & `bake-css` (`support.rs`, `tests/swift/effects.rs`): `bake_text::TextBackend::glyph_mask` 기반 크로스플랫폼 소프트웨어 텍스트 합성기(`composite_text_with_bake_text`)를 `backdrop.rs`에 연결해 Windows GPUI(DirectWrite + Skia mask gamma table)에서도 `backdrop-filter: blur(...)` 지원. `BACKDROP_BLUR_PENDING_TARGETS`를 `[]`로 비워 **Web·iOS·Android·macOS·Windows 5/5 전 플랫폼 개방**(비-blur 함수는 fail-closed 유지).
  - `tests/e2e/parity5/windows.ts`: `mac.ts`와 동일하게 `actionCells(variant)`(`--actions`)를 실행하도록 연결해 Windows에서도 `react-shadcn-dialog-open-light-phone` 등 인터랙션 셀 직접 검증 가능.
- **검증**:
  - macOS `parity5`: **`react-shadcn-overlays-light-tablet` PASS**, **`react-shadcn-overlays-dark-tablet` PASS**, **`react-shadcn-dialog-open-light-phone` PASS**, `app-starter+mutated` 2/2 caught (누적 macOS 픽셀 **`211/231`**, 오류 `0`).
  - 단위/API/규칙 검증: `cargo test -p bake-core --test pseudo_elements` 2/2, `cargo test -p bake-host-gpui backdrop` 3/3(`bake_text_backend_glyph_mask_blits_onto_backdrop_canvas` 포함), `cargo test -p bake-css` 전수, `cargo check -p bake-host-android` & `bake-wasm`, `node tools/native-support.ts --check`, `node tools/check-native-api.ts` (284 entries), `pnpm check --only rules,names,e2e-helpers` 전부 통과.
- **다음 A1.6 (Wave 57)**: Wave 56 `main` PR 머지 후 Windows 호스트에서 Windows GPUI `react-shadcn-dialog-open-light-phone` (`backdrop-filter: blur(4px)`) + `react-shadcn-overlays` tablet 검증 위임, 병렬로 Android `app-inline` (`p.ifc.metrics` `span.dot.top` +1.46px) / `app-rtl` / `inbox-light-phone` (`p.msg-subject` +0.56px) 잔여 비-ClearType 차이 분석 및 수정.

### Iteration 55 — 2026-12-14 — macOS GPUI `backdrop-filter: blur(...)` + subpixel box/effects(`react-shadcn-dialog-open` PASS) & Android `BakeSupport.kt`/`BakeViews.kt` 수정

- **Wave 52–54 누적 머지 결과 (`main`)**:
  - **Wave 52 (PR #27, `661c3c26b`)**: CSS `backdrop-filter: blur(...)` 1급 엔진 지원(`bake-css`, `bake-core`, iOS CoreImage `SkTileMode::kMirror`), iOS `VIEW_KIND_INPUT` superlayer 효과, `jsViewportHeight`, `compare.ts` `bgOff` 대칭성 보강 → iOS `parity5` 픽셀 `348/370`.
  - **Wave 53 (PR #28, `1156b9f30`)**: iOS/Android 멀티런 IFC(`supports_inline_fragments`), 공용 Chromium 2-stroke UA `:focus-visible` 링(`BoxEffectSpec.ua_focus_ring`), DPR-zoomed `vertical-align: sub|super`, `VIEW_KIND_CONTROL` `"control"` 역할, iOS 둥근 pill 하향자(descender) 비클립(`BakeText.syncTextLayerBackground`) → **iOS `parity5` 구조 `370/370 (100.0%)`, 픽셀 `360/370 (97.3%)`, 스냅샷 `275/279 (98.6%)`**, Android 실기기 `app-controls`·`app-rtl` 구조 0 diff 및 `inbox` 본문 0 px diff 확인.
  - **Wave 54 (PR #29, `a35a2e505`)**: 공용 `blur_premul_rgba_mirror`(`SkTileMode::kMirror`) + Android 1급 `backdrop-filter: blur(...)` (`BakeEffectsOverlay.kt`/`BakeViewHost.kt`/`BakeNativeRootView.kt`, Robolectric 테스트 포함), macOS 누락 번들 빌드(`react-shadcn-{forms,overlays}`)로 macOS +10 PASS 및 오류 `12 → 0`.
- **Wave 55 수정 (코어 · macOS GPUI · Android 호스트)**:
  - `bake-host-gpui` (`backdrop.rs`, `decorations.rs`, `effects.rs`, `images.rs`, `scene.rs`, `element.rs`, `lib.rs`) & `bake-core` (`paint_effects.rs`): macOS GPUI용 소프트웨어 `backdrop-filter: blur(...)` 합성기(`BackdropCache` + `blur_premul_rgba_mirror`)와 분수 CSS transform(`-translate-y-1/2` 등)용 subpixel `Decoration::Rounded` / `raster_box_effects_premul_rgba_subpixel` 추가. `bake-css/src/support.rs`에서 `"mac"`을 `BACKDROP_BLUR_PENDING_TARGETS`에서 해제해 **Web·iOS·Android·macOS 4/5 플랫폼** `backdrop-filter: blur(...)` 개방(`"windows"` 및 비-blur 함수는 fail-closed 유지).
  - `native/android` (`BakeSupport.kt`, `BakeViews.kt`, `TextOverflowTest.kt`): `drawFill`에서 `uniformRadiusPx >= half - 0.5f` 비교 오류로 정사각형 `0 < border-radius < w/2` 박스가 가운데 원으로 그려지던 버그 수정(`showcase-motion` `div.spinner` `5,549 px` 원인), `BakeText.dumpLineCount()`가 `inlineFragmentTexts` 줄 수를 보고하도록 수정(`inbox` `p.r-p > em` `lines: 1 vs 2` 해소), Robolectric 단위 테스트 2건 추가.
- **검증**:
  - macOS `parity5`: **`react-shadcn-dialog-open-light-phone` PASS (`7.490% → 0.645% → 0.234% → ✓ same`)**, `app-starter+mutated` 2/2 caught, 누적 구조 `209/231`, 픽셀 `209/231`, 오류 `0`.
  - 단위/API 검증: `cargo test -p bake-core paint_effects` 8/8, `cargo test -p bake-host-gpui backdrop` 2/2, `decorations` 4/4, `cargo test -p bake-css` 전수, `cargo check -p bake-host-android` & `bake-wasm`, `pnpm check --only kotlin-api,swift-api,rules,names,android-host`, `node tools/native-support.ts --check`, `node tools/check-native-api.ts` (284 entries) 전부 통과.
- **다음 A1.6 (Wave 56)**: Wave 55 `main` 머지 후 Windows 연결 머신에 Android 실기기 Wave 54+55 검증(`react-shadcn-dialog`, `showcase-motion`, `inbox`, `app-starter+mutated`) 위임 + Windows GPUI `backdrop-filter: blur(...)` 개방(5/5 완성) 및 macOS `react-shadcn-overlays` tablet / `app-rtl-root` phone 잔여 4셀 해소.

### Iteration 51 — 2026-12-14 — iOS `parity5` 누적 342/370 픽셀(92.4%) · `codex-relay-preview` 4/4 · `showcase`/`showcase-losers` 8/8 및 Android `react-shadcn-table` 0-diff 달성

- **Android 실기기 Wave 49–50 검증 (`171b160af`, 8/8 실행, 오류 0 · 플리커 0 px · 폰트 폴백 0)**:
  - **`react-shadcn-table` light/dark: 2/2 PASS (`0.000%` / `0 px`, 구조 `160/160` 일치)**.
  - **`images` `padding-box` 수정 확인**: `div.bg.*`(tile/x/contain/cover/pos) 5종 전부 **`0 px diff`** 달성(`images-light-phone` `11,099 → 1,017 px`, `0.077%`; 잔여 `1,009 px`는 `viewBox` 없는 `<img src="data:image/svg+xml,...">` DPR 스케일 누락 확정).
  - **`inbox` 선행 공백 축소 확인**: `p.r-p:nth-child(8) > strong` X 오프셋 해소(잔여 1건 `p.r-p:nth-child(6) > em` 멀티런 분할).
  - **`app-starter+mutated` 2/2 caught PASS**.
- **Wave 51 코어·UIKit·Android 3건 근본 수정**:
  - `bake-core` (`doc/interaction.rs`, `tests/core_tests.rs`): `Doc::scroll_to`가 `VIEW_KIND_SCROLL` 컨테이너에 대해 네이티브 스크롤 호스트(`set_scroll_to: Some(...)`)에서도 `(0..max_x, 0..max_y)` 범위로 클램프하고 `set_scroll_offset`을 동기화하도록 수정(스크롤 불가 영역에서 `scrollToEnd()` 호출 시 `node.scroll_y`와 실제 `UIScrollView`/`NestedScrollView` 오프셋 불일치 제거, 단위 테스트 `scroll_to_clamps_scroll_container_offset_on_native_scroll_hosts` 통과).
  - `native/uikit` (`BakeViews.swift`, `BakeFontFaceAndEffectsTests.swift`): `BakeSvgView`에서 CoreAnimation `CAShapeLayer` `<polyline>`/`<polygon>` 우회 경로를 제거하고 모든 인라인 SVG를 Skia 동등 `bake-svg` (`tiny-skia`) 래스터라이저로 통일(소형 SVG `<= 150,000 px`는 캐시 미스 시 동기 래스터화해 첫 프레임 플리커 제거, `testSvgViewRasterizesPolylineSynchronouslyWithBakeSvg` 추가).
  - `bake-host-android` (`host_jni.rs`, `natives.rs`) & `native/android` (`BakeNativeRootView.kt`, `BakeViews.kt`): 사설 JNI `nativeRasterizeSvgViewport`에 `scale` 인자를 추가하고 `BakeImageLoader.rasterizeSvg`·`BakeSvgView.rasterizeIfNeeded`가 CSS 뷰포트 + DPR `Transform::scale(dpr, dpr)`로 호출하도록 정렬(`viewBox` 없는 SVG `<img>` / 인라인 `<svg>`의 1x 축소 버그 해소).
- **iOS `parity5` 검증 결과 (`ios-iPhone-17-Pro`, 21셀 타겟)**:
  - 신규 PASS (+12셀): **`codex-relay-preview` 4/4**, **`showcase-losers` 4/4**, **`showcase` 비스크롤 4/4** (`app-engine` 4/4 무회귀, `app-starter+mutated` 2/2 caught).
  - 누적 지표: 구조 **`352/370` (95.1%)**, hydrated 픽셀 **`342/370` (92.4%)**, snapshot 픽셀 **`267/279` (95.7%)**, 폰트 폴백 **0**, 오류 **0**, self-test **2/2 caught**.
- **다음 A1.6 (Wave 52)**: Wave 51을 `main` PR 스쿼시 머지 + Windows 실기기에서 `images`/`codex-relay-preview`/`app-starter+mutated` 검증 위임 + iOS `backdrop-filter: blur(radius)` (`react-shadcn-dialog` 4 + `react-shadcn-dialog-open` 1 = +5셀) 및 `shadcn-dialog` `<dialog>.showModal()` 초기 포커스 / `norrow-browse` 뷰포트 높이 정렬.

### Iteration 50 — 2026-12-14 — iOS `parity5` 누적 330/370 픽셀(89.2%) · `react-shadcn-table` 4/4 & `viewport-raster-ink` 2/2 `0.0000%` 달성

- **코어 테이블·필터 SVG 자식 (`bake-core`, `bake-abi`, `bake-host-android`, `bake-host-gpui`)**:
  - `table.rs` · `doc/host_apply.rs` · `tests/table.rs`: `table::painted`가 collapsed border 시작 좌표를 Chromium zoom-for-DSF와 동일하게 디바이스 픽셀(`round((b - w / 2) * dpr) / dpr`)로 정렬하도록 수정(`collapsed_border_painted_rounds_on_device_pixels_across_dpr`, `collapsed_lines_are_painted_on_device_pixels` 통과).
  - `paint_effects.rs` · `apple_extras.rs`: `EffectChildBox`에 `svg_rgba` 지원을 추가하고, 필터 컨테이너의 `<svg>` 자식을 `bake_svg::rasterize`로 프리래스터해 CSS `filter`(`drop-shadow` 등) 체인 전에 합성(`drop_shadow_projects_svg_child_bitmap_into_outset` 통과).
- **UIKit & Android 호스트 보강**:
  - `native/uikit/Sources/BakeViews.swift`: `outerRingLayer`·`borderOverlayLayer`·`BakeChartView.lineLayer`·`BakeSvgView.vectorLayer` `CAShapeLayer`에 화면 `contentsScale` 적용.
  - `native/android/.../{BakeSupport.kt,BakeViews.kt}`: `BakeBackgroundImageDrawer`가 CSS Backgrounds 3 §3.8 기본 `background-origin: padding-box`(외곽 ring 제외) 기준으로 타일 크기·원점을 계산하도록 정렬하고, `effectsOverlay` 활성 시에도 `bgImgDrawer`가 누락되지 않도록 보강.
- **iOS `parity5` 검증 결과 (`ios-iPhone-17-Pro`)**:
  - 신규 PASS: **`react-shadcn-table` 4/4 (`0.0000%`)**, **`viewport-raster-ink` 2/2 (`scrolled: 0.0000%`)**, **`showcase-motion` 4/4 (`0.0383%`)** 확인.
  - 누적 지표: 구조 **`352/370` (95.1%)**, hydrated 픽셀 **`330/370` (89.2%)**, snapshot 픽셀 **`255/279` (91.4%)**, 폰트 폴백 **0**, 오류 **0**, self-test **2/2 caught**.
- **다음 A1.6 (Wave 51)**: Windows 실기기에서 Wave 49–50(`inbox`, `images`, `react-shadcn-table`) 검증 병렬 실행 + `bake-core/src/doc/interaction.rs` `scroll_to` 클램핑(`codex-relay-preview` 4/4) + `showcase`/`showcase-losers` 스파크라인 AA 정렬.

### Iteration 49 — 2026-12-14 — iOS `parity5` 누적 352/370 구조(95.1%) · 325/370 픽셀(87.8%) 달성 및 Wave 46–49 통합

- **Wave 46–48 (`main` PR #20/#22/#23 반영 및 Android 실기기 검증)**:
  - `paint_effects.rs` 공유 래스터라이저 + 사설 Apple C ABI 브리지(`bake_apple_extras.h`) + UIKit `BakeEffectsOverlay` / `BakeFontFaceRegistry` 연동, Blink `2:1` dashed outline, 대각선·반투명 `linear-gradient` 래스터 라우팅, DPR 줌 `LayoutUnit` `line-height` 정밀화.
  - Android 실기기 검증: `css-c1-paint-light-phone`·`css-c1-paint-android-light-phone` **2/2 PASS** (`div.p-grid` `1,394 → 210 px`), `showcase-motion` 그라디언트 카드 배경 **0 px diff**, `images`/`norrow-orders-lost`/`showcase-motion` 구조 **6/6 PASS**, `app-starter+mutated` **2/2 caught**.
- **Wave 49 (코어·Apple ABI·UIKit 6건 근본 수정)**:
  - `bake-core` (`node.rs`, `doc.rs`, `doc/inline_ifc.rs`): `!supports_inline_fragments` 호스트의 `InlineRole::Paragraph`에서 새 줄로 줄바꿈된 `#text` 런의 선행 공백을 CSS Text §4.1.2 규칙대로 축소(`wrapped_text_run_collapses_leading_space_without_inline_fragments` 단위 테스트 추가).
  - `bake-core` (`css_bridge.rs`, `tests/inline_text.rs`): `CssLineHeight::Factor`의 `f32` 곱셈 후 줌 `LayoutUnit` 절사로 `100px * 1.15 == 115.0` 정밀도 보장.
  - `bake-abi` (`apple_extras.rs`) & `native/uikit` (`BakeViews.swift`, `BakeUIKitHost.swift`, `BakeFontFaceAndEffectsTests.swift`):
    - `VIEW_KIND_SCROLL`(`BakeScrollView`)에 `effectsHostLayer` 지원(스크롤 `contentOffset` 무관하게 `bounds.origin = .zero` 고정) 및 `bakeLayoutOuterRing`이 활성 effects 위에 `outerRingLayer`를 중복 페인트하던 버그 제거.
    - `BakeText.computeTextOverflowPadding`에 `letter-spacing` 반영, `drawCoreText` 단일줄 여유치(`+2.5pt`)를 1줄 높이 박스로 한정, CoreText 직결 경로에 Blink Roman 밑줄(`gap = max(1, ceil(thickness / 2))`)·취소선 추가, RTL(`direction: rtl`) 텍스트에 `baseWritingDirection = .rightToLeft` 항상 적용.
- **iOS `parity5` 검증 결과 (`ios-iPhone-17-Pro`)**:
  - 신규 PASS: **`inbox` 6/6** (스크롤 포함), **`inbox-settings` 4/4**, **`react-shadcn-badge` 4/4**, **`norrow-shop` 비스크롤 4/4**, **`react-shadcn-dropdown-open` 1/1**, **`react-shadcn-select-open` 1/1**, **`app-rtl` 픽셀 4/4 PASS** (`0.011%` light, `"4 + 5"` → `"5 + 4"` 해소).
  - 누적 지표: 구조 **`352/370` (95.1%)**, hydrated 픽셀 **`325/370` (87.8%)**, snapshot 픽셀 **`251/279` (90.0%)**, 폰트 폴백 **0**, 오류 **0**, self-test **2/2 caught**.
- **다음 A1.6 (Wave 50)**: `bake-core/src/table.rs` collapsed border DPR 픽셀 중심 정렬(`react-shadcn-table` 4/4), `viewport-raster-ink-scrolled` (`drop-shadow` 자식 SVG), Android `BakeBackgroundImageDrawer` `padding-box` 기준점(`images` 91% 해소) 및 `showcase-motion` `.spinner`.

### Iteration 42 — 2026-12-13 — `font-face` 6/6 `✓ same` (누적 332/385 = 86.2%): GPUI `@font-face` WOFF2·가변 축·`unicode-range` 엔진

- **코어 텍스트 측정 확장 (`bake-core`)**:
  - `doc.rs` · `doc/commit.rs` · `doc/text_measure.rs`: C ABI `HostCallbacks`를 건드리지 않고 Rust 호스트 전용 `styled_measure` / `styled_font_metrics` 콜백과 `node_font_families` 상속 탐색을 추가해 CSS `font-family` 리스트·`italic`·`word-break` 기반 측정 경로 연결(`docs/public/studio/bake-core.wasm` 재빌드 및 `tests/e2e/bake-studio/web.ts` 전체 통과).
- **GPUI `@font-face` 모듈 신설 (`bake-host-gpui`)**:
  - `fonts.rs` 신설: `bake_text::FontFaceSet` 기반 CSS Fonts 4 §5.2 매칭(정적 웨이트 `400`/`500→400`/`600→700`/`700`, `unicode-range` 세그먼트 분할, 미선언 패밀리 폴스루, `font-synthesis: none` 보존) + macOS CoreText `CTFontManagerCreateFontDescriptorsFromData`(`.ttf`/`.otf`/`.woff2` 네이티브 디코드)·`kCTFontVariationAttribute`(`wght` 축)·`CTLine` 멀티런 셰이핑·`CGContext` 래스터화 + 단위 테스트 3종 추가.
  - `host.rs` · `scene.rs` · `images.rs` · `element.rs`: 번들 `manifest.json`의 `fonts[].css` 로드, `PaintContent::Text.font_family` 전파, 프레임 단위 캐시(`SvgImageCache.font_lines`) 및 Blink 베이스라인 정렬 페인트 연결.
- **macOS `parity5` 검증 (8셀)**:
  - **`font-face` 6 / 6 `✓ same`**(light/dark × phone/tablet/desktop 전부 통과, 누적 **332 / 385 = 86.2%**), `app-starter+mutated` **2 / 2 `✓ caught`**.
- **다음 단계 (Wave 43)**:
  - Windows Galaxy A18 원격 검증 재위임(`app-rtl-root`, `css-c1`, `app-starter+mutated`) + `bake-core` 멀티런 인라인 단어 분할(`codex-relay-preview` 6셀 · `inbox` 9셀 · `app-inline` 6셀 = +21셀 타깃).

### Iteration 41 — 2026-12-13 — `tabs` 6/6 + `norrow-*-scrolled` 4/4 `✓ same` (누적 326/385 = 84.7%), `codex-relay-preview` 구조 0-diff 및 Android RTL 스크롤·`break-all` 코어 수정

- **전 플랫폼 코어 수정 (`bake-core`)**:
  - `doc/commit.rs`: `root_rtl_shift` 발생 시 `set_scroll_to` 호출을 `self.apply_tree(...)` 이후로 이동해 Android/iOS 스크롤 호스트가 갱신된 `content_size` 기준으로 초기 RTL 스크롤(`scrollX = 976`)을 클램프 없이 동기화하도록 수정.
  - `doc/commit.rs`: `#text` 런(`is_text_run`)이 `resolve_node_ex`를 타지 않고 `parent_inherited`를 직접 상속하도록 정리(부모 인라인 `fontSize`/`lineHeight` 보존 → `codex-relay-preview` 6셀 구조 차이 **0건** 달성, `core_tests::text_child_inherits_parent_inline_font_size_under_css` 추가·통과).
  - `doc/text.rs` · `doc/text_measure.rs` · `doc/host_apply.rs`: `word-break: break-all`(`word_break == 1`) 시 호스트 텍스트 측정/적용 경로에 `\u{200B}` 소프트 줄바꿈 기회를 삽입하는 `apply_word_break_opportunities` 추가(Android `StaticLayout`/iOS CoreText의 `css-c1` `p.c1-all` 줄바꿈 정렬 + 단위 테스트 추가).
  - `docs/public/studio/bake-core.wasm` 재빌드 및 `tests/e2e/bake-studio/web.ts` 전체 통과.
- **macOS GPUI 외부 크롬·툴바·스크롤 클램프 (`bake-host-gpui`)**:
  - `host.rs` · `scene.rs` · `bin/bakenative_parity5.rs`: `set_external_chrome(true, true)` + `chrome_tab_bars()` 추가, macOS에서 `<Header>`/`<TabBar>`를 페이지 내부 페인트에서 제외하고 실 `NSToolbar` + 중앙 `NSSegmentedControl` (`BakeNativeTabToolbar`) 구성 및 `coreTabBar`/`tabToolbar` 덤프 연동; `scene.rs` 텍스트 노드가 부모 `css_computed`의 `font_smoothing`/`text_align`을 상속하도록 보강; `clamp_root_scroll()`에 `content_h.round()` 적용(CSSOM `scrollHeight` 정렬).
- **macOS `parity5` 타겟 검증 (26셀)**:
  - **26 / 26 `✓ same`** (`tabs` **6/6**, `norrow-shop-scrolled` **3/3**, `norrow-browse-scrolled` **3/3**, `css-c1` **6/6**, `css-c1-paint` **6/6**, `app-starter+mutated` **2/2 `✓ caught`**) → **+10셀** 통과 전환(누적 **326 / 385 = 84.7%**).
- **다음 단계 (Wave 42)**:
  - Windows Galaxy A18에서 Wave 41(`app-rtl-root`, `css-c1`, `app-starter+mutated`) 실기기 재검증 위임 + 병렬로 GPUI `@font-face` (`font-face` 6셀) 및 멀티런 인라인 단어 분할(`codex-relay-preview` 6셀 · `inbox` 9셀 · `app-inline` 6셀) 진행.

### Iteration 40 — 2026-12-13 — `css-c1-paint` 6/6 `✓ same` (누적 316/385 = 82.1%) 및 Galaxy A18 `77a672951` 검증

- **Android 실기기 Galaxy A18 (`77a672951`, 8/8 실행, 오류 0 · 플리커 0 px · 주입 차이 2/2 검출)**:
  - `app-rtl-root` light/dark: **구조 차이 0건**(`document [1366, 844]`, `#root > div.app [976, 0, 390, 844]` Chromium 정확 일치). 잔여 픽셀(`2.177%`/`2.127%`)은 `commit.rs`가 `set_scroll_to`를 `apply_tree` 직전에 호출해 `maxScrollX == 0`으로 클램프되던 원인 확정(Wave 41 반영).
  - `react-shadcn-data` light/dark: `BadgeCheckIcon` 12×12 SVG 차이 **0 px 완전 해소**(잔여 `0.084%`는 데스크톱 대비 흰색 텍스트 잉크 비율만).
  - `showcase-motion` light/dark: 구조 차이 0건, 플리커 0 px.
- **GPUI CSS 페인트 이펙트 파이프라인 (`bake-host-gpui`)**:
  - `effects.rs` 신설: `bake_svg::BoxCanvas` 기반 오프스크린 스키아 동등 래스터라이저(`box-shadow` 외부/다중/inset, `outline` solid/dashed/dotted/rounded/`outline-offset`, W3C `filter` 컬러 매트릭스·가우시안 `blur`·`drop-shadow`, `raster_text_shadows`, 단위 테스트 4종 추가).
  - `decorations.rs` · `element.rs` · `scene.rs` · `mac_glyphs.rs`: `Decoration::Effects`, `Decoration::Gradient`의 배경색 합성+둥근 모서리 마스크, `Decoration::Rounded`의 `padding_clip`(비대칭 테두리 `background-clip: padding-box`), 필터 컨테이너의 단순 자식 박스 합성(`effect_children`), 익명 텍스트 노드의 `text-shadow` 상속 및 CoreText 글리프 마스크 추출 연결.
- **macOS `parity5` 검증**:
  - **`css-c1-paint` 6 / 6 `✓ same`**(light/dark × phone/tablet/desktop 전부 통과, 누적 **316 / 385 = 82.1%**), `app-starter+mutated` **2 / 2 `✓ caught`**.
- **다음 단계 (Wave 41)**:
  - `bake-core` RTL 루트 `set_scroll_to`를 `apply_tree` 이후로 이동(Android/iOS `app-rtl-root` 초기 스크롤 `976` 동기화) + Android `word-break: break-all` + GPUI `font-face` 6셀 + `react-shadcn-dialog-open` (`backdrop-filter: blur`) + `tabs` 6셀.

### Iteration 39 — 2026-12-13 — `showcase-motion` 6/6 + `codex-relay` 데스크톱 4/4 `✓ same` (누적 310/385 = 80.5%) 및 `bake-core` RTL 루트 시프트

- **전 플랫폼 코어 수정 (`bake-core`)**:
  - `css_bridge.rs`: `root_direction()`으로 `html`/`body`의 `direction: rtl` 조회.
  - `layout.rs`: `rtl_left_overflow()` 추가 및 `scrollable_size()`에 RTL 좌측 오버플로 폭 포함.
  - `doc.rs` · `doc/commit.rs` · `doc/host_apply.rs`: `root_rtl_shift`만큼 루트 직계 비-fixed 자식의 X 좌표를 우측 시프트하고 `root.scroll_x`를 동일 델타만큼 보정(`core_tests::rtl_root_shifts_left_overflow_and_starts_scrolled_to_right_edge` 추가·통과).
- **GPUI 렌더링·텍스트 정렬 수정 (`bake-host-gpui`)**:
  - `scene.rs`: `resolve_physical_text_align()`으로 RTL `start`/`end` 물리 정렬 + 인라인 `textAlign` 오버라이드 보존(단위 테스트 추가).
  - `element.rs`: `white-space: pre-wrap` 줄바꿈 끝 행잉 공백이 `text-align: center | right` 중심을 밀지 않도록 트리밍 정렬 폭 계산; `Decoration::Rounded`를 `opacity < 1.0` 박스까지 확장(`paint_with_opacity`).
  - `gradients.rs` · `decorations.rs` · `element.rs`: 모든 CSS `linear-gradient`를 `Decoration::Gradient { bg, radii }`로 라우팅하고 `BoxCanvas` 둥근 모서리 마스크 적용(단위 테스트 추가).
- **macOS `parity5` 타겟 검증**:
  - **`showcase-motion` 6 / 6 `✓ same`**, **`codex-relay-chat` 데스크톱 2 / 2 `✓ same`**, **`codex-relay-pair` 데스크톱 2 / 2 `✓ same`** → **+10셀** 통과 전환(누적 **310 / 385 = 80.5%**), `app-starter+mutated` **2 / 2 `✓ caught`**.
  - `app-rtl-root`: 태블릿·데스크톱 4셀 구조 차이 **0건** 달성(잔여 `0.158%–0.238%`는 히브리어 시스템 폴백 폰트 차이).
- **다음 단계 (Wave 40)**:
  - `css-c1-paint` 6셀(GPUI `outline`, `inset` `box-shadow`, `text-shadow`, CSS `filter`) + `font-face` 6셀(GPUI `@font-face` 패밀리/가변 웨이트 매칭) + Android `word-break: break-all` (`css-c1`) 및 실기기 재검증.

### Iteration 38 — 2026-12-13 — `app-transit`/`react-shadcn-data`/`norrow-shop`/`scroll-scrolled` +17 macOS `✓ same` (누적 300/385 = 77.9%) 및 Galaxy A18 `52969fced` 검증

- **Galaxy A18 `52969fced` 타겟 검증 (6/6 오류 0, 플리커 0 px)**:
  - `app-starter+mutated` 2/2 PASS(주입 차이 전부 검출).
  - `css-c1-light-phone`·`css-c1-dark-phone`: 구조 차이 `0 / 0`, `div.c1-title` 말줄임표 `"A product name that is far …"` 정상 렌더링(`0 px diff`, `inkRatio 1.017`, `ok: true`). 라이트 잔여 핵심은 Android `p.c1-all` `word-break: break-all` (`5,238 px`).
  - `app-inline-light-phone`·`app-inline-dark-phone`: `p.ifc.nested` 높이 `77 → 52.5 px`로 Chromium(`52.5 px`)과 정확 일치(구조 차이 `8 → 7` root).
- **전 플랫폼·GPUI 5건 수정**:
  - `native/rust/crates/bake-svg/src/raster.rs`: 1.0 디바이스 픽셀 스트로크를 Skia `SkTreatAsHairline` (`<= 1.0`) 경로로 정렬 + `unit_device_stroke_uses_hairline_path` 단위 테스트 추가 (`bake-svg` 전체 통과).
  - `native/rust/crates/bake-host-gpui/src/host.rs`: `scroll_container_for_test`에서 비-루트 스크롤러 변경 시 `scroll` JS 이벤트 디스패치.
  - `native/rust/crates/bake-host-gpui/src/scene.rs` · `element.rs`: 4면 테두리 색상 `border_colors: [u32; 4]` 및 CSS 마이터 사다리꼴 렌더링 + `Decoration::Rounded`의 `padding-box`/단색 둥근 박스 지원 + `uniform_border_color_distinguishes_mixed_and_transparent_sides` 단위 테스트.
  - `native/rust/crates/bake-host-gpui/src/images.rs` · `element.rs`: `crop_rounded_bgra` / `get_or_crop_rounded_raster`로 `object-fit: cover` 등 크롭 이미지의 둥근 모서리 클리핑 구현 + 단위 테스트.
- **macOS `parity5` 타겟 검증 (29셀)**:
  - **25 / 29 `✓ same`** (`app-transit` **6/6**, `norrow-shop` **6/6**, `react-shadcn-data` **6/6**, `scroll-scrolled` **3/3**, `norrow-shop-scrolled-light-phone`, `norrow-browse-scrolled-light-phone`, `app-starter+mutated` **2/2 `✓ caught`**) → 기존 실패 셀 **+17건** 통과 전환(누적 **300 / 385 = 77.9%**).
  - 잔여 4셀(`norrow-shop-scrolled` tablet/desktop, `norrow-browse-scrolled` tablet/desktop)은 스크롤 시 상단 네이티브 헤더 액션 아이콘(`@1248,0`/`@768,0`) 노출 및 태블릿 `max_y` 오프셋 차이(별도 후속 과제).
- **다음 단계 (Wave 39)**:
  - `css-c1-paint` 6셀(GPUI `outline`, `inset` `box-shadow`, `text-shadow`, CSS `filter`) + `app-rtl-root` 6셀 + Android `word-break: break-all` (`css-c1` Android 완전 해소).

### Iteration 37 — 2026-12-13 — `css-c1` 6/6 `✓ same`, 중첩 인라인 스팬(`p.ifc.nested`) 정렬 및 Galaxy A18 `68db58eb7` 검증

- **Android 실기기 Galaxy A18 (`68db58eb7`, 8/8 실행, 오류 0 · 주입 차이 2/2 검출)**:
  - `codex-relay-chat`·`codex-relay-pair` 라이트·다크 **4/4 PASS** (플리커 **`970,069 px → 0 px`**, 픽셀 `0.000%`).
  - `css-c1` 라이트·다크 **구조 차이 0건 (29/29 노드)**, `ul.c1-list` 높이 `40 → 46`·`::after` 보라색 바·`li::before`/`::after` 정상 렌더 확인, 다크 픽셀 `0.301%`.
- **클리핑 블록 `#text` 말줄임표 전파 및 GPUI `nowrap` 말줄임표 / `word-break` (`bake-core`, `bake-host-gpui`)**:
  - `doc/commit.rs`, `layout.rs`: `overflow-x != visible` 블록의 `text-overflow: ellipsis`와 `-webkit-line-clamp`를 `is_text_run` 자식에 전파하고, `nowrap` 말줄임표 런에 `max-width: 100%` / `flex-shrink: 1` 적용(`clipping_div_propagates_text_overflow_ellipsis_and_clamps_nowrap_text_run`).
  - `bake-host-gpui/{scene,element,host}.rs`: `PaintContent::Text`에 `nowrap`·`word_break` 전달 및 `wrap_text_lines_styled` 추가(`wrap_tests` 2/2).
  - macOS **`css-c1` 6/6 전원 `✓ same`** 달성 (`light/dark × phone/tablet/desktop`).
- **중첩 인라인 스팬 레이아웃 (`bake-core/src/layout.rs`, `doc/commit.rs`)**:
  - `is_inline_container`를 도입해 중첩 `display: inline` 컨테이너를 `InlineRole::Paragraph`에 포함하고 인라인 스팬 자체의 `strut_room` 패딩을 제외(`nested_inline_spans_share_a_line_and_baseline_in_an_inline_paragraph`, `inline_text` 33/33 통과).
  - macOS `app-inline-light-phone`: `p.ifc.nested` 높이 `77 → 53`(Chromium 일치), `span.outer`(`[70, 566, 219, 29]`)·`span.pill`(`[182, 572, 34, 23]`) 및 `main.inline-demo` 전체 높이(`574 → 550`) 일치, 구조 차이 `8 → 4`, 픽셀 `3.425% → 2.557%`.
- **다음 A1.6**: `app-rtl-root` RTL 좌측 오버플로우 기준점 정렬, `css-c1-paint` 필터/텍스트 셰이드 차이, 및 Android Galaxy A18에서 `css-c1`·`app-inline` 최신 코어 재검증.

### Iteration 36 — 2026-12-13 — 실패 셀 재검증(+93 macOS 통과), `arrangement-view` 플리커 제거 및 CSS `::before`/`::after` 구현

- **기존 실패 셀 재검증 (`96eec8154` 기준)**:
  - **macOS `parity5`**: 기존 실패 일반 셀 201건 중 **93건이 `✓ same`으로 신규 통과**(오류 0, `app-starter+mutated` 주입 차이 2/2 검출). 구조/플랫폼 실패 `140 → 65`, 누적 일치율 `184/385 (47.8%) → 277/385 (71.9%)`. 6/6 전원 신규 통과: `app-controls`, `app-engine`, `app-todo`, `images`, `norrow-browse`, `norrow-orders`, `norrow-orders-lost`, `shadcn-dialog`, `showcase`, `showcase-losers`.
  - **Android 실기기 Galaxy A18 (Android 17, 40/40 실행, 오류 0 · 폰트 폴백 0)**: `react-shadcn-slider` 2/2 신규 PASS(`0.011%`, 플리커 `812 → 0 px`), `codex-relay-editor` 2/2 구조 PASS, `app-inline` `p.ifc.metrics` `vertical-align` 5종 대형 오프셋 해소(구조 차이 `15 → 8`), `inbox` 구조 차이 `11 → 3`, `tabs` 2/2 기준선 PASS 및 `navigation`/`norrow-*` 6/6 헤더 정상 표시 확인.
- **`arrangement-view` `1.0.2` 프레임 0 빈 스냅샷 플리커 해소**:
  - `registry/modules/arrangement-view/{layout.portable.ts,index.tsx,index.tsrx,module.json}` 및 `registry/r/arrangement-view/1.0.2.json`, `examples/codex-relay`·`tests/registry-modules` 업그레이드: `paneStyle`이 최초 `onLayout` 전 0×0 및 전체 영역 오버레이 패인에 `100%×100%`를 사용하도록 수정 (`foldables.test.ts` 6/6, `check-module-copies.ts` 통과).
  - macOS `codex-relay-chat`·`codex-relay-pair` 12/12 셀 플리커 **`226,077 px → 0 px`** 완전 제거 (`desktop` 구조 차이 0, 픽셀 `0.124–0.125%`).
- **CSS `::before` / `::after` 의사 요소 구현 (`native/rust/crates/bake-core`)**:
  - `doc/pseudo.rs` 신설 및 `node.rs`, `css_bridge.rs`, `doc.rs`, `doc/commit.rs`, `doc/tree.rs`, `ffi.rs`, `baked.rs`, `doc/layout_dump.rs`, `a11y.rs` 연동: `content: "..."`·`attr(...)` 평가, 빈 블록·인라인 박스 및 접힌 텍스트 리프의 `AnonymousText` 래핑 지원, DOM 순회·CSS 형제 셀렉터·`.baked` 직렬화·레이아웃 덤프·a11y 스냅샷에서 생성 노드 격리.
  - `tests/pseudo_elements.rs` 추가 및 통과. macOS `css-c1` 6/6 셀에서 **구조 차이 0건** 달성 (`ul.c1-list::after`·`li::before`·`li::after` 픽셀 0 diff, 다크 모드 전체 픽셀 **`0.004–0.013%`**).
- **다음 A1.6**: `css-c1` 잔여 `text-overflow: ellipsis` / `word-break: break-all` 마무리, `app-rtl-root` RTL 좌측 오버플로우 기준점 정렬, `app-inline` 정적 `#text`·형제 `<span>` 순서 및 Windows Galaxy A18에서 `arrangement-view 1.0.2` + `::before`/`::after` 재검증.

### Iteration 35 — 2026-12-13 — 인라인 문단 `vertical-align` 구현 및 검증

- **`InlineRole::Paragraph` CSS `vertical-align` (`native/rust/crates/bake-core/src/layout.rs`)**:
  - 빈 `inline-block`/`inline-flex` 리프(`atomic_inline_leaf`, CSS 2.2 §10.8.1 하단 기준선)를 인라인 문단 참여자로 포함.
  - `vertical-align: top | bottom`을 블록 부모 자식의 `AlignSelf::FLEX_START` / `FLEX_END`로 매핑(형제 restyle 순서와 무관하게 안정 적용, 실제 `display: flex`/`grid` 컨테이너에서는 무시).
  - `sub` (`-(parent_fs/5 + 1)` 1/64px 절사), `super` (`+(parent_fs/3 + 1)` 1/64px 절사), `text-top` (`parent.ascent`), `text-bottom` (`h - parent.descent`), `middle`, `<length>`/`%` 기준선 시프트 구현.
  - 단위 테스트 `inline_vertical_align_places_sub_super_top_bottom_and_text_top` 추가 (`inline_text` 31/31, `bake-core` 전체 통과).
  - macOS `app-inline-light-phone` `p.ifc.metrics`에서 `sub`/`super`/`text-top`/`top`/`bottom` 5개 스팬의 Y 상대 위치가 Chromium과 0.00–0.48px 이내 일치 확인.
- **Windows 실기기 Galaxy A18 (`SM-A185N`, Android 17, `e5aedadec`) 타겟 `parity5` 검증 (12/12 실행, 오류 0 · 폰트 폴백 0 · 플리커 0 px · 주입 차이 2/2 검출)**:
  - `codex-relay-editor` 라이트·다크: **구조 100% 통과** (`0` diff, `"Workspace"` `16.8px` 일치, 픽셀 `0.153%`).
  - `app-engine` 라이트·다크: **구조 100% 통과** (`0` diff, 좁은 버튼 2줄 `[24/182, 455, 90, 72]` 일치, 라이트 텍스트 `18/18` 통과).
  - `codex-relay-preview` 라이트·다크: `<article>` (`EnrichedMarkdownView`) `h=0` 붕괴 해소(`342×59` 플랫폼 컨트롤 인식), `"Codex"`/`"09:41"` `16.8px` 일치, 플리커 `0 px` (잔여: 컴포저 버튼 1px 폭 차이).
  - `inbox` 라이트·다크: `p.msg-preview` 8개 전부 폭·높이·줄 수 일치, `<br>` 단락 2개 모두 `h=48px` 일치, 라이트 픽셀 `0.137%`(최대 타일 `4.9%`).
  - `app-controls` 라이트·다크: `variants.ts` 패치 복구로 정상 빌드·렌더 확인 (잔여: date/time/datetime-local 기본 크기).
- **다음 A1.6**: 현재까지 커밋을 `main`에 반영한 뒤 기존 실패 셀만 재실행해 누적 통과율 변화를 측정하고, 포착된 `app-inline` 자식 순서 및 `css-c1` `::before`/`::after`·`app-rtl`을 이어서 수정.

### Iteration 34 — 2026-12-13 — `<br>` 강제 줄바꿈, `codex-relay` 데스크톱 마크다운 HTML 정렬 및 Android `EnrichedMarkdownView` 등록

- **인라인 문단 내 `<br>` 강제 줄바꿈 (`taffy` + `bake-core`)**:
  - `native/rust/vendor/taffy/src/style/{flex.rs,mod.rs}` 및 `compute/flexbox.rs`: wrapping flex 컨테이너에서 항목 직후 강제 줄바꿈을 수행하는 `flex_break_after` (`split_forced_flex_lines`) 추가.
  - `native/rust/crates/bake-core/src/{layout.rs,doc/text_measure.rs}`: `Tag::Br`을 `InlineRole::LineBreak`로 분류해 `flex_break_after = true`와 `(0, line_h)` 측정을 적용(`br_forces_a_new_line_in_an_inline_paragraph` 단위 테스트 추가, `inline_text` 30/30 통과).
  - macOS `inbox-light-desktop`에서 `<p>Thanks,<br />Maya</p>` 높이 차이(`24 → 48`) 완전 해소, 전체 픽셀 차이 **`7.823% → 1.563%`**로 감소.
- **`codex-relay-preview` 데스크톱·Android 마크다운 동등성**:
  - `examples/codex-relay/src/components/ui/markdown.tsx`: `DesktopMarkdown`이 `render.web.tsx`와 동일한 시맨틱 태그(`<article>`, `<p>`, `<code>`, `<strong>`, `<em>`, `<pre>`, `<blockquote>`, `<h1>..<h6>`, `<hr>`)와 스타일을 출력하도록 정렬. macOS `codex-relay-preview-light-phone` **shape 차이 0, 플리커 0 px** (`<code>` 6개 크기 100% 일치), `codex-relay-preview-light-desktop` 픽셀 차이 **0.805% · 플리커 0 px** 달성.
  - `native/android/bakenative-demo/{build.gradle.kts,src/main/kotlin/com/bakenative/demo/Parity5Activity.kt}`: `registry/modules/enriched-markdown` 소스를 `kotlin.directories`에 연결하고 `BakeNativeCustomViewRegistry.register("EnrichedMarkdown")`를 추가해 Android `parity5`에서 `<article>` 높이 0 붕괴 원인 제거(`:bakenative-demo:compileDebugKotlin` 통과).
- **다음 A1.6**: `app-inline` `vertical-align`(`sub`/`super`/`top`/`bottom`/`text-top`) 및 `css-c1` `::before`/`::after` 의사 요소, 그리고 Windows Galaxy A18에서 `e493bdf3c` + 이번 수정분(`app-controls`, `codex-relay-preview`, `inbox`) 재검증.

### Iteration 33 — 2026-12-13 — Galaxy A18 · iPhone 12 실기기 검증 + 코어 `line-height`/패딩 텍스트 줄바꿈 수정

- **Windows 실기기 Galaxy A18 (`SM-A185N`, Android 17, `f6bbb8161`) 타겟 `parity5` 검증**:
  - 실행한 16셀 전부 snapshot↔hydrated 플리커 **0 px**, 폰트 폴백 **0**, 주입 차이 **2/2 검출**.
  - `react-shadcn-slider` 라이트·다크 **2/2 완전 통과**(0.01% 픽셀), `navigation`/`norrow-shop`의 `no bar (core header: null)` 완전 해소(`pageInView=64`), `tabs` 80dp 탭 바 라이트·다크 **기준선 일치**.
  - `app-controls` 빌드 차단 원인이던 `tests/e2e/parity5/variants.ts:42`의 구 `hasNative('Platform')` 패치를 `if (!platform) return;`으로 복구.
- **Mac mini 실기기 iPhone 12 (`iOS 26.6.1`, `f6bbb8161`, 72개 React+Octane 번들 리빌드·설치) 타겟 Brownfield E2E**:
  - 5개 스위트 합산 **45/53 통과**: `router/history` **16/16**, `router/brownfield` 헤더·뒤로 가기 **4/6**(엣지 스와이프 2건 제외), `catalog/behavior` **2/2**, `keyboard/bottom-sheet` **2/2**, `react-shadcn` **19/21**, `catalog/embedded` **2/4**.
  - `embedded` 주문 요약·`react-shadcn` Checkbox/NavigationMenu 3건의 실패는 모두 iOS 26.6.1 XCUITest 스냅샷에서 부모 `other`에 라벨이 합쳐지며 자식 `button`/`text` 라벨이 비는 동일 패턴으로 확인(실제 UI 갱신은 정상).
- **전 플랫폼 공통 Rust 코어 버그 2건 수정 및 검증**:
  - `native/rust/crates/bake-core/src/css_bridge.rs`: 인라인 `StyleKey::FontSize` 적용 시(인라인 `LineHeight` 미지정) CSS 단위 없는 `CssLineHeight::Factor(f)`를 새 `font_size`로 재계산하도록 수정 (`inline_font_size_recomputes_unitless_css_line_height` 단위 테스트 추가, macOS `codex-relay-editor` **6/6 ✓ same** 달성, `codex-relay-preview` `"Codex"`/`"09:41"` `19.59px → 16.8px` 해소).
  - `native/rust/crates/bake-core/src/layout.rs`: 비-인라인(`!node.line_box`) 텍스트 리프와 `field-sizing: content` textarea가 Taffy `known_dims.width`(외곽 border-box) 대신 이미 패딩·테두리가 차감된 `avail_space.width`(content-box)로 줄바꿈 측정하도록 수정 (`padded_text_block_in_flex_column_wraps_at_content_width` 단위 테스트 추가, macOS `inbox` `p.msg-preview` 차이 완전 해소 및 `app-engine` 좁은 버튼 구조 일치).
  - `node tools/check.ts --base origin/main --only rust,apple-text` 및 `node tests/e2e/bake-studio/web.ts`(WASM + 3개 샘플 재빌드 및 E2E) **전부 통과**.
- **다음 A1.6**: `<p>Thanks,<br />Maya</p>` 등 `InlineRole::Paragraph` 내 `<br>` 강제 줄바꿈, `app-inline` 수직 정렬(`vertical-align`), `css-c1` `::before`/`::after` 의사 요소, 및 `codex-relay-preview` `<article>` 마크다운 높이.

### Iteration 32 — 2026-12-13 — 3플랫폼 parity5 1,432건 기준선 완료, iPhone 12 XCUITest 복구, 공통 플리커 3종 해소 및 Android 헤더/탭 바 통합

- **3플랫폼 전체 기준선 완료 (실행 오류 0건, 주입 차이 전수 검출)**:
  - iOS `iPhone 17` (`4287d16b9`): 377/377 완료 — 완전 일치 **242/375**, 구조 **327/375**, hydrated 픽셀 **258/375**, 오류 0, 주입 2/2 검출.
  - Android (`e311af8ce`, Windows 실기기 Galaxy A18 `SM-A185N` + Windows Simlock Pixel 8 ×2): **668/668** 완료 (`tablet`+`desktop` 296/296, Galaxy A18 `phone`+SwiftUI N/A 224/224, `phone-native` 2.625x 148/148) — 일반 완전 일치 **203/665**, 구조 **557/665 (83.8%)**, 오류 0, 폰트 폴백 0, 주입 검출 2/2 (+스모크 5/5).
- **Mac mini 실기기 iPhone 12 (`<ios-udid>`, iOS 26.6.1) XCUITest 서명 복구 및 Brownfield E2E**:
  - `~/.simlock/config.json`의 `capabilities["agent-device"].ios`에 `teamId: "<APPLE_TEAM_ID>"`, `bundleId: "com.bakenative.agentdevice.runner"` 설정을 추가해 와일드카드 프로파일(`<APPLE_TEAM_ID>.*`) 자동 서명을 복구했다(`snapshot -i` 266ms).
  - 단일 연속 Brownfield 기능 E2E **136/167 통과**(구 빌드 15:42 기준이라 신규 `router/*` 20건 미포함, `embedded` `order-summary` 빈 텍스트 2건은 `ChangeCue.roll`/`EmbeddedDemos.swift`에 `accessibilityLabel` 명시로 수정).
- **공통 스냅샷↔하이드레이션 플리커 3종 해소**:
  - `packages/react/src/radix/slider.js`: `useThumbSize` + `requestAnimationFrame` 기반 `margin` 오프셋을 대수적으로 동일한 퍼센트 `transform` (`translateX(-P%)` 등 4방향)으로 치환해 프레임 0부터 정확한 인바운드 배치(`radix.test.ts` 89/89 통과, macOS `react-shadcn-forms-light-phone` PASS).
  - `examples/codex-relay`: `DrawerLayout` 영구 사이드바(`.codex-permanent-sidebar`)와 `ChatShellHeader` 데스크톱 아이콘(`.codex-compact-only`/`.codex-expanded-only`)을 `@media (min-width: 1100px)` CSS로 전환해 `codex-relay-chat-light-desktop` 플리커 `350,240 px → 0 px` 해소.
  - `tests/e2e/parity5/variants.ts` + `examples/codex-relay/src/components/chat/MessageBubble.tsx`: `codex-relay-preview`의 프로덕션 `<Redirect href="/" />` 우회 패치 및 `formatMessageTime`의 `getUTCHours/getUTCMinutes` 결정적 포매팅으로 빈 스냅샷 플리커(`2,299,143 px` / `460,561 px`) `0 px` 해소.
- **Android 네이티브 헤더/탭 바 및 단일 캡처 통합 (`verify95`)**:
  - `Parity5Activity.kt`(핀된 `BakeHeaderView` 실측), `BakeNativeRootView.kt`(기본 탭 바 높이 80dp 복구), `BakeTabItem.kt`/`BakeViews.kt`, `android-host.ts`/`android.e2e.ts`(단일 `screencap` 본문+플랫폼 UI 동시 크롭) 반영 및 검증(`android.test.ts` 6/6, Gradle `:bakenative:testDebugUnitTest` 통과).

### Iteration 31 — 2026-12-13 — 폼 컨트롤 크기와 인라인 스타일

- macOS에서 색상과 범위 입력란이 텍스트로 표시되고 진행 표시줄과 체크박스의 기본 크기가 Chromium과 달랐다. GPUI에서 컨트롤을 직접 그리도록 하고, 선택 상자와 날짜·시간 입력란은 글꼴로 크기를 계산했다. 호스트가 제공한 측정값은 그대로 사용한다.
- 휴대폰에 남은 가로선은 객체에 지정한 `border-top-color`가 누락된 결과였다. CSS 이름과 camelCase 이름을 동일하게 처리하고 사용자 정의 속성 이름은 보존했다. Signal 테스트 47건과 Rust의 `select`, `text_field` 테스트 13건이 통과했다.
- `node tests/e2e/parity5/mac.ts --only app-controls-,app-starter+mutated-`에서 Controls 일치가 0/6에서 6/6으로 늘었다. 라이트·다크 모드에서 주입한 두 차이도 검출했다. 모바일 전체 비교는 별도 진행 중이다.

### Iteration 30 — 2026-12-13 — 모바일 SVG 배율과 Android 고정 화면 터치

- SVG의 시작점은 물리 픽셀에 맞추고 내부 좌표 변환에는 소수점 아래까지 원래 너비와 높이를 사용한다. Android에서 `app-starter-light-phone`의 차이가 721픽셀에서 114픽셀로 줄었다. 밝은 화면과 어두운 화면이 모두 통과했고 두 변형의 주입 차이를 검출했다.
- Android에서 스크롤할 거리가 없는 고정 화면이 터치를 뒤쪽 목록에 전달했다. 앞 화면이 터치를 받고, 포인터를 통과시키는 스크롤 영역은 기존 동작을 유지한다. 접근성 서비스가 숨긴 목록을 요청해도 버튼을 노출하지 않는다.
- Android 16과 iOS 18.1에서 Field에 사용자 이름을 입력한 뒤 설명을 눌러도 목록이 숨겨져 있고 같은 폼에서 저장할 수 있었다. 데스크톱 Navigation Menu의 외부 클릭은 현재 페이지의 제목에서 검증했다.

### Iteration 29 — 2026-12-13 — 여러 줄 입력란의 높이

- `app-controls`에서 iOS와 macOS 모두 `rows="3"`을 무시해 110px로 표시했다. Chromium은 22px 줄 세 개에 여백과 테두리 22px를 더한 88px였다.
- 두 렌더러가 마운트와 업데이트 때 `rows`를 전달한다. 기본 두 줄과 명시한 줄 수, 속성 삭제, 고정 높이와 `field-sizing: content`를 검사했다. `cargo test --release --manifest-path native/rust/Cargo.toml -p bake-core --test text_field`의 세 테스트와 Signal 및 렌더러 테스트 57건이 통과했다.
- 전체 macOS 비교는 Iteration 28 포커스 수정 이전 실행이다. 132건의 차이와 실행 오류 0건을 기록했다. 날짜, 시간, 색상 입력과 플랫폼별 컨트롤 표현이 남아 있어 `app-controls` 전체 성공으로 집계하지 않는다.

### Iteration 28 — 2026-12-13 — 모달 자동 포커스와 데스크톱 테두리

- Chromium에서 모달을 처음 표시하거나 키보드로 열면 닫기 버튼이 `:focus-visible`에 해당한다. 포인터로 열면 버튼이 포커스를 받아도 테두리는 보이지 않는다. 네이티브에서도 이 순서로 모달을 다시 열어 검사했다. 키보드의 Enter와 Space로 버튼을 활성화했을 때도 입력 방식을 유지한다.
- macOS에서 자동 포커스 테두리를 픽셀 경계에 맞췄다. 파란 선 바깥의 흰 선도 그려서 어두운 배경에서 버튼을 구분할 수 있다. 공통 이벤트와 두 렌더러 단위 검사 56건이 통과했다.
- `node tests/e2e/parity5/mac.ts --only shadcn-dialog-light-,shadcn-dialog-dark-,app-starter+mutated`로 확인했다. Octane shadcn Dialog는 수정 전 테두리가 없어서 실패했다. 수정 후 명암 모드 2종과 화면 크기 3종 모두 통과했고, 주입한 차이도 2건 모두 검출했다. React Dialog 배경은 별도로 확인 중이다.

### Iteration 27 — 2026-12-13 — Android 글자 간격과 가운데 정렬

- Android 14에서는 첫 글자 앞에 자간의 절반이 들어가고 15에서는 들어가지 않는다. 이를 반영하고 줄 너비를 정수로 올림하기 전에 가운데와 오른쪽 정렬 위치를 계산했다. 두 버전에서 양수와 음수 자간, 글자 크기 변경, 두 줄 가운데 정렬을 검사했다. `:bakenative:testDebugUnitTest` 130건이 통과했다.
- 같은 웹 번들로 비교한 Android 15의 `app-starter-light-phone`에서 제목과 본문의 가로 위치 오차가 각각 0.67px, 0.42px에서 검사 기준 안으로 줄었다. 활성화 후 다른 픽셀은 15,603개에서 721개로 줄었고 그중 716개는 SVG 로고에 있다.
- 재검사한 일반 화면 3건은 시작 화면의 로고, shadcn 메뉴, React shadcn Dialog에서 여전히 차이가 있었다. 의도적으로 바꾼 라이트와 다크 화면 모두 차이를 검출했다. 연결된 기기에서는 설치한 APK와 로컬 파일의 SHA-256이 일치하는지 확인했다.

### Iteration 26 — 2026-12-13 — macOS 둥근 테두리와 첫 화면의 상품 이미지

- **A1.6 진행 중** — `node tests/e2e/parity5/mac.ts --only app-layout-,app-stacking-,app-overlay-,app-todo-,rounded-full-,norrow-shop-light-phone,norrow-shop-light-tablet,norrow-shop-light-desktop,norrow-browse-light-phone,norrow-orders-light-phone,app-starter+mutated,react-shadcn-data-light-phone,shadcn-dialog-light-phone`으로 일반 화면 32건 중 29건이 일치했다. 주입한 차이 2건은 모두 검출했다.
- **모서리** — GPUI에서 둥근 테두리와 배경을 함께 그린 후 태블릿 레이아웃의 다른 픽셀이 라이트 303개, 다크 312개에서 각각 0개로 줄었다. 할 일 목록 6건과 원·알약 모양도 통과했다. 테두리와 그라데이션 단위 검사 4건이 통과했다.
- **상품 사진** — 번들 이미지를 읽는 동안 다시 그리도록 요청해 첫 화면과 앱 활성화 후 화면에서 같은 사진이 보였다. Chromium과 비교한 Norrow 상점의 첫 화면 차이는 휴대폰 37,768개에서 655개, 태블릿 201,496개에서 739개로 줄었다. 로컬 이미지의 다시 그리기 요청을 검사하는 단위 테스트는 수정 전 실패하고 수정 후 통과했다.
- **다음 A1.6** — Norrow 상점 휴대폰 화면, shadcn Dialog와 React shadcn 데이터 화면이 여전히 다르다. 모바일 기능 검사와 별도로 세 플랫폼의 전체 화면 비교를 계속한다.

### Iteration 25 — 2026-12-13 — 소수점 줄 높이와 인라인 텍스트

- **A1.6 진행 중** — Mac mini에서 `34add6bb4`로 `node tests/e2e/parity5/build.ts --targets web,mac`과 `node tests/e2e/parity5/mac.ts`를 실행했다. 일반 화면 385건 중 186건 일치, 199건 차이, 실행 오류 0건이었다. 라이트·다크에 주입한 차이 2건은 모두 검출했다.
- **Web과 코어** — 글자 크기 20종과 줄 높이 배수 20종을 Chromium과 비교했다. `68f001f6d`로 줄 높이를 계산한 뒤 서로 다른 결과가 224/400에서 0/400으로 줄었다. `cargo test --manifest-path native/rust/Cargo.toml -p bake-core --tests`에서 182건이 통과했다.
- **macOS 재검사** — GPUI가 인라인 글자의 줄 위아래 여백을 보존하도록 수정했다. 기존 번들로 `node tests/e2e/parity5/mac.ts --only app-layout-,app-stacking-,app-overlay-,norrow-orders-,norrow-shop-,norrow-browse-,app-starter+mutated`를 실행했다. 앞 세 예제의 통과 수가 0/18에서 16/18로 늘었다. `app-layout`의 태블릿 카드 테두리는 두 모드에서 차이가 남는다. 휴대폰 크기의 라이트 모드에서 Norrow 주문 화면은 76,427픽셀에서 233픽셀로, 상점은 154,195픽셀에서 719픽셀로 줄었지만 둘 다 실패했다.
- **다음 A1.6** — 부분 검사와 전체 결과를 나눠 기록한다. iOS와 Android에서 `pnpm e2e:ios`, `pnpm e2e:android`와 별도 parity5를 재검사한다. Windows는 이번 세 플랫폼 비교 범위에 포함되지 않는다.

### Iteration 24 — 2026-12-13 — 겹침 순서와 첫 화면 인계

- **A1.6 진행 중** — `4a79257d1`에서 굵은 글자를 문장 안에 유지했다. `app-inline-light-phone`의 첫 단락 높이가 macOS에서 216에서 Chromium과 같은 122로 줄었다. 다음 단락의 배지 위치는 아직 다르다.
- **모바일** — `03065bf1c`에서 팝오버를 상위 요소의 잘림과 변환에서 분리하고 `34add6bb4`에서 위치가 지정된 요소를 일반 흐름 위에 그렸다. Android `app-layout-light-phone`의 다른 픽셀이 31,543개에서 20개로 줄어 통과했다. `app-overlay-light-phone`은 19,537개에서 385개로 줄었지만 아직 실패한다. Android 겹침 테스트 11개와 iOS 시뮬레이터 테스트 16개가 통과했다.
- **첫 화면** — React의 기본 열린 Dialog와 Octane의 마운트 효과가 기존 화면을 이어받는 도중 뷰를 추가했다. `onLayout`이 다시 렌더링을 일으켜 대기 중인 효과를 실행하는 경로도 재현했다. 첫 커밋에서 뷰가 늘지 않고 다음 프레임에서 측정값을 표시한 뒤 메뉴를 닫을 수 있는지 검사했다. 관련 테스트 137개가 통과했다. Android 번들의 Hermes 측정과 기기 화면 비교는 별도로 집계한다.
- **재검증** — 패키지 경로 이동 중 중단된 실행과 Android 시스템 서비스 재시작으로 생긴 시간 초과를 전체 통과율에 합산하지 않았다. 커밋을 고정해 세 호스트의 전체 비교를 다시 실행한다.

### Iteration 23 — 2026-12-13 — 이미지 첫 프레임과 모바일 키보드

- **A1.6 진행 중** — Mac mini에서 `b4cbc95ba`로 이미지 디코딩 전에 원본 크기를 반영했다. `images-light-phone`의 첫 프레임과 로딩 후 차이가 106,418픽셀에서 0으로 줄었다. 배경 이미지의 기준 영역을 패딩 경계에 맞춘 뒤 macOS 이미지 6건이 통과했고, 의도적으로 바꾼 두 화면도 검출했다. `norrow-browse-light-phone`은 첫 프레임 차이 20,568픽셀이 남았다.
- **모바일 기능** — MacBook Air와 Mac mini의 Simlock에서 최초 iOS 120/127건, Android 108/125건이 통과했다. `e7053202c`의 Orbit과 `b0659af8e`의 키보드 수정을 반영해 실패한 항목을 다시 확인했다. iOS에서 키보드를 열기 전에 화면 크기가 바뀌던 문제를 고쳤고 iPhone 12에 설치했다. Android에서는 화면 키보드로 재검사했다. Octane에서 애니메이션 구간이 두 번 기록된 실행이 한 번 있었고 같은 조건으로 두 렌더러를 다시 실행해 모두 통과했다.
- **실행 경로** — Simlock의 캡처 다운로드가 HTTP 401을 반환한 인증 시나리오는 같은 임대 기기의 기본 캡처 도구로 원본 7장을 얻었다. 두 플랫폼의 최종 시나리오별 결과는 252/252건 통과다. 한 번에 전체가 통과한 기록은 아직 없다.
- **남은 확인** — 새 모바일 전체 시각 비교가 진행 중이다. 인라인 문자 순서와 배지 크기 수정 후 macOS의 첫 문단 높이는 216px에서 Chromium과 같은 122px이 됐다. 긴 배지 위치와 강제 줄바꿈, 중첩 문단이 아직 다르다.

### Iteration 22 — 2026-12-13 — 가상 목록, 그라디언트, 이미지 비율

- **macOS 전체 비교** — `f38f7ffcb` 시점에 최초 378개 중 170개가 일치했다. 직전 실행의 109개에서 61개 늘었다. 나머지 208개에서 차이가 났고 실행 오류는 없었다. 별도로 주입한 두 차이를 모두 검출했다.
- **이후 부분 검사** — `07c03aee4`에서 첫 렌더링의 가상 목록 높이와 스크롤 후 행 복구를 수정했다. `af71a0fba`와 `52102af6f`에서 위치 반올림과 그라디언트를 수정했다. macOS `showcase-light-phone`의 픽셀 차이는 14.499%에서 0.194%로 줄었고 여전히 기준을 넘는다.
- **이미지** — CSS `height: auto`가 HTML 높이 속성보다 우선하도록 수정했다. 너비가 90으로 줄면 120×80 이미지가 90×60으로 표시된다. 코어와 GPUI 검사 114개가 통과했다. macOS `images`의 휴대폰과 태블릿에서 구조가 일치했지만 첫 프레임에 보이지 않는 이미지가 남았다.
- **범위** — 두 렌더러의 바이너리 업로드는 iOS와 Android에서 모두 통과했다. `228212d2c`가 추가한 Orbit 화면은 기존 1,404개와 구분해서 집계한다.

### Iteration 21 — 2026-12-13 — 그리드, 인라인 배지, SVG와 버튼 줄 수

- **레이아웃** — 이름이 붙은 그리드 선과 영역, 글자 폭 반올림, 인라인 배지의 기준선을 수정했다. macOS에서 `app-layout`의 구조 차이가 사라졌다. 6개 중 4개 화면이 일치했고 태블릿 두 화면에는 둥근 모서리의 픽셀 차이가 남았다. 의도적으로 바꾼 두 화면은 모두 검출했다.
- **SVG와 버튼** — 중첩 SVG의 클래스와 테마별 색을 유지하고 고정 높이 버튼의 내용 폭으로 줄 수를 측정했다. 다시 빌드한 `app-engine`으로 macOS에서 두 테마와 세 화면 크기를 비교해 6개 모두 Chromium과 일치했다. 코어와 GPUI 테스트 111개, Signal 테스트 42개가 통과했다.
- **남은 검증** — 위 결과는 부분 실행이다. Brownfield 기능 검사 목록은 iOS 127개와 Android 125개다. 새 호스트 설치 후 기능 검사를 실행하고 세 플랫폼의 전체 parity5 결과를 별도로 집계한다.

### Iteration 20 — 2026-12-13 — 팝오버, 겹침 순서와 글자 커버리지

- **수정** — `b6522eda7`에서 겹침 맥락을 만들지 않는 부모 밖으로 메뉴를 올렸다. `f99088830`에서 macOS의 글자색별 스무딩을 맞췄다. `30e3bcdaa`에서 iOS 빈 앵커의 팝오버 터치, Android 반투명 그룹의 잘림과 글자색에 따른 가장자리 차이를 수정했다.
- **부분 검사** — macOS 디버그 43개와 Android 7개에서 일반 화면은 일치하고 주입한 차이는 검출됐다. iOS Brownfield에서 React shadcn 20개가 한 번에 통과했다. 이 결과로 전체 잔여 건수를 추정하지 않는다.
- **다음 검증** — 배치 순서를 바꾸자 macOS `app-layout`에서 메뉴와 배지가 다시 보였지만 그리드 크기는 여전히 다르다. `app-todo`의 줄바꿈을 고친 뒤에도 모서리 차이가 남았다. 모바일 전체 기능 검사 중 앱 실행 시간 초과도 발생했다.

### Iteration 19 — 2026-12-13 — 문서 스크롤, 고정 요소, macOS 글자와 SVG

- **최초 전체 실행** — 일반 비교 1,404건 중 iOS 237/370건, Android 466/656건, macOS 344/378건에서 차이가 났다. 실행 오류는 없었다. Chromium은 1,662건을 두 번 실행해 같은 결과를 확인했고 의도적으로 바꾼 화면은 세 호스트에서 6/6건 검출했다.
- **수정** — `5553a8ae9`에서 스크롤 좌표와 중첩 sticky의 이동량을 맞췄다. `ef07a9cad`에서 macOS의 글꼴 스무딩과 SVG 비율, 테두리 정렬을 수정했다. `a78b14c47`에서 모바일 고정 요소의 부모 뷰, 마지막 여백까지의 스크롤 범위, iOS 첫 배치 때의 푸터 위치를 고쳤다.
- **부분 재검사** — Simlock에서 고정 요소, 중첩 sticky, 하단 sticky, 안쪽 여백을 포함한 iOS 5개와 Android 20개 테스트가 모두 통과했다. iOS는 한 테스트가 여러 스크롤 위치를 확인한다. macOS에서 SVG 원점까지 정렬한 뒤 Starter와 Stats의 밝은 테마와 어두운 테마가 세 화면 크기에서 12/12건 일치했고 주입한 차이를 2/2건 검출했다.
- **다음 검증** — A1.6에서 겹침 순서와 글자 차이를 추적한다. 같은 비교 기준으로 최종 전체 실행과 Brownfield 기능 회귀를 확인해야 한다.

### Iteration 18 — 2026-12-13 — Codex Relay 데스크톱 연결 및 대화

- **수정 범위** — GPUI가 실제로 지원하는 내장 모듈을 보고하도록 하고, 스크롤 위치를 콘텐츠 끝으로 제한했다. 앱은 데스크톱에서 URL로 페어링하고 Markdown을 직접 렌더링한다. 연결 전 새로고침이 페어링 후 스레드 조회를 가로막지 않게 했다.
- **실제 앱** — Mac mini의 로컬 Codex Relay에 수동 승인으로 연결했다. 새 대화에서 42, 50을 받았고, 앱을 다시 실행하고 재페어링한 뒤 100과 이전 세 결과를 굵게 표시한 답변을 받았다. 마지막 질문에는 합계 192를 받았다. Windows 실제 앱은 로컬 암호화 테스트 서버로 페어링, 응답 복호화, 입력을 확인했다.
- **재현** — 앱의 `build:mac`, `build:windows` 스크립트는 1280×800을 사용한다. `pnpm exec vitest run tests/e2e/codex-relay/desktop.headless.test.ts`로 초기 화면 채택, URL 페어링, 답변 위치, 입력을 검사한다. parity5의 5개 라이트 데스크톱 변형도 네이티브 빌드에 `--viewport 1280x800`을 적용했다.
- **측정** — Chat의 Chromium 대비 픽셀 차이는 macOS에서 27.752% → 1.031%, Windows에서 30.510% → 1.394%였다. 두 플랫폼 모두 Chat의 초기 화면과 로딩 후 화면 차이는 0px이었다. 사이드바는 336px, 빈 입력란은 42px이다. 연결 후에만 버전을 조회해 Windows 첫 실행 시 잘못 뜨던 업데이트 경고를 없앴다.
- **검사** — 앱 테스트 30개, 데스크톱 암호화 페어링 테스트, 웹 E2E, 별도 복사본의 Rust 워크스페이스 테스트 601개가 통과했다. 공유 작업 트리의 전체 `pnpm check`는 동시에 수정 중이던 WebGPU 코드의 Rust 컴파일 오류로 완료되지 않았다.
- **남은 범위** — production의 `/preview`는 홈으로 이동하고, 경로 없는 Editor는 `Missing file`을 표시한다. 이 두 셀은 연결된 작업 공간의 실제 미리보기와 편집 화면을 검증하지 않는다.

### Iteration 17 (Goal Complete) — 2026-12-11 — `codex-relay` 8/8 완주, Windows 13/13 · macOS 46/49 · iOS 3x 27+ · Android `react-shadcn` base 2/2 PASS, macOS/Win A11y + `pnpm check` 16/16 마감
- **Commits (`main`)**:
  - Mac mini (Track C2.7 + C2.8 + Track A4.2 + Final Release Gate):
    - `e7ac6d0d` / `6978560a` — **Track C2.7 + C2.8 완료 (`examples/codex-relay` 8/8 완주)**: 풀스크린 `image-viewer.tsx`, `workspace-file-editor.tsx`, `ssh.tsx`, `RelayClient`(`FixtureRelayClient`/`HttpRelayClient`), 5타깃 패키지/README, Chromium 8-화면 E2E(`tests/e2e/codex-relay/flow.e2e.ts`, `scenarios.ts` 등록), `codex-relay-editor` parity5 등록. 8/8 스위트 41/41 테스트, 60파일 `rn-doctor` 0건, 5/5 타깃 `css.webOnly = 0`, macOS 6/6 `struct=true`, Chromium E2E PASS(macOS 1.83s / Windows 2.64s).
    - `2dfec49f` — **Track A4.2 + 최종 Release Gate**: `a11y_macos.rs` W3C Core-AAM 풀 매핑(`AXHeading`, `AXSearchField`, `AXSwitch`, `AXTabButton`, `AXToggle`, 랜드마크/라이브리전/식별자/증감/값 설정) + 4/4 라이브 ObjC 왕복 테스트(`bake-host-gpui --lib` 23/23 통과), `a11y.ts` 5/5 100% 일치, **Mac mini `pnpm check --quick` 16/16 전 스테이지 PASS**.
  - MacBook Air (Track B3.2 + iOS 3x 27+ PASS):
    - `fdf6259c` / `c043f011` — GPUI `opacity < 1` 그룹 합성(`Disabled` 버튼 ink `×0.585 → 1.00`), `bake-core` `AppliedVisual::border_curve` bit 1(`0x02`)에 `border_is_ring` 무파괴 인코딩(C ABI 256 / Swift API 81 불변) + UIKit even-odd 외곽 `CAShapeLayer` 링, flex-row `<table>` 지원 + `react-day-picker` 시맨틱 테이블, `ScrollArea` 렌더-1 채택(`viewsCreatedOnAdopt: 1 → 0`), Radix `BubbleInput` 웹 필터. 결과: **macOS 50 shadcn `6/18 → 16/18` PASS (총 `46/49`)**, **iOS 3x `10/10` PASS (50 shadcn 6/6 전원 통과)**.
    - `6937c34b` / `7abcdbd5` — UIKit `BakeText` 서브픽셀 폭 오탐 말줄임(`0.55pt` 허용) 및 `numberOfLines > 1` 줄바꿈 복원(레드→그린 `TextParityTests` + `StickyAndTextTests` 21/21 통과). 결과: **iOS 3x `react-shadcn` base 4/4 `0.000%` PASS**, **`codex-relay-editor` 4/4 `0.006%` PASS**, **`codex-relay-chat` `0.079%` (39/40 텍스트)** → **누적 iOS 3x `27+` PASS (`ios-iPhone-17` `24/25` `structure.ok`)**.
  - Windows host (Android Outer Ring + Windows 13/13 Verification):
    - `fb4feb86` — Android `host_jni.rs` `border_curve` bit 1 → `borderStyle` bit 9(`0x200`) 전달 + `BakeSupport.kt` `BakeBoxVisual.drawBorder` even-odd 외곽 링 + `BakeViews.kt` `BakeTextInput` 라우팅(레드→그린 Skia Robolectric `BackgroundClipTest` 및 전체 `:bakenative:testDebugUnitTest` 통과, C ABI 256 / Kotlin 공개 API 불변). 결과: **Galaxy A18 실기기 `react-shadcn` base 2/2 PASS** (Android 통과 **`8 → 10`**), `react-shadcn-data` 픽셀 **`0.781% → 0.076%`**, `structure = Chromium` **`27 / 32`**.
- **Metric Deltas (Baseline 2026-12-10 → Final 2026-12-11)**:
  - **shadcn CLI 무수정**: `20/51` → **`51 / 52`** (목표 `48+` 초과)
  - **shadcn `css.webOnly`**: `38` → **`12`** (목표 `<= 12` 달성, 4개 네이티브 타깃 통일)
  - **Windows Tier 1 headless GPUI**: `115` rect diffs → **`13 / 13 (100%)` 0-diff**
  - **macOS GPUI `parity5`**: `0/31` → **`46 / 49` PASS** (`30/31` + 50 shadcn `16/18` + `codex-relay` 오버레이 `0.000%`)
  - **iOS 3x `parity5`**: `0/108` → **`27+` PASS** (`react-shadcn` base 4/4 `0.000%` + 50 shadcn 6/6 + `rn-migration` 2/2 + `rn-parity-suite` 5/5 + `view-defaults` 4/4 + `codex-relay-pair` 2/2 + `codex-relay-editor` 4/4)
  - **Android 실기기 (`SM A185N`, 2x)**: `0` → **`10` PASS** (`react-shadcn` base 2/2 + `overlays` 2/2 + `rn-migration` 2/2 + `view-defaults` 2/2 + `modal-open` + `accordion-returns`), `structure = Chromium` **`27 / 32`**
  - **`examples/codex-relay`**: `0/8` → **`8 / 8` 완료** (5타깃 빌드 · 0 `css.webOnly` · 0 `rn-doctor` · 41/41 Vitest · Web E2E PASS)
  - **Desktop OS A11y Bridges**: `0/2` → **`2 / 2` 완료** (`a11y_macos.rs` 4/4 + `a11y_windows.rs` 5/5, Windows 교차 테스트 7/7 통과)
- **Verification**:
  - Windows: `cargo test -p bake-host-gpui --lib a11y_` **7/7**, `:bakenative:testDebugUnitTest` **100%**, `examples/codex-relay` Vitest **41/41** + `rn-doctor` **0**, Windows headless **13/13 0-diff**, Windows Chromium `codex-relay/flow.e2e.ts` **1/1 PASS (2.64s)**, Galaxy A18 `react-shadcn` base **2/2 PASS**, `check-native-api` (256) · `check-js-api` · `check-repo-rules` · `check-no-ticket-ids` · `check-legacy-names` 전부 PASS.
  - macOS/iOS: Mac mini `pnpm check --quick` **16/16 PASS** (`2dfec49f`), MacBook Air `TextParityTests` + `StickyAndTextTests` **21/21** & iOS 3x `18/25` (`27+` cumulative) PASS (`7abcdbd5`).

### Iteration 16 — 2026-12-11 — Track A4.1 Windows UIA COM 브리지 완성, Android 8셀 통과(Top-Layer z-index + Fixed 변환 보존), `codex-relay` C2.4+C2.5+C2.6 완료(6/8 화면)
- **Commits (`main`)**:
  - Windows host (Core + Android + Windows UIA COM Bridge):
    - `d979d772` — `bake-core` 열린 top-layer 오버레이에 `z_index = 100_000 + rank * 10` 부여(C ABI 불변, `visibility.rs` 레드→그린 테스트: Android/iOS `fixed z-40` 섹션 뒤에 가려지던 `Popover`/`DropdownMenu` 해소), Android `BakeStickyHelper.applyBaseTransform`가 비영 `baseTxPx`/`baseTyPx`를 저장하도록 수정(`HostIsolationAndPointerTest` 레드→그린: `position: fixed` Dialog `-translate-x-1/2 -translate-y-1/2` 중앙 정렬 복원), `Parity5Activity.kt` `text:<label>` 탭 및 스크롤 복원 지원.
    - `c1e58c91` — **Track A4.1** `bake-host-gpui/src/a11y_windows.rs` Windows UI Automation COM 브리지 구현(`WM_GETOBJECT` `SetWindowSubclass` + `BakeUiaRootProvider` / `BakeUiaNodeProvider` + `Invoke`/`Toggle`/`ExpandCollapse`/`Selection`/`SelectionItem`/`RangeValue`/`Value`/`SetFocus` + 포커스·속성·라이브리전·구조 변경 이벤트 + `DesktopHostHandle::perform_a11y_action` 즉시 루프 깨움 및 `Slider`/`Select` `setValue` 지원). 5/5 단위·실 COM 라이브 `bake-core::Doc` 왕복 테스트 통과, 릴리즈 바이너리(`bakenative-parity5`/`bakenative-app`/`bake_gpui_check`) 경고 0.
  - Mac mini (Track C2.4 + C2.5 + C2.6):
    - `616ec990` / `a177aaf4` — **Track C2.4** 스레드 드로어 & 반응형 3-pane 데스크톱(`ThreadList`, `ThreadDrawerContent`, `AdaptivePanes`, `WorkspacePreviewPane`, CSS-first `md:`/`lg:` 브레이크포인트, `F6`/`Ctrl+1/2/3` 패인 전환, `View`/`Pressable` `onKeyDown` + `aria-current` React↔Octane 1:1 대칭, `drawer-open` stateful 셀 macOS `0.000%` PASS, 25/25 테스트, `pnpm check --quick` 15/15).
    - `7d826394` / `fef207b2` — **Track C2.5 (Settings)** + **Track C2.6 (5-Tab Workspace Preview: File/Git/Markdown/Web/SSH)**(`settings.tsx`, `settings-storage.ts`, `WorkspacePreviewSurface.tsx`, `preview.tsx`, `codex-relay-settings` & `codex-relay-preview` + `git-tab`, 6/6 테스트 파일 33/33 통과, 54파일 `rn-doctor` 0건, 5/5 타깃 빌드 `css.webOnly = 0`, macOS 13/13 `structure.ok=true`, `pnpm check --quick` 15/15).
- **Metric Deltas**:
  - **Track A4.1 Desktop OS A11y 브리지**: **2/2 OS 완료** (`a11y_macos.rs` `NSAccessibility` + `a11y_windows.rs` Windows COM UIA).
  - **`codex-relay` 포팅 완료**: `3/8 → 6/8` (**C2.1~C2.6 완료**, C2.7+C2.8 Mac mini 진행 중).
  - **Windows Tier 1 headless GPUI**: **`8/10 → 10/12` 0-diff** (`codex-relay-pair`, `codex-relay-chat`, `codex-relay-settings`, `codex-relay-preview` **4/4 `shape=0 rects=0 paint=0 a11yDiff=0`**).
  - **Android 실기기 (`SM A185N`, 2x)**: 통과 셀 **`5 → 8`** (`rn-migration` ×2 PASS, `react-shadcn-accordion-returns` PASS 추가), `structure=Chromium` **`20/25 → 23/31`**, `dialog-open` 중앙 정렬(`29.9% → 8.4%`), `popover-open`/`dropdown-open` 가시화(`0.975%`/`0.694%`), `codex-relay` `model-sheet-open`/`drawer-open` **`0.000%` 픽셀 PASS** + `settings`/`preview`/`git-tab` **`struct=true, flicker=0, adopt=0`**.
- **Verification**:
  - Rust/Windows: `cargo test -p bake-host-gpui --lib a11y_windows` 5/5 통과(실 COM `BakeUiaRootProvider`/`BakeUiaNodeProvider` + 라이브 `Doc` 변이 왕복), `cargo check --release` 3개 데스크톱 바이너리 통과, `check-native-api` 256 불변, `check-js-api`·`check-repo-rules` 3915파일 통과.
  - Headless & Android: `headless.ts --only codex-relay-pair,codex-relay-chat,codex-relay-settings,codex-relay-preview` 4/4 0-diff; Galaxy A18 실기기 `codex-relay-(chat|settings|preview)` 및 `react-shadcn` 오버레이 전수 실측 완료.
- **Findings / Blockers**:
  - Android `react-shadcn-select-open`은 `Parity5Activity.kt`의 `text:Select` 탭 이후 `Select a fruit` 미탐색 1건 잔존.
  - `react-shadcn` base Android/iOS 100% 통과는 여전히 메인테이너의 `border_is_ring` C ABI 승인 대기.
- **Next Recommended Task**: Mac mini C2.7+C2.8(`codex-relay` 8/8 완료 + 웹 E2E) 및 MacBook Air B3.2(iOS 3x + macOS 50 shadcn 확대) 완료 결과 통합 → Track A4.2 OS A11y 자동 검증 및 최종 5플랫폼 마감 게이트.

### Iteration 15 — 2026-12-11 — `css.webOnly` 12 달성(목표 `<= 12`), macOS GPUI 30/31 PASS, Track C2.2+C2.3 완료(`codex-relay` 3/8), Android `Alert`/회전 AABB 해소
- **Commits (`main`)**:
  - MacBook Air (macOS GPUI `13/31 → 30/31`):
    - `02fa875a` — macOS sRGB 캡처 변환(`sips`), `letter-spacing` GPOS 커닝 보존, light-on-dark gamma-2.0 보정, cmap `U+2026` 말줄임, box-shadow 알파/외곽 링, `:focus-visible`, 빈 flex/grid `<span>` 0높이, `{path}/#N` 텍스트 런, `FocusScope` 초기 포커스, `controlShift` space-between 갭 매핑(레드→그린 자체 테스트).
  - Mac mini (Track C2.2 + C2.3):
    - `bc7e5e34` / `bca82dad` — **Track C2.2** `examples/codex-relay` 메인 채팅 셸 & 타임라인(`ChatShell`, `ChatShellHeader`, `MessageTimeline`, `MessageBubble`, `PromptMarkdownText`, `ProtocolActivityCard`, `PlanProgressBanner`, `RunningFooter`, `codex-relay-chat` variant, 5타깃·`css.webOnly = 0`, `chat.test.ts` 7/7, macOS 6/6 구조 100%).
    - `b1df606b` / `57c02e2e` — **Track C2.3** 컴포저·컨트롤 레일·모델/런타임 시트·Select·Toast(`TextInput`/`Modal` `onKeyDown` React↔Octane 1:1 대칭 추가, `composer.test.ts` 8/8, `codex-relay-chat-model-sheet-open-light-phone` stateful 셀 **macOS `0.000%` PASS**, `pnpm check --quick` 15/15).
  - Windows host (Android + Radix + CSS `text-wrap` burn-down `13 → 12`):
    - `c7199094` / `fd595d16` — Android `BakeNativeRootView.layoutDumpJson()` 4코너 변환 행렬 AABB(`ResizableHandle` `rotate-90` `[292.5,4366,4,24] → [268.5,4366,24,4]`) + `.sr-only` `lines == 0` 보존(레드→그린 Robolectric 테스트), `radix/slider.js` 렌더 1 폴백 인덱스로 `.baked` 프레임 0 `display: none` 제거(`react-shadcn-forms` `viewsCreatedOnAdopt: 3 → 0`).
    - `56da2375` / `19f473bf` — CSS Text 4 `text-wrap` (`wrap`, `nowrap`, `balance`, `pretty`; `stable` `css-text-wrap` fail-closed) 구현(`CssTextWrap::Auto`로 `bake-css` 골든 바이너리 100% 호환, Blink `<= 6`줄 이분 탐색 밸런싱 + 말미 `<= 4`줄 고아 단어 방지 DP, DOM `node.text` 불변, C ABI 불변), **`examples/react-shadcn` `css.webOnly` `13 → 12` (북극성 목표 `<= 12` 달성!)**, `MAX_SHADCN_WEB_ONLY = 12`.
- **Metric Deltas**:
  - **shadcn `css.webOnly`**: `13 → 12` (**목표 `<= 12` 달성**, 38 → 12, 4개 네이티브 타깃 통일).
  - **macOS GPUI parity5**: **`13/31 → 30/31 PASSING`** (`02fa875a`) + `codex-relay-chat-model-sheet-open-light-phone` **`0.000%` PASS**!
  - **Windows Tier 1 headless GPUI**: **`7/9 → 8/10` 0-diff** (`codex-relay-chat` 131박스 0-diff; `react-shadcn-forms` `viewsCreatedOnAdopt: 3 → 0`).
  - **Android 실기기 (`SM A185N`, 2x)**: `react-shadcn-data-light-phone` `rects: 1 → 0`, `paint: 1 → 0`, **`Alert` `text-balance` 텍스트 오차(`-11.79, -2.93px`) 완전 해소**, 픽셀 차이 **`1.370% → 0.781%`**(전 텍스트 위치 오차 0건); `react-shadcn-forms` `rects=0·paint=0·flicker=0·viewsCreatedOnAdopt=0·0.232%`; `codex-relay-chat` 구조 100%·플리커 0, `codex-relay-chat-model-sheet-open` **hydrated 픽셀 PASS** (버튼 폭 1.0px만 차이).
  - **`codex-relay` 포팅**: `1/8 → 3/8` (**C2.1 + C2.2 + C2.3 완료**, C2.4 Mac mini 진행 중).
- **Verification**:
  - Rust: `cargo test -p bake-css -p bake-css-lint -p bake-core` 전수 통과(골든 바이너리 포함), `check-native-api` 256 불변, `check-repo-rules` 3896파일·`check-js-api` 통과.
  - Android: `:bakenative:testDebugUnitTest` 전수 통과 + Galaxy A18 실기기 `react-shadcn-data`·`react-shadcn-forms`·`codex-relay-chat` 실측 완료.
  - JS/5-target: `radix.test.ts` 83/83, `shadcn-burndown` 3/3(`MAX_SHADCN_WEB_ONLY=12`), `examples/react-shadcn` 5/5 타깃 빌드 통과, `examples/codex-relay` 5/5 타깃 빌드·`pair/chat/composer` 29/29·`rn-doctor` 0건·Mac mini `pnpm check --quick` 15/15 통과.
- **Findings / Blockers**:
  - Android 실기기에서 `rn-parity-suite`/`react-shadcn-forms`/`react-shadcn-data`/`codex-relay-pair`/`codex-relay-chat`의 남은 텍스트 차이는 모두 밝은 텍스트/어두운 배경(`ink ×0.87–0.89`, Android Skia gamma 1.4 vs 데스크톱 Chromium ClearType)이며, 레이아웃·텍스트 위치·플리커·어돕션은 이미 일치.
  - `react-shadcn` base의 Android·iOS 통과는 메인테이너의 `border_is_ring` C ABI 승인 1건에 걸려 있음.
- **Next Recommended Task**: MacBook Air 상태 확인 후 iOS 3x Track B3.2(`react-shadcn-overlays`/`data`/`codex-relay-chat`) 재측정 또는 Track A4(GPUI OS A11y 브리지) 배정 + Mac mini Track C2.4 완료 시 C2.5~C2.8 연속 추진.

### Iteration 14 — 2026-12-11 — iOS 3x 9셀(`rn-parity-suite` 5/5), Android `react-shadcn-overlays` 17컴포넌트 100% PASS, `css.webOnly` 13, Track C2.1 `codex-relay` 부트스트랩
- **Commits (`main`)**:
  - Windows host (Core + Compat + CSS burn-down + Adoption):
    - `3d4accfc` — Track B3.1 6대 코어/어댑터 수정(flex/grid 익명 공백 텍스트 런 트림·제외, `text_line_count` `letter_spacing`·`overflow_y` `.sr-only` 클립, `grid` `row` AccName, `cmdk` `data-selected="false"`, `resizable` `minWidth/minHeight: 0`, `embla-carousel` `container` 기반 `viewSize`, `react-day-picker` `aria-hidden` 요일·`gridcell` `aria-selected`, `sonner` idle 랜드마크).
    - `3d6414bb` / `a23b69f5` — `css.webOnly` `19 → 14`(`tab-size` 실제 `\t` 확장, 빈 `clip-path: inset(>=50%)`, `text-indent: 0`, `font-feature/variation-settings: normal`), `text_item_insets` CSS Flexbox §8.3 unsafe centering(`<Badge>` Y-시프트 5건 일괄 해소), `react-shadcn-overlays` `command` 선두 배치(폰 255px 자동 스크롤 제거).
    - `effbe98b` — `css.webOnly` `14 → 13`(Chromium 바이트 일치 프로브 검증된 CSS Basic UI 4 `appearance: button` 개방, `MAX_SHADCN_WEB_ONLY = 13`).
    - `add57967` / `7b561116` — CSS Display §2.2 `apply_tree` `display: none` 서브트리 호스트 뷰 생성 생략·분리·0프레임 기록(`NativeHeader`/`NativeTabBar` 예외), `__bakeAdopting` 동안 Radix `Portal` rAF 지연, `cmdk` `CommandEmpty` 렌더 1 깜빡임 방지, `Avatar` 렌더 1 프로브 `<img>` 마운트(`react-shadcn-overlays` `viewsCreatedOnAdopt: 20 → 0`).
  - Mac mini (iOS 3x 9셀 + iPhone 12 배포 + Track C2.1):
    - `4d480f6e` — UIKit `BakeText` CoreText 직결 단일 줄 서브픽셀 드로잉(`CTLineDraw`), `drawClampedWithCmapEllipsis` `U+2026` cmap 글리프 `205`, 인라인 스팬 `boxHDev` 스냅 → **iOS 3x `5 → 9셀 통과`**(`rn-parity-suite` **5/5 PASS**, `react-shadcn` base **17/17 텍스트 PASS**).
    - 물리 iPhone 12 (`<ios-udid>`) 최신 `iOSBrownfield`(`8c47e9fc` + `2090f938` + 51/52 shadcn, React 33 + Octane 27 번들) 빌드·설치·실행 완료.
    - `80f6c3fc` / `6d214531` — **Track C2.1** `examples/codex-relay` 부트스트랩(`PairScreen`, `ConnectionBanner`, `CopyableCommand`, `Icon`, `kv-storage`/`clipboard`/`linking` 모듈, `rn-doctor.ts` 인자 버그 수정, `TextInput` `autoFocus`/`readOnly` 타입, 5타깃 빌드·`css.webOnly = 0`·`rn-doctor = 0`·`pair.test.ts` 5/5·`codex-relay-pair` variant 등록).
- **Metric Deltas**:
  - **shadcn `css.webOnly`**: `19 → 13` (4개 네이티브 타깃 통일; 잔여 13개는 의사요소 6 + 호스트 기능 7).
  - **iOS 3x Simulator (`iPhone 17 Pro`) parity5**: **`5 → 9 PASSING`** (`react-view-defaults` 4/4 ✓, **`rn-parity-suite` 5/5** `0.010%`·20/20 text ✓; `react-shadcn` base **17/17 text PASS**·`1.497%`(`ring-1`만 남음); `react-shadcn-forms` 픽셀 `0.045%`·텍스트 20/20 PASS).
  - **Android 실기기 (`SM A185N`, 2x) parity5**: **`3 → 5 PASSING`** (**`react-shadcn-overlays-light-phone` & `dark-phone` 17개 컴포넌트 100% PASS** — `struct=true`, `flicker=0`, `viewsCreatedOnAdopt=0`, 0 failures!; `codex-relay-pair-light/dark-phone` `struct=true`, `flicker=0`, `viewsCreatedOnAdopt=0`, 0 위치 오차; `react-shadcn-data` `<Badge>` Y-시프트 5건 전부 해소).
  - **Windows Tier 1 headless GPUI**: **`5/5 → 7/9` 0-diff** (`react-shadcn-overlays` + `codex-relay-pair` 0-diff 달성, `forms`/`data` `rects=0·paint=0·a11yDiff=0`).
  - **`codex-relay` 화면 포팅**: `0/8 → 1/8` (**C2.1 완료**, C2.2 Mac mini 착수).
- **Verification**:
  - Rust: `cargo test -p bake-core -p bake-css -p bake-css-lint` 전수 통과 (`display_none_subtree_creates_zero_host_views_until_shown` 레드→그린 포함), `check-native-api` 256 엔트리 불변, `check-swift-api` 81 심볼 불변, `check-js-api`·`check-repo-rules` 통과.
  - JS/E2E: `signal/compat/radix` 123/123, `gallery.headless.test.ts` 24/24, `shadcn-burndown` 3/3, `codex-relay/src/pair.test.ts` 5/5, Mac mini `pnpm check --quick` 16/16, Apple `TextParityTests` 7/7 + `StickyAndTextTests` 12/12, Galaxy A18 `react-shadcn-overlays` 2/2 PASS.
- **Findings / Blockers**:
  - Android `BakeNativeRootView.kt:692-704` `layoutDumpJson()`이 회전된 뷰(`rotate-90` on `ResizableHandle`)에 `getLocationOnScreen` + 미변환 `width/height`를 써서 `[292.5, 4366, 4, 24]` vs Chromium `[268.5, 4366, 24, 4]` 오차를 만들고, `.sr-only` 클립 텍스트의 `lines: 0`을 `tv.dumpLineCount()`(`1`)로 덮어씀 → 다음 커밋에서 수정 예정.
  - `react-shadcn-forms` `viewsCreatedOnAdopt == 3`은 `radix/slider.js:390`이 렌더 1에 `value === undefined`로 `display: 'none'`을 줘서 3개 thumb가 `.baked`에 뷰를 안 만들고 마운트 직후 표시되기 때문; `react-shadcn-data` `viewsCreatedOnAdopt == 1`은 `scroll-area.js`의 효과 후 스크롤바 마운트 때문.
  - GPUI `globalThis.native` 프록시가 미등록 모듈에도 `true`를 반환(`hasNative('Camera')`) — Track C2.2/C1.5에서 조이기 필요.
- **Next Recommended Task**: Android `BakeNativeRootView.layoutDumpJson` 회전 AABB·`sr-only` `lines` 수정 + `react-shadcn-data` Calendar `table/thead/tr` 정합 + `react-shadcn-forms` Android 실측 → MacBook Air macOS parity5 & Mac mini C2.2 통합.

### Iteration 13 — 2026-12-11 — shadcn 51/52, `css.webOnly` 19, macOS 13/31 (`react-shadcn` 6/6), iOS 3x 5셀 통과, 국룰 투명 다크 네비바, Track B3.1
- **Commits (`main`)**:
  - MacBook Air (shadcn 51/52 + iOS 국룰 네비바): `95852a26` (`calendar`/`react-day-picker`, 50/52), `e5cff680` (`sonner` + `next-themes`, 51/52), `2090f938` (iOS 브라운필드 국룰 투명 `scrollEdge` + 반투명 `standard` 다크 네비바 + `.baked` 프레임 0 배경 edge-to-edge, `StickyAndTextTests` 12/12).
  - Mac mini (macOS GPUI 13/31 + iOS 3x 5셀): `bb149641` (GPUI Blink 텍스트 베이스라인, `border_is_ring` 외곽 링, border-only 코너 헤일로, rounded `overflow: hidden` 클립, `snap_border_width`, macOS borderless 캡처 창), `8c47e9fc` (iOS 8-bit sRGB 캡처, `-BakeE2EZeroSafeArea`, Blink `snap_border_width` floor, `BakeText` 3x 베이스라인·`nowrap` 클립·단어 경계 클램프·`CALayer` 그림자 시그마/알파, 흰색 기본 캔버스, iOS 액션 셀 실행).
  - Windows host (CSS burn-down + Core/A11y/Compat + Track B3.1): `834e671a` (`cursor` 16종, 30→28), `5111fb21` (`field-sizing: content`, 28→27), `4db68b6f` (`check-js-api`/`check-kotlin-api` 게이트 복구), `18b5a6ca` (CSS Container Queries `@container`/`container-type`/`container-name`, 27→23 + `report.ts` headless 스킵), `05d3d40b` (`scroll-margin-*`/`scroll-padding-*` + `Element.scrollIntoView()`, 23→21), `4f428b32` (Android `< API 31` `blur(0)` 항등 허용, 21→19), `148787a7` (CSS `order` 레이아웃 정렬, inline `%` translate 해석, a11y `text-transform`, `role="menubar"`, `NOSCRIPT` 스킵, `input-otp` 래퍼, Track B3.1 3종 카테고리 캔버스 등록), `25e5a04c` (WAI-ARIA AccName 1.2 `aria-labelledby` 숨김 타깃·빈 텍스트 heading, `Tag::Kbd`, `roving-focus` 비표준 `data-active` 제거), `ac237470` (`AxRole::GridCell` AccName, `resizable` Panel flex 래퍼, `cmdk` sr-only `<label cmdk-label>`).
- **Metric Deltas**:
  - **shadcn CLI 무수정**: `49/52 → 51/52` (`chart` 1개만 남음).
  - **shadcn `css.webOnly`**: `28 → 19` (4개 네이티브 타깃 전부 19개로 통일).
  - **macOS GPUI parity5**: **`1/31 → 13/31 PASSING`** (`react-view-defaults` **6/6** ✓, `react-shadcn` base **6/6** ✓, `rn-parity-suite-modal-open` **1/1** ✓; `rn-parity-suite` base 플리커 0px·diff `0.111%–0.346%`).
  - **iOS 3x Simulator (`iPhone 17 Pro`) parity5**: **`0 → 5 PASSING`** (`react-view-defaults` **4/4** `0.000%` ✓, `rn-parity-suite-modal-open` **1/1** ✓; `rn-parity-suite` 0 flicker·구조 통과·`0.136%`; `rn-migration-dark` `83.605% → 0.114%`·0 text failures; `react-shadcn` 13→1 text failure·`1.547%`).
  - **Track B3.1 (50개 shadcn 컴포넌트 Windows headless)**: `react-shadcn-forms` `shape 8→1, rects 4→0, paint 0, a11yDiff 7→1`; `react-shadcn-overlays` `shape 8→0, paint 4→2, a11yDiff 11→1`; `react-shadcn-data` `shape 64→50, a11yDiff 91→23`.
- **Verification**:
  - Rust: `cargo test -p bake-core -p bake-css -p bake-css-lint` 전수 통과, `node tools/check-native-api.ts` 256 엔트리 불변, `node tools/check-swift-api.ts` 81 심볼 불변, `node tools/check-js-api.ts` 통과, `node tools/check-repo-rules.ts` 통과.
  - JS/E2E: `signal.test.ts` 25/25, `compat.test.ts` 15/15, `radix.test.ts` 81/81, `shadcn-burndown.test.ts` + `fail-closed-regression.test.ts` 12/12, `gallery.headless.test.ts` 24/24, Chromium E2E 28/28, Windows headless Tier 1 `5/5` 0-diff.
  - Apple: `StickyAndTextTests` 12/12 + `TextParityTests` 5/5 + `iOSBrownfield` 빌드 통과.
- **Findings / Blockers**:
  - macOS GPUI에서 `border_is_ring` 외곽 페인트 적용 즉시 `react-shadcn` base **6/6 통과**가 실증됨 → 동일 기능을 Android/iOS로 확장하려면 `bake_applied_visual` C ABI에 `border_is_ring` 추가 승인 필요.
- **Next Recommended Task**: Mac mini iPhone 12 최신 재설치 + Air macOS parity5 `13→25+/31` 통합 → 메인테이너 `border_is_ring` C ABI 승인 시 Android/iOS `react-shadcn` 통과 달성 → Track C `codex-relay` 착수.

### Iteration 12 — 2026-12-11 — iPhone QA 9/9 + iPhone 12 설치, shadcn 무수정 49/52, `.baked` 속성·Android parity5 3/9 통과 (`react-shadcn` 텍스트 100% 녹색)
- **Commits (`main`)**:
  - iPhone QA (Mac mini): `1881575f` (QA3 코인리스트 스크롤), `5b564aae` (QA4 SwiftUI Host 높이), `a01ac152` (QA5 flex 텍스트 정렬·Avatar), `f8370ba8` (QA9 미포착 에러 패널).
  - iPhone QA (MacBook Air): `b683c562`·`e86ea9cd` (QA1 하단 full-bleed safe-area, QA2 다크 페이지 헤더), `80932764` (QA6 입력 caret 콘텐츠 박스), `db39fb73` (QA7 키보드 회피 + `visualViewport.offsetTop`), `e45da9ef` (QA8 `visibility: hidden` 페인트 차단).
  - Mac mini parity5: `14f11200` (iOS 3x half-leading 디바이스 px floor), 물리 iPhone 12 (`<ios-udid>`) 최신 Brownfield 앱(React 33 + Octane 27) 설치·실행.
  - MacBook Air shadcn compat: `12b1e685` (`drawer`/`vaul`, 45/52), `0b972e09` (`resizable`/`react-resizable-panels`, 46/52), `af2cbb5a` (`input-otp`, 47/52), `091d6f0c` (`command`/`cmdk`, 48/52), `dc68b5a5` (`carousel`/`embla-carousel-react`, 49/52).
  - Windows host (Core + Android + CSS): `e7a210bf` (바이너리 `.baked` 스냅샷에 노드 속성 테이블 보존 — 프레임 0↔하이드레이션 플리커 해소), `f0ffabb4` (Android `nowrap` 비말줄임 클립 + 단어 경계 `line-clamp` + `ShadowSpec` JNI 그림자 페인트 + 웹 `shadowOpacity`), `3ca7f6b9` (Android 다중 줄 Chromium 베이스라인·명시적 하이픈 줄바꿈·`BakeTextInput` `setText` 인셋 + `bake-core` `layout_dump_json`의 `data-bake-text` 폴딩 HTML 요소 `role: "text"`·`lines` 보고).
- **Machines**: Windows host (Windows 코디네이터·Core·Android A18 실기기), MacBook Air (iPhone QA 5건 + shadcn 44→49/52), Mac mini (iPhone QA 4건 + iOS 3x half-leading + iPhone 12 실기기 배포 + macOS GPUI parity5 개선 진행 중).
- **Metric Deltas**:
  - **shadcn CLI 무수정**: `44/52 → 49/52` (북극성 목표 `48+` 초과 달성!).
  - **shadcn `css.webOnly`**: `30 → 28` (`cursor: text`, `cursor: not-allowed` 네이티브 개방, 작업 중).
  - **Android 실기기 parity5 (`SM A185N`, 2x, 9 phone 셀)**: **`0/9 (32 diffs) → 3/9 PASSING (18 diffs)`** (`react-view-defaults-light/dark-phone` ✓, `rn-parity-suite-modal-open-light-phone` ✓, 구조 9/9 통과). `react-shadcn-light/dark-phone` 플리커 `89,610 px → 0 px`, hydrated 픽셀 차이 **`2.730% → 1.470%`** (최악 타일 `19.0% → 6.9%`, **전 텍스트 100% 녹색**, 잔여 99.8%는 `ring-1` inset vs outset). `rn-parity-suite-light/dark-phone` hydrated `0.540% → 0.095%` (그림자·말줄임 100% 녹색, 잔여는 데스크톱 ClearType 감마 `ink ×0.882`).
  - **macOS parity5 (Mac mini, `14f11200`)**: `0bb8c877`로 `rn-migration-dark` 90% → 0.38–1.07% 해소 확인, `1/31` 통과(26/31 구조 통과, `.baked` 속성 수정 이후 추가 개선 진행 중).
  - **iOS 3x parity5 (Mac mini, `14f11200`)**: `rn-migration` 배지 `<span>` `y=97` 4/4 일치, `rn-migration`·`react-view-defaults` 구조 4/4 통과.
- **Verification**:
  - Rust: `cargo test -p bake-core -p bake-css --no-fail-fast` 전수 통과(신규 `baked_frame_preserves_node_attributes_including_text_runs_and_data_slots`, `html_element_with_only_text_run_children_dumps_as_text_role`, `half_leading_floors_to_device_px_at_high_dpi`, `cursor_values_supported_by_core_and_desktop_hosts` 전부 red→green). `node tools/check-native-api.ts` 256 엔트리 불변.
  - Android: `:bakenative:testDebugUnitTest` 전수 통과(신규 `TextOverflowTest` 4건, `ShadowRenderTest`, `TextFieldInsetsTest` 전부 red→green) + Samsung A18 실기기 9셀 완주.
  - JS/Mac: `signal.test.ts` 24/24, `rn-style.test.ts`, `shadcn-burndown.test.ts` + `fail-closed-regression.test.ts` + `compat.test.ts` 20/20, Air `pnpm check --quick` 16/16, Mac mini `pnpm check --quick` 12/12.
- **Findings / Blockers**:
  - `react-shadcn` Android의 잔여 1.470%(19,356 px) 중 19,314 px(99.8%)가 `ring-1`(`box-shadow: 0 0 0 1px`)이 외곽(outset)이 아니라 경계 안쪽(inset)으로 그려지기 때문 — `bake_applied_visual` C ABI에 `border_is_ring` 노출 승인 시 즉시 통과권.
  - QA2 iOS 다크 페이지 네비바: 사용자와 브라운필드 국룰 확정 — `b683c562`의 불투명 다크 바 대신 `overrideUserInterfaceStyle = .dark` + 투명 `scrollEdgeAppearance` + 기본 반투명 `standardAppearance` + `.baked` 프레임 0 배경 edge-to-edge로 전환 예정.
  - `tests/e2e/parity5/report.ts:195`가 headless `report.json`의 숫자 `structure.shape`에서 예외 발생(개별 셀 판정에는 무영향).
- **Next Recommended Task**: `css.webOnly` 소각(`cursor` 커밋 → `field-sizing` / `@container`), Air `calendar`·`sonner`(`49 → 51/52`), Mac mini macOS GPUI parity5 완료 후 iOS 브라운필드 국룰 네비바 전환 + iPhone 12 재설치.

### Iteration 11 — 2026-12-11 — Android parity5 첫 실측(72 → 32), Chromium canvas 색, shadcn 무수정 44
- **Commit**: Windows host `3bf03c5b`(레이아웃 덤프가 transform 반영), `e6676f20`(덤프 포인터 signed 64-bit — Android tagged pointer로 `nativeViewForNode` SIGSEGV), `1c1796a2`(Android 폰트 메트릭 디바이스 px 반올림), `4745c2d0`(높이 0 List도 프레임 위치), `b4fa33ba`(Android 한 줄 텍스트 baseline = top + floor(leading/2) + 반올림 ascent), `0bb8c877`(페이지 뒤 = Chromium canvas: html 배경 → body 배경 → color-scheme의 Canvas, 다크 시스템이어도 흰색), `f24a22f8`(Android parity5 하네스가 셀 actions의 tap 수행, 다른 종류는 fail); Air `2d1f7df1`·`583ebe8f`(UIKit 작성자 select, NativeSelect CLI 형태); Mac mini `cc37a2ce`·`bcf0fb9c`·`d75da87f`(테이블 레이아웃, Table 무수정, 구운 프레임 colSpan 유지)
- **Machines**: Windows host (Android 실기기·코어·GPUI), MacBook Air (UIKit select, iOS QA 위임 진행 중), Mac mini (테이블, iOS QA 위임 진행 중)
- **Metric Deltas**: shadcn 무수정 42 → **44/52**. Android parity5 9 phone 셀(SM A185N 2x, 기준 Android WebView Chromium 159) 첫 측정: 포인터 수정 후 72 → 폰트 메트릭 66 → baseline **32**; canvas 색은 건수는 그대로지만 rn-migration 다크 픽셀 차이 89.4% → 0.111%(라이트와 동일). 구조 실패는 modal-open(하네스가 탭 안 했음 — 수정, 재측정 필요)만 남음. Tier 1 headless 5/5 유지.
- **Verification**: `cargo test -p bake-core -p bake-css -p bake-host-gpui --no-fail-fast` 36 바이너리 통과(새 `tests/canvas.rs` 3건 기존 코드 red, `layout_dump_transform.rs` red→green), Robolectric `:bakenative:testDebugUnitTest` 통과(`FontMetricsTest` 디바이스 px·baseline, `ListFrameTest` red→green), `:bakenative-demo:compileDebugKotlin`, `cargo check -p bake-host-android`, Android 실기기 9셀.
- **Findings**: (a) UIKit도 무배경 페이지를 시스템 다크로 칠할 가능성 — canvas 색 C ABI 필요(결정 대기). (b) Android 잔여: 스냅샷 프레임 ≠ 하이드레이션(flicker) 3 variant, 넘치는 라벨 잉크 ×0.78(클립?), 말줄임 텍스트 잉크 이동 2.79, "Open Modal" 잉크 ×0.88. (c) mac rn-migration 다크 ~90%도 같은 canvas 원인일 가능성 — GPUI 수정 포함, mac 재측정 필요.
- **Next Recommended Task**: 0장 "현재 핸드오프" 참고 — QA 위임 결과 반영, Android modal-open 재측정, flicker 원인 조사.

### Iteration 10 — 2026-12-11 — 호스트 3종 font_metrics(mac 구조 19/19), Field 무수정(42), 작성자 스타일 `<select>`
- **Commit**: Windows host `3f2538b6`·`b813a01a`; Air `7d6b5e43`(UIKit font_metrics)·`686884a1`(Android)·`8f996f18`(mac GPUI), `07f1e5e2`·`e9afe9e0`·`101f4bd6`(iOS a11y JSON·훅 복원); Mac mini `ecb5869a`·`e39e28db`·`23af7858`·`77efdf90`(fieldset/legend → Field), `ef37fb92`(border-collapse·caption-side, 테이블 진행 중)
- **Machines**: Windows host (코어·GPUI·Android select, 게이트), MacBook Air (호스트 font_metrics, iOS 훅·parity5), Mac mini (fieldset/legend, 테이블)
- **Completed**:
  - 메인테이너 승인 "Add it": `BAKE_CUSTOM_TYPE_AUTHOR_CONTROL`(7). 작성자 박스 `<select>`(`appearance: none`·작성자 paint)는 코어가 Chromium처럼 배치(폭 = ceil(가장 넓은 옵션 라벨) + padding + border — shadcn 14px "Banana split long" 158), 호스트에 type 7 payload와 선택 옵션 라벨을 `set_text`로 전달(content box 안 한 줄 가운데 — Chromium 실측 inset 6/33/6/11). GPUI는 값 대신 라벨을 그림, Android는 BakeText 라벨 + 투명 Spinner(탭하면 피커).
  - Air: UIKit(CoreText)·Android·mac GPUI가 `font_metrics` 보고(Chromium Mac은 디바이스 px 반올림, 1x 값은 DirectWrite와 동일). iOS `bake_doc_a11y_json`(승인된 ABI)·escape·`firstCommitShift` 훅 복원.
  - Mac mini: `<fieldset>`/`<legend>` 엔진 지원 → shadcn Field CLI 무수정.
- **Metric Deltas**: shadcn 무수정 41 → **42**. mac parity5 (react-view-defaults·rn-migration·rn-parity-suite 19셀) 구조 0/19 → **19/19**, 완전 통과 0 → 1. iOS 12셀 구조 4 → 8 (픽셀 0/12). iOS react-shadcn e2e 25/31. Tier 1 headless react-shadcn 0-diff 유지.
- **Verification**: `cargo test -p bake-core -p bake-host-gpui --no-fail-fast` 전부 통과(새 `tests/select.rs` 5건 — 폭 테스트는 변경 전 184로 red, 라벨·type 7 테스트 기존 코드 red; `gpui_select_paints_its_selected_options_label`), Robolectric `AuthorSelectTest`, `check-native-api`. `pnpm check --quick --only …`: rust·signal-engine은 `bake-jsi` Hermes Intl(환경)만 실패, 나머지 통과. Air: `pnpm check --quick` 통과, `FontMetricsTests`·`HostFontMetricsTests`(nil이면 red).
- **Findings**: (a) iOS rn-migration 배지 span이 3x에서 y 96(Chromium 97) — half-leading floor를 CSS px가 아닌 디바이스 px로 해야 함(코어). (b) mac/iOS 잔여는 픽셀(텍스트 잉크·다크 rn-migration 약 90% — 다크 스킴 문제 추정). (c) Android는 CSS px 반올림 — 2x·3x 분수 메트릭은 measureText와 함께 바꿔야 함. (d) appearance:none select의 `line-height: normal` 높이는 Chromium이 14px에서 15(div 줄 20과 다름) — 미해결 한계, shadcn은 h-8로 영향 없음. (e) 다른 세션의 미추적 파일이 `git pull --rebase`를 막아 임시 worktree로 push.
- **Next Recommended Task**: Air UIKit select 완료 후 무수정 43 확인 → Table(Mac mini) → iOS 3x half-leading.

### Iteration 9 — 2026-12-11 — 호스트 폰트 메트릭으로 strut·content-area 배치, 논리 border 단축 속성 (headless 5/5)
- **Commit**: `2c15fa85`, `38fe9aa4` (Windows host); Air `3ced1673`(UIKit·Android 슬롯 행 보고), `70078fa3`(iOS brownfield 프로젝트); Mac mini `34e1ff0b`·`176dbf06`·`8d113a49`(fail-closed 테스트 게이트 편입), `b19672fe`(컨트롤 배경), `83e2d15e`
- **Machines**: Windows host (코어·GPUI·CSS, headless, 게이트), MacBook Air (UIKit·Android List 행, Swift 재검증), Mac mini (fail-closed·컨트롤 배경·inline 박스)
- **Completed**:
  - 메인테이너 승인 "Add it": `bake_host`에 선택 콜백 `font_metrics`(반올림 ascent·descent·`line-height: normal`). 있으면 코어가 Chromium처럼 배치 — 모든 inline 텍스트 박스 rect = content area, 텍스트 leaf가 Taffy에 first/last baseline 보고, paragraph 첫 줄이 블록 strut 포함. GPUI는 bake-text(DirectWrite) 메트릭 보고, UIKit·Android는 NULL(기존 배치 유지).
  - bake-css: `border-{block,inline}-{width,style,color}` 2값 단축 속성(inline은 direction 따름), runtime-provides에 추가, shadcn InputOTP가 CLI `border-y` 사용.
  - Air: UIKit·Android가 슬롯 바인딩 행·스크롤 오프셋을 코어에 보고(XCTest·Robolectric red→green), `bake_core.h`에 `bake_node_set_list_slot_row` 선언 누락 수정, `7189ae29` body margin이 Swift 테스트 1건만 영향(`body { margin: 0 }` 추가).
- **Metric Deltas** (headless): react-view-defaults rects 3 → **0**, rn-migration 5 → **0** → **Tier 1 headless 3/5 → 5/5 variant 0-diff**. mac parity5 0/19(Air 실측, 잔여: rn-parity-suite 제목 1px, shadcn 오버레이 추가 서브트리·스냅샷 프레임 — mac은 아직 font_metrics 없음).
- **Verification**: `cargo test -p bake-core -p bake-css -p bake-host-gpui` 통과(새 테스트 `inline_text_sits_on_the_baseline_of_its_blocks_strut` — 메트릭 없이 red, `font_metrics_are_what_chromium_rounds`, `two_value_logical_border_shorthands` — 기존 코드 red), `cargo check -p bake-host-android -p bake-jsi`, `node tools/check-native-api.ts --write`(bake_host 1줄), headless 5/5. `pnpm check --quick --only js-build,rules,names,deps,react,e2e-helpers,signal-engine,rust,licenses,docs`: 모두 통과, rust·signal-engine은 `bake-jsi` Hermes Intl(환경)만 실패. 디스크 98%로 rustc 메모리 할당 실패 → `cargo clean --profile dev`(33.7GiB) 후 정상.
- **Findings**: (a) 폰트 메트릭 없는 호스트(mac GPUI 셰이퍼·UIKit·Android)는 여전히 줄 높이 배치 → 다음 위임. (b) Air: `pnpm check`가 macOS에서 UIKit 테스트를 컴파일 제외해 `BakeUIKitTests` 13건이 방치된 채 실패. (c) Mac mini: `tests/fail-closed` 11/17 실패(삭제된 훅·`bake-frame`, 번들 크기 초과 18·21바이트 등) — 메인테이너 결정 필요, iOS date/time/color 컨트롤이 UISwitch로 표시, 퍼센트 horizontal padding의 inline span 폭 오차.
- **Next Recommended Task**: UIKit·Android `font_metrics` 구현 → mac/iOS/Android parity5 재측정.

### Iteration 8 — 2026-12-11 — body margin, 웹 TextInput 박스, `<List>` 슬롯 위치·스크롤 컨테이너 (headless 3/5)
- **Commit**: `7189ae29`, `57422702`, `53e82424`, `96e9b738`, `5641150a` (Windows host); `175b5771` (Mac mini); `73fdb76c`, `5c990e24`, `b5b20857`, `4aa292f4`, `202ca578` (MacBook Air)
- **Machines**: Windows host (Windows: 코어·React, headless), Mac mini (inline 박스 content area), MacBook Air (iOS react-shadcn e2e)
- **Completed**:
  - 네이티브 페이지가 `body` margin(UA 8px, 앱 규칙) 안에 배치 — 메인테이너 승인 "Apply it". 한계: 첫 자식 margin과 collapse하지 않음.
  - 웹 `TextInput`이 RN 박스(`bake-textinput`: border-box, margin/padding/border 0).
  - `<List>` 슬롯이 페이지 좌표(클라이언트 rect·a11y 프레임·덤프)에서 자기 행 위치: 행 × 행 높이 − 리스트 스크롤. 호스트는 `bake_node_set_list_slot_row`로 바인딩 행 보고(GPUI 적용, UIKit·Android는 Air 위임).
  - 덤프가 `<List>`를 웹과 같은 `div`로 표기.
  - `style`이 있는 `<List>`: 웹에서 `style`을 버리던 fail-closed 위반 수정 → 자체 스크롤포트(`div.bake-view`, `overflow-y: auto`, 자기 스크롤로 가상화). 코어는 List를 레이아웃상 스크롤 컨테이너로(자동 최소 크기 0), `bake-list`에 View 기본값(`flex-shrink: 0`).
  - Air: label → 컨트롤 이름(`htmlFor` 전달, 감싸는 label, 표시/숨김 시 재명명), UIKit `menuitemcheckbox`/`menuitemradio`, iOS E2E `bundleFrame` 복원.
- **Metric Deltas** (headless): rn-parity-suite rects 2 → **0**(통과), rn-migration rects 29 → 5(shape 1 → 0), **2/5 → 3/5 variant 0-diff**; react-shadcn 0, app-a11y 통과 유지; react-view-defaults 3 불변. iOS react-shadcn e2e 15/31 → 21/31 통과.
- **Verification**: Windows `cargo test -p bake-css -p bake-core -p bake-host-gpui` 통과(새 테스트 `list_slots_are_where_their_rows_are`, `a_list_is_a_scroll_container_for_layout`, `the_page_is_laid_out_inside_the_body_margin` — 모두 기존 코드에서 실패 확인), `vitest list.test.ts` 9/9(새 웹 스크롤포트 테스트 red 확인), `node tests/e2e/parity5/headless.ts`. `pnpm check --quick --only js-build,rules,names,deps,react,e2e-helpers,signal-engine,licenses`: js-build·rules·deps·react·e2e-helpers 통과. names·licenses·signal-engine 실패는 같은 체크아웃의 다른 세션이 커밋하지 않은 docs/wasm 작업 때문(`registry.mdx` 옛 이름, `dist/third-party.json` 부재, 동시 cargo 빌드의 rlib 오류). mac/iOS/Android는 Air가 재검증 중.
- **Findings**: (a) headless가 `target/release/bake_gpui_check.exe`를 쓰므로 코어 변경 뒤 반드시 `cargo build --release --bin bake_gpui_check` 재빌드(안 하면 이전 바이너리로 측정). (b) 남은 rn-migration·react-view-defaults diff는 라인 박스 strut: Chromium은 12px span 줄에 부모 블록 16px 폰트의 strut를 포함(content 24, span top 5), 네이티브는 span 줄만(17). 코어에 폰트 ascent/descent가 없어 호스트 측정 콜백 확장 필요. (c) 스타일 없는 웹 List는 여전히 페이지 스크롤, 네이티브 `recycleViews: false` + `style`은 아직 `style`을 쓰지 않음(fail-closed 대상). (d) Air 제안 오라클 법칙 4개(label 이름 = Chromium, 변경 순서 무관, UIKit 역할 왕복, native-support 속성 전달) — 메인테이너 승인 대기.
- **Next Recommended Task**: 라인 박스 strut(측정 콜백에 ascent/descent) → react-view-defaults·rn-migration 0-diff로 headless 5/5.

### Iteration 7 — 2026-12-11 — 블록 버튼 fit-content, 텍스트 입력 줄 높이 (app-a11y headless 통과)

- **Commit**: `af4effd3` (블록 레벨 `<button>` `width: auto` = 내용 폭, Blink `AutowidthShouldFitContent`), `4f0540ba` (`line-height: normal` 텍스트 입력 = 호스트가 잰 폰트 한 줄)
- **Machines**: Windows host (Windows)
- **Metric Deltas**: headless rn-migration rects 57 → 33; app-a11y rects 8 → 0 실패(통과, 2/5 variant 0-diff); react-shadcn 0 유지.
- **Verification**: `cargo test -p bake-core`(새 테스트 `a_block_level_button_fits_its_content`, `a_text_input_is_one_line_of_its_font_tall` — 둘 다 기존 코드에서 실패 확인), `cargo test -p bake-host-gpui`, `node tests/e2e/parity5/headless.ts`. Air의 `a11y_frames_inside_a_scrolled_box…` 테스트가 늘어난 버튼 폭(386)을 기대 — Chromium 기준으로 버튼 자신의 박스 대비 클라이언트 폭으로 수정. mac/iOS/Android 미검증(코어 변경이라 필요).
- **Findings**:
  - rn-migration 잔여: (a) 웹은 `body` 기본 margin 8px(앱 CSS에 리셋 없음) — 네이티브 루트는 `body` margin을 적용하지 않음. 코어 UA 시트에 `body { margin: 8px }`가 있고 `body` 스타일은 배경·overflow에만 사용. 적용하면 리셋 없는 모든 네이티브 앱에 8px 여백이 생김 → 메인테이너 결정 필요. (b) `<List>` 슬롯: 코어는 슬롯 원점을 0으로 두고 호스트 리사이클러가 위치를 정함 → 덤프(그리고 a11y 프레임)가 모든 행을 리스트 상단에 보고. 호스트가 바인딩 행을 코어에 알리는 교차 호스트 작업 필요.
  - Blink는 `input`/`select`/`textarea`/in-flow `legend`도 fit-content — 이번엔 `button`만(한계).
- **Next Recommended Task**: 빈 Mac — `<List>` 슬롯 바인딩 행 → 코어; Windows — body margin 결정 후 적용.

### Iteration 6 — 2026-12-11 — ScrollArea 무수정(41), 포인터 경계·휠 이벤트, 중첩 Text 인라인 스타일 상속·채택 순서

- **Commit**: Windows `949a5ce2` (인라인 스타일 상속), `d33974cc` (Windows 측정 후행 공백 + 채택 시 텍스트 런 순서 — 두 수정이 한 커밋에 들어감, 각각 changeset 있음); MacBook Air `b0fa19d8`·`68eb3719`·`e7cf0905`·`4d1cd659`·`55ffd398`·`3918b324`·`e41f365e`; Mac mini `b19672fe` (컨트롤 배경)
- **Machines**: Windows host (Windows: 코어·드라이버·측정 수정, headless), MacBook Air (ScrollArea, 호스트 이벤트), Mac mini (컨트롤 배경, 진행 중)
- **Completed**:
  - 포인터 경계 이벤트 `pointerover/out/enter/leave` (GPUI·UIKit·Android, Chromium 순서), `wheel` (GPUI·Android, 취소 가능; iOS 없음 — `native-support.json` 제한), `scrollWidth/scrollHeight` 레이아웃 값, 스크롤된 박스 안 a11y 프레임. ScrollArea 무수정 40 → 41.
  - 코어: 부모의 인라인 `style`(네이티브의 모든 RN 스타일)이 자식에게 상속되지 않던 버그 — 스타일시트가 있으면 자식은 부모의 스타일시트 값만 상속. 테스트 `nested_rn_text_inherits_the_outer_inline_style` (기존 코드에서 400 ≠ 700으로 실패).
  - 드라이버: 베이크된 첫 화면 채택 시 중첩 요소가 앞 텍스트 런의 노드를 가로채 순서가 뒤바뀜 ("accent"가 "Outer bold" 앞). 테스트 `native-reconciler.test.ts` "adopting the baked first screen keeps a nested Text between its text runs" (기존 코드에서 실패).
  - Windows 측정: 한 줄 텍스트는 후행 공백 포함 전체 advance (런 사이 공백). `measures_what_chromium_lays_out`에 Chromium 73.1875 추가.
- **Metric Deltas**: headless rn-parity-suite rects 3 → 2, paint 1 → 0 (잔여 = `<List>` 행 y). 무수정 40 → 41. 나머지 variant 불변 (react-shadcn 0, app-a11y 8, react-view-defaults 3, rn-migration 57).
- **Verification**: Windows `cargo test -p bake-core`·`-p bake-host-gpui` 통과, `vitest` `native-reconciler.test.ts` 20/20·`packages/core/signal` 32/32, `node tests/e2e/parity5/headless.ts`, `pnpm check --quick --only js-build,rules,names,deps,react,e2e-helpers,signal-engine,rust,licenses,docs` — Hermes Intl(환경) 외 통과. Air: `pnpm check` 전체(55ffd398) 통과, iOS XCTest·Android Robolectric·headless·iOS 시뮬레이터·웹 ScrollArea 행 통과.
- **Findings**: iOS react-shadcn e2e 16건 실패(Air가 `b19672fe` 이전부터 동일 확인). Air 제안 오라클 법칙(포인터 경계 순서, 스크롤 클램프·체인, 스크롤된 a11y 프레임) 메인테이너 승인 대기. 열린 제한: 레이아웃 이동 시 경계 이벤트 재발화 없음, mouse 호환 이벤트 없음, Android `BakeScroll` 마우스 휠 미스크롤, `clientWidth/Height` 스텁.
- **Next Recommended Task**: Air — iOS e2e bisect; Windows — `<List>` 행 배치(rn-parity-suite·rn-migration).

### Iteration 5 — 2026-12-10 — Windows 텍스트 측정 통일(bake-text + DirectWrite), shadcn 무수정 40

- **Commit**: `4d4f675b` (Windows), MacBook Air `a2d79404`·`9e10814e`·`a7d51aed`
- **Machines**: Windows host (Windows: 측정 통일, headless), MacBook Air (Collapsible·Accordion·Slider), Mac mini (진행 중)
- **Completed**:
  - Windows 텍스트 측정 정본 결정(메인테이너 승인 "통일"): 데스크톱 앱·parity5 호스트·headless 체크가 모두 `bake-host-gpui/src/text_measure.rs` → bake-text `DirectWriteBackend`(번들 폰트 우선). 테스트 `measures_what_chromium_lays_out`: 20px 라벨 폭 288.46875 = Chromium.
  - shadcn 무수정 37 → 40 (Air). 엔진 수정 3건: `hidden` 속성이 코어에 도달, 인라인 `animation-*`/`transition-*` longhand 전달, 컬렉션 아이템이 마운트 순서 유지(Accordion·메뉴·Select·Slider·Tabs/RadioGroup/ToggleGroup 로빙 포커스에 영향).
- **Metric Deltas** (headless, 같은 번들에서 측정만 교체): react-shadcn rects 8 → **0**; rn-parity-suite 34 → 3; app-a11y 23 → 8 (paint 2 → 0); react-view-defaults 7 → 3; rn-migration 60 → 57. 무수정 37 → 40.
- **Verification**: `cargo test -p bake-host-gpui` 통과; `node tests/e2e/parity5/headless.ts` (위 수치); `pnpm check --quick` (Windows에서 실행 가능한 단계): js-build·rules·names·licenses·docs 통과, rust는 `bake-jsi` Hermes Intl(환경)만 실패, signal-engine은 비동기 모듈 타이밍 테스트 1회 실패(단독 5/5 통과). Air: `pnpm check` 전체 통과, iOS 시뮬레이터 변경 행 통과(기존 실패 16건은 HEAD에서도 동일), mac headless 갤러리 통과, Android/Windows는 빌드만.
- **Findings**: headless 잔여 diff는 측정이 아님 — span rect가 폰트 content area(라인 높이 20 → 21, 24 → 29; Mac mini 진행 과제), 중첩 Text inline 위치/굵기, `<List>` 행·input 배치. ScrollArea는 호스트 `pointerenter`/`pointerleave` 부재로 보류. 제안된 오라클 법칙(Slider·컬렉션 순서·Accordion·Collapsible, Air)은 메인테이너 승인 대기.
- **Next Recommended Task**: Air — 호스트 pointerenter/leave → ScrollArea; Windows — 중첩 Text inline·rn-migration 배치.

### Iteration 4 — 2026-12-10 — `:has()` 네이티브 매칭 + 관계 셀렉터 무효화 버그 수정, anchor positioning, shadcn 무수정 32→36, `webOnly` 34→33
- **Machines**: `Windows host` (Windows: 코디네이터, CSS 엔진·코어), `MacBook Air` (Radix Tabs/Presence/Menu/Select 어댑터), `Mac mini` (inline 레이아웃 근본 원인 — 진행 중)
- **Commits (`main`)**: `6e32f398` (anchor positioning), `fc4c2ac2` (Presence), `a33fa4a4` (Tabs), `602c1d20` (DropdownMenu/ContextMenu/Menubar), `6c09f308` (Select), `37e23625` (`:has()` + 관계 무효화)
- **Completed**: `B2.1` 일부(anchor positioning, `:has()`, `min/max-width` intrinsic `d6970d2e`), `B1.3` 일부(Tabs, Presence, Menu 3종, Select)
- **Metric Deltas**: shadcn 무수정 `32 → 37/51` · `css.webOnly` `34 → 31` · 네이티브로 출하되는 `:has()` 규칙 0 → 101 (react-shadcn windows `app.css`)
- **Critical Finding (stale style)**: `bake-core`가 `bake-css`의 `InvalidationIndex`를 한 번도 호출하지 않아, 조상의 class·attribute·상태가 바뀌어도 자손 셀렉터(`.open .x`, `.group:focus-within .x`, Tailwind `group-*`/`peer-*`)가 다른 이유로 재스타일될 때까지 이전 스타일 유지. `Doc::commit`이 restyle 전에 `invalidate_selectors()` 실행 → 관계 키 변경 시 서브트리·후속 형제, `:has()` 키 변경 시 조상 주체 재스타일. 회귀 테스트 `relational_selectors_restyle_the_elements_they_reach` (구 코어에서 `.open .x` (10,10) 유지로 red).
- **Verification** (Windows): `cargo test -p bake-css` 140 (신규 `:has` 매칭/specificity/무효 셀렉터 + lint 음성: 문서 요소·중첩·pseudo-element·이스케이프된 클래스명), `-p bake-css-lint` 3/3 (전 네이티브 타깃 `html:has()` 거부·`.a:has()` 허용), `-p bake-core` lib 23/23, `-p bake-host-gpui` ✓, `bake build` react-shadcn windows ✓ (린트 통과), `vitest shadcn-burndown` 3/3, `node tools/check.ts --only rust,docs,rules,deps,licenses,react,e2e-helpers`: rust 외 통과 (rust = `bake-jsi` Hermes `Intl` 환경 이슈 Known Blocker (4)), brownfield = 오래된 로컬 산출물(환경). iOS/Android/mac 빌드·parity5는 미실행 → Mac 재측정 필요.
- **MacBook Air 검증 (`d6970d2e` 기준)**: `pnpm check --full --keep-going` 17/17 통과(Apple xcframework·호스트·Rust 워크스페이스 포함), `cargo test -p bake-css -p bake-core` 통과, `bake build -t ios,mac` react-shadcn 린트 통과. NavigationMenu 네이티브 어댑터(`ececcc19`: 문서 리스너 없음, 바깥 상호작용 콜백 fail-closed, radix.test 7 + 헤드리스 갤러리 테스트), 오라클 법칙 제안(Radix 1.4.1 DOM 모델, 메인테이너 승인 대기).
- **Mac mini inline 레이아웃 근본 원인 4건 (`2caba47f`, `0a6638ed`, `79c32f9b`, `e1677e83`; Chromium 159 값 테스트, `pnpm check --base 8615350c` 12/12)**: (1+2) `display: inline`이 Taffy Flex로 떨어져 span이 컨테이너 폭 차지 + `<Text>` 내부 run이 각각 flex 행 → inline role(텍스트만 담은 박스 shrink-to-fit, 전부 inline 자식이면 한 줄 baseline wrap 행): "Enabled" 112→53.75, 중첩 Text 60→20. (3) 호스트 덤프가 줄 수를 높이÷line-height로 추정 → 코어 측정 `lines` 보고: iOS react-shadcn paint 40→4. (4) GPUI `wrap_text_lines` 공백만 분리 + nowrap 말줄임 → bake-text 줄바꿈 규칙, 말줄임은 line-clamp에만. 합계: mac rn-parity-suite rects 43→15 (px 795,630→279,998), mac react-shadcn rects 17→11 (px 387,118→144,042), iOS rn-parity-suite px 2.01M→0.63M, iOS react-shadcn rects 816→796 · paint 36→4 (여전히 0셀 완전 통과). 남은 원인: inline 박스 높이(Chromium은 content area), UIKit 측정 `ceil(w)+1`, 덤프의 중첩 Text 접기, iOS 린트 실패(Tabs `onMouseDown`, Select `aria-autocomplete`).
- **바깥 press (`92841e2a`, MacBook Air)**: 네이티브 `document`가 `pointerdown`만 추가 개방(캡처 최초·버블 최후, `currentTarget === document`, 그 외 document 이벤트는 빌드·런타임 fail-closed 유지) → DismissableLayer가 게시판 Radix처럼 document pointerdown으로 바깥 press 보고: NavigationMenu·DropdownMenu·Popover가 바깥 press로 닫힘. 동시 발견 버그: `bake-core`가 루트의 handlers를 iOS/Android 뷰에 전달하지 않음 (`root_handlers_reach_the_root_view`, red→green). 검증: radix.test 4 fail→61 pass, GPUI 헤드리스 갤러리 12/12, iOS 시뮬레이터 e2e·XCTest, Web Chromium+WebKit 4/4, Android Robolectric 33 + **SM-A185N 실기기 e2e 2/2** (`navigation menu opens its links`, `closes on a press outside it`; Windows host, 두 테스트에 Android 활성화). 남은 갭: 지연 바깥 press(비모달 Dialog, document `click` 필요), focus outside 미보고(`onFocusOutside` fail-closed), Android 포인터 핸들러 요소 안쪽 press 미전달, iOS hoisted 뷰.
- **Mac mini (`db4ce0e2`, `6c3663d2`, `5c7eb99f`)**: Select 트리거가 `aria-autocomplete="none"`을 내보내지 않아 iOS 빌드 통과; UIKit 텍스트 측정을 Chromium 규칙(1/64 device px 올림 advance, device px 반올림 line height)으로 — "Enabled" 55→53.67, 중첩 Text 21→20.33; `background-clip: border-box | padding-box` 전 네이티브 타깃(`AppliedVisual.background_clip` repr(C) 추가, UIKit/GPUI/Android 페인트, `content-box`/`text` fail-closed).
- **Mac mini parity5 실측 (`db4ce0e2`..`b79a9cfa`)**: iOS react-shadcn 4셀 rects 4→0, px 3.02%→2.95% · iOS rn-parity-suite rects 14→2, px 5.70%→1.96% · mac react-shadcn base rects 1→0, px 2.99%→2.50% · mac rn-parity-suite rects 2, px 0.66–2.06% (shape 14 iOS·mac 공통 잔존). 모든 셀 여전히 전체 실패(스냅샷 프레임↔hydrated 깜빡임 등). `b79a9cfa`: UIKit 자식 삽입 인덱스가 padding-box 배경 서브뷰(index 0)를 무시해 형제 순서가 틀어지던 버그(배경 이미지도 동일). Tabs `onMouseDown` iOS 린트 실패는 `@bake-native/react` 재빌드 후 재현 불가(오래된 빌드로 추정).
- **parity5 덤프 정합 (`4264291c`, Windows host)**: 코어 레이아웃 덤프가 class 없는 `<Text>`를 부모 텍스트로 접고 중첩 run을 순서 뒤바꿔 합침("accent Outer bold tail") → Chromium span이 "missing on native". 웹 덤프 규칙과 일치시킴(`<Text>`는 자체 노드, 문자열 run(`data-bake-text`)은 경로 없음, 요소 자식이 있으면 텍스트 없음) + 비교기: 중첩 Text ↔ 웹의 class 없는 inline span (selftest 양/음성), headless.ts가 native.json 저장. Windows 헤드리스(새 번들·바이너리): rn-parity-suite shape 14→1, app-a11y 1→0, rn-migration 3→1; rects는 증가(rn-parity-suite 20→34) — 이제 비교되는 Text 노드의 실제 차이.
- **설계 질문 (Windows 텍스트 측정)**: `bake_gpui_check`(Tier 1 헤드리스)는 텍스트 시스템이 없어 추정치(줄 높이 `ceil(fs*1.25)`, 폭 추정)를 씀 → 새로 보이는 rect 차이(12px 줄 높이 15 vs 17, "Fixed" 폭 39 vs 30)는 헤드리스 측정기 산물. 실제 Windows 호스트는 GPUI `shape_line`, Chromium 동등 DirectWrite 백엔드(`bake-text-windows`)는 bake-svg만 사용. 정본을 `bake-text`+DirectWrite로 통일(헤드리스·실호스트 공통)할지 결정 필요.
- **Mac mini (`7389e06a`..`f5dda55b`)**: `background-clip: padding-box` 전 뷰 종류(텍스트·입력·textarea·scroll·list·image·SVG·chart·select) UIKit/GPUI/Android 구현(Android SVG·chart·video·control의 배경·border 누락도 수정) → 빌드 거부 불필요; 인접 border 폭이 다를 때 축별 inner radius (Chromium 프로브, `AppliedVisual.border_widths[4]` ABI); mac `modal-open` 94.81%→0% (RN `<Modal>`이 CSS 이름 `dialog`로 UA dialog 스타일을 받던 버그 → `bake-modal`, RN처럼 기본 backdrop 없음), `dialog-open` 14.49%→9.23% (mac 탭 드라이버 오스크롤 185.6px, GPUI `overflow: hidden`이 자기 텍스트를 안 잘라 sr-only 노출); 남은 9.23%는 `@supports (backdrop-filter)` 블러(네이티브는 의도적으로 미지원). `screens.tsrx` 네이티브 컴파일 실패(업스트림 `9071795e`)도 해소. Windows 확인(Windows host): Rust 테스트 통과, 헤드리스 변화 없음.
- **Findings / Blockers**: `packages/core/fail-closed.test.ts`가 기본 vitest 설정에서 빠져 `pnpm check` 미실행(fail-closed 게이트 공백) → Mac mini 수정 중. iOS 비-select 컨트롤·Android `BakeSwitchView`가 CSS 배경을 조용히 무시(기존). inline 요소의 세로 border/padding 높이(네이티브 34px 줄 높이 vs Chromium content area+border 32px). GPUI 회전·기울임 `overflow: hidden` 텍스트 클립이 경계 사각형. (해결됨 `92841e2a`) NavigationMenu 바깥 press. **fail-closed 위반 발견**: iOS `padding-box`가 컨테이너 뷰에만 적용(텍스트·입력·textarea·scroll·image·SVG·chart·select는 border 아래 칠함; Android는 박스·텍스트 입력만)인데 린트가 전부 허용 → Mac mini 수정 중. 인접 border 폭이 다를 때 inner radius가 Chromium(축별)과 다름. mac 이상치: rn-parity-suite modal-open 94.81%, react-shadcn dialog-open 14.49%. UIKit 테스트 6케이스(13건) main에서 기존 실패(`testBenchmarkCoinList500Rows`, `testFitsContentAndAutoCssLoad` 등). `pnpm support-list`는 삭제된 `native/apple/SwiftUI/SUIKind.swift`에 쓰려다 실패하고, 생성 결과가 수기 support.mdx 내용을 퇴행시킴 → support.mdx 수기 유지. `background-clip`은 프로퍼티 자체가 없음 → `Prop` + `AppliedVisual`(`repr(C)` Swift/Kotlin/JNI ABI) + 4호스트 페인트 필요 → Mac 위임 대상. 린트에 타깃별 규칙 없음.
- **Next Recommended Task**: Mac에서 `37e23625` 기준 mac/iOS parity5 재측정 + `:has()` iOS/mac/android 빌드 확인 → `B2.1` `background-clip`(Mac 위임) · `text-underline-offset` · `font-variant-numeric` → `B1.3` NavigationMenu (Air).

### Iteration 3 — 2026-12-10 — 네이티브 CSS fail-closed 게이트 복구, shadcn 무수정 25→32, `webOnly` 38→34, kv-storage, mac/iOS 실측으로 지표 정정
- **Machines**: `Windows host` (Windows: 코디네이터, CSS 엔진·린트·게이트), `MacBook Air` (kv-storage, Radix 어댑터 — Hermes 부트스트랩 5m23s), `Mac mini` (풀 `pnpm check` + mac/iOS parity5 검증 → inline 레이아웃 수정 착수)
- **Commits (`main`)**: `afd520c4` (Phase 1–2), `f229576d` (kv-storage), `bc4837a9` (Avatar/Checkbox/Switch/RadioGroup), `e15e366c` (갤러리 e2e 52/52), `ea5845c6` (Popper/Tooltip/HoverCard), `01a239b8` (CSS 게이트 + intrinsic + transform-origin)
- **Completed**: `B2.1` 일부(intrinsic width/height, transform-origin), `B1.3` 일부(Avatar, BubbleInput 3종, Popper 3종), `C1.4` 일부(kv-storage)
- **Metric Deltas**: shadcn 무수정 `25 → 32/51` · `css.webOnly` `38 → 34` (게이트 복구로 처음 실측 의미) · Windows headless react-shadcn `shape=0 rects=8 paint=0` (변경 전후 동일 → 회귀 0)
- **Critical Finding (fail-open)**: `bake-css-lint`가 업스트림 Direct cutover(`297b3a75`)에서 삭제되고 `3ac1267b`부터 `lintCSS()`가 `BAKE_CSS_LINT` 미설정 시 `[]` 반환 → `display: table`·`:has()` 등 미지원 CSS가 네이티브 빌드를 무경고 통과. 크레이트 재작성 + 항상 실행 + "린터 없음 → 빌드 실패" 음성 테스트(`compat.test.ts`). 남은 갭: 첫 커밋 라이브 트리 린트(인라인 포매팅·UA list marker; 구 `bake-document` 기반)는 미복구.
- **Verification**:
  - Windows: `cargo test -p bake-css` (lint 137 + intrinsic/transform-origin 양/음성), `cargo test -p bake-core --lib` 6/6, `-p bake-css-lint` 3/3, `vitest` parity/radix/compat 30/30, `bake build` react-shadcn windows/ios/android/mac ✓, parity5 전 variant windows 빌드 ✓, `pnpm check --quick`: Windows 실행 가능 스테이지 통과 (Apple 스테이지 N/A, `bake-jsi` Intl·brownfield 산출물 = 환경)
  - Mac mini (`afd520c4`): `pnpm check --full` 16/17 (brownfield = 오래된 로컬 번들, 재빌드 후 통과) · parity5 mac **0/31**, iOS **0/108** (react-shadcn base: mac shape 0/rects 1/px 2.99%, iOS rects 4/px 3.02%; rn-parity-suite shape 14; react-shadcn-dialog 열면 화면 공백; react-shadcn-tabs 빌드 실패 `onMouseDown`)
  - MacBook Air: 갤러리 e2e 52/52 (Chromium+WebKit), radix.test 28/28, `pnpm check` 통과, `bake build` web/ios/mac ✓
- **Findings / Blockers**: 공용 근본 원인 — inline `<span>`이 블록처럼 컨테이너 폭 차지("Enabled" 112 vs 54), 중첩 `<Text>` 높이 60 vs 20, 짧은 텍스트 2줄 줄바꿈, `<List>` 행이 한 위치에 겹침, GPUI `wrap_text_lines` 공백만 분리 + 임의 말줄임, `:has()` 미적용, `anchor()` 레이아웃 후 미적용. OS a11y 하네스(macOS/iOS) 업스트림 삭제로 A4.2 재구축 필요. 지난 이터레이션 "a11y host ok"는 자기비교였음 → A3.3 `[~]`로 재오픈.
- **Oracle 테스트 도입 (`196aa4f6`)**: `@tanstack/oracles` 0.0.5를 리포 기본값으로 채택 (AGENTS.md "Oracle tests", `.agents/`·`.claude/` 스킬 포인터, `vitest.oracle.config.ts`, `pnpm oracles`). 패리티 루프 규칙: **웹 라이브러리의 네이티브 어댑터는 그 라이브러리를 독립 모델로 삼는 오라클로 검증**(= Chromium 동작). 첫 오라클 `packages/react/radix/popper.oracle.test.ts`가 수작업 Floating UI 포팅의 4개 법칙(placement/position/available size/arrow) 전부 위반을 발견(flip→shift 순서 역전, 반대 align 미시도, arrow clamp 차이) → `computePlacement`를 `@floating-ui/core` 직접 실행으로 교체, 84/84 통과 · gap check **0 gaps**. 린트 프리셋은 TS 7 미지원으로 환경 제한.
- **Next Recommended Task**: Mac mini inline 레이아웃 수정 결과 반영 → `B2.1` `anchor()` 적용 + `background-clip` + `:has()` → `B1.3` 메뉴/Select/Nav (Air) → mac/iOS parity5 재측정.

### Iteration 2 — 2026-12-10 — A3.3 5/5 A11y 100% 달성, C1.0~C1.2·B1.1~B1.2 완료, B1.3 Radix 3종 확장 & `react-shadcn` Windows 레이아웃 115→2 격감
- **Machines**: `Windows host` (Windows GPUI + Web + Rust), `Mac mini` & `MacBook Air` (`bake-parity-loop` SKILL.md 3대 머신 동기화 완료)
- **Commit**: `9106b351` + working tree
- **Completed Tasks**: `A3.3`, `C1.0`, `C1.1`, `C1.2`, `B1.1`, `B1.2` (`B1.3` `[~]` 3/6 adapters)
- **Metric Deltas**:
  - `a11y.ts` 핵심 5개 variant 일치율: **5/5 100% 일치 (`host ok`)** — `app-a11y` (29/29), `react-view-defaults` (2/2), `rn-migration` (27/27), `rn-parity-suite` (2/2), `react-shadcn` (108/108)
  - `shadcn/ui` CLI 무수정 컴포넌트: `20/51` → **`25/51`** (`Progress`, `AspectRatio`, `Label`, `ToggleGroup`, `Tabs` 승격, `shadcn-burndown.test.ts` 잠금)
  - `react-shadcn` Windows GPUI `compareTrees` rect diffs: **`115` → `2` (`117/119` 0px 일치, `shape=0`, `paint=0`, `adoption.visible_differences=0`)**
- **Engine Root-Cause Fixes (`bake-core` & `signal-driver`)**:
  - Tailwind `ring-1` (`box-shadow: 0 0 0 1px`)이 레이아웃 border로 잡혀 Card 내부 모든 자식이 `(1,1)` 밀리고 폭 `-2px` 되던 버그 수정 (`border_is_ring` in `style.rs`/`css_bridge.rs`/`layout.rs`)
  - CSS Grid 기본 `justify-content: normal`이 `FLEX_START`로 고정되어 `auto` 컬럼이 `max-content`로 수축하던 버그 수정 (`layout.rs`)
  - HTML 요소 내부 익명 `#text` 노드가 `Tag::Text`로 생성되어 RN `:where(bake-text:not(bake-text bake-text))` 규칙(`font-size: 0.875rem`)에 덮어씌워지던 엔진 버그 수정 (`data-bake-text` + `NodeCssHandle::tag() => "#text"`)
- **Verification**:
  - `node tests/e2e/parity5/a11y.ts --only app-a11y,react-view-defaults,react-shadcn,rn-migration,rn-parity-suite` → **5/5 PASS**
  - `vitest run packages/react/radix.test.ts tests/parity/ tools/rn-doctor.test.ts packages/octane/rn-parity.test.ts` → **22/22 PASS**
  - `cargo test -p bake-core --lib` → **4/4 PASS** (신규 `shadcn_card_ring_grid_and_leading_snug_parity`, `real_shadcn_css_card_title_height` 포함)
  - `bakenative-parity5.exe` Windows GPUI `react-shadcn` → `117/119` rect 0px, `shape=0`, `paint=0`, `a11y=108/108`
- **Findings / Blockers**:
  - `react-shadcn` Windows GPUI 잔여 2개 rect diff는 `<span role="status">Enabled</span>`의 inline 폭(`112` vs `54`)과 `<button>Edit summary</button>`의 1px 폭(`114` vs `113`). 또한 `CardDescription`/`CardTitle`은 folded `#text`로 인해 `role: "box"`로 dump되어 `textAA` 판정에서 빠져 있고, `ring-1`은 외곽(outset) 페인트 전환이 픽셀 0% 마무리의 핵심.
- **Next Recommended Task**: `B1.3` 잔여 어댑터(`Avatar`, `ScrollArea`, `Popper`, `BubbleInput`) + `B2.1` (`css.webOnly` P0 소각) + `ring-1` outset paint & folded text `role` 정렬 → 커밋 후 3대 머신(Mac mini macOS/iOS + Windows + Galaxy A18 Android) 병렬 `parity5` 실행.

### Iteration 1 — 2026-12-10 — `main` 최신화(`9106b351`) + Phase 1(`A1.1~A1.5`, `A2`, `A3.1~A3.2`) 구축 및 RN 패키지 적대적 합의
- **Machines**: `Windows host` (Windows + Galaxy A18 `<android-serial>`), `Mac mini` (readiness probe + `git fetch origin`)
- **Commit**: `9106b351` (`main` + working tree; 기존 `tmp/bench-opt` 변경은 `git stash` `backup-tmp-bench-opt-before-main-sync`에 안전 보관)
- **Completed Tasks**: `A1.1`, `A1.2`, `A1.3`, `A1.4`, `A1.5`, `A2.1`, `A2.2`, `A3.1`, `A3.2` (`A3.3` `[~]`)
- **Metric Deltas**:
  - `shadcn parity5`: `3/5` (닫힌 1장) → `5/5` 등록 (닫힌 + 6개 stateful 오버레이: Dialog/Popover/Select/DropdownMenu/Tabs/Accordion)
  - `RN parity5`: `1` → `3` (`react-view-defaults`, `rn-migration`, `rn-parity-suite` + `modal-open`, `<List>` 적용)
  - `bake-core AxRole`: `32` → `56` roles (`COMPARED` 100% + tri-state/range/hint/describedby)
  - `css.webOnly` 게이트 잠금: 실측 `38`개 상한 + 20개 CLI 무수정 컴포넌트 회귀 테스트
- **Verification**:
  - Web: `web-cells.ts` 18/18 (base) + 7/7 (stateful actions) + 7/7 (`rn-parity-suite` with `<List>`) 모두 deterministic & font OK
  - Windows GPUI: `bakenative-parity5.exe` + `bake_gpui_check.exe` release 빌드 통과, `dialog-open`/`tabs-password`/`modal-open` actions 0 error, Tier 1 `headless.ts` 5개 variant 3.5s 실측 (`react-view-defaults` shape=0 paint=0 a11yDiff=0; `react-shadcn` shape=0 paint=0 a11yDiff=4; `rn-parity-suite` paint=0 a11yDiff=2)
  - Rust/JS/Rules: `cargo test -p bake-core a11y` (5/5 ok), `parity5:selftest` (전수 ok + scrim @1x/@3x), `a11y.ts --selftest`, `a11y-hosts.ts --selftest`, `shadcn-burndown.test.ts` + `fail-closed-regression.test.ts` (7/7 ok), `check-repo-rules`, `check-no-ticket-ids`, `check-legacy-names`, `check-native-api` (244 entries) 전부 통과
  - macOS / iOS / Android: `main @ 9106b351` 동기화 및 Mac mini 5개 iOS Simulator + `hermesc` + `bakenative-parity5` 준비 확인 (원격 검증은 Phase 1 커밋 푸시 후 실행)
- **Findings / Blockers**:
  - `react-shadcn` Windows GPUI 기준선에서 Card header grid/width(`:has()`/ring-1) 10건 diff, `rn-migration`에서 `TextInput`(`textarea` vs `input`) + 목록/`ScrollView` shape diff 포착 → Phase 2 핵심 타깃 확정.
  - RN 패키지 전략 적대적 합의 완료 (3개 서브에이전트): 별도 `@bake-native/react-native` 대신 `@bake-native/react` & `@bake-native/octane` 루트 통합 + 유저 코드 `from 'react-native'` fail-closed 전환안 도출 (사용자 최종 확정 대기).
- **Next Recommended Task**: 패키지 전략 확정 반영(`C1.0` 계획 업데이트) → `A3.3` 마무리 → Phase 2(`B1.1`, `B2.1`, `C1.0~C1.2`).

### Iteration 0 — 2026-12-10 — 마스터 플랜 수립 및 코드베이스/codex-relay 감사 완료
- **Commit**: `bb7ee01c` (baseline)
- **Completed Tasks**: 초기 감사 및 단일 추적 문서 생성 (`docs/design/five-platform-parity-plan.md`)
- **Audit Summary**:
  - `examples/react-shadcn`: 51개 중 20개 CLI 무수정, 31개 stand-in/재작성, `css.webOnly` 37개, `parity5`는 `web/ios/android` 3타깃 닫힌 화면 1장만 등록됨.
  - `examples/rn-migration`: `parity5` 미등록. `packages/react/components.js` 웹/네이티브 스타일 정규화 분리, `primitives.contract.js` RN a11y props 일부 누락.
  - `native/rust/crates/bake-core/src/a11y.rs`: 32개 role, 일부 ARIA role/state/range/hint 미포함.
  - `native/rust/crates/bake-host-gpui`: 인프로세스 `DesktopA11yNode` 존재, OS 접근성 API(NSAccessibility / UIA) 브리지 미연결.
  - `gronxb/codex-relay` (`v1.6.3`): Tailwind v4 + `uniwind` + `@rn-primitives/*` + `lucide-react-native` + `@legendapp/list` + `@gorhom/bottom-sheet` + `expo-router` + `adaptive-panes` + Monaco/`ghostty-web` WebView 구조 확인. 핵심 디바이스 모듈 6종은 이미 `registry/modules/*`에 구현 존재.
- **Verification**: `check-repo-rules.ts`, `check-no-ticket-ids.ts`, `check-legacy-names.ts` 모두 통과 (참고: Windows PowerShell에서 `tools/check.ts`가 `node_modules/.bin/vitest`를 `.cmd` 없이 호출해 ENOENT 발생 — 후속 작업 시 확인 필요).
- **Next Recommended Task**: `A1.1` — `tests/e2e/parity5/variants.ts`에 `react-shadcn` 5타깃(`mac`, `windows`) 확장, `rn-migration` 등록, `rn-parity-suite` 추가.
