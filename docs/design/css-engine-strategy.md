# CSS 엔진 장기 전략: `bake-css` 기본 유지 + 표준 크레이트 모듈화

> **TL;DR** BakeNative 기본 CSS 엔진은 `bake-css`로 유지하고 `CssBackend` 경계만 남긴다. opt-in `css-stylo`는 제거하고 `cssparser`·`cssparser-color`·`selectors` 모듈 교체와 WPT·Chromium 오라클로 스펙 정합성을 확보한다.

Status: Accepted · Owner: gronxb · Date: 2026-12-19 · Type: decision

## Problem

`bake-css`는 파서·선택자·캐스케이드를 직접 유지해 스펙 드리프트 위험이 있다.
실제로 속성 선택자 3건(`[data-tags~=b]`의 `\r`/`\f`, `[data-tags=ä i]`)과 `@property` 런타임 타입 검증 폴백 1건에서 스펙 불일치가 확인됐다.
반면 `stylo 0.26.0` Servo 모드는 `@container`·`:dir()`·`scroll-padding`·safe-area를 지원하지 않고, `gpui 0.2.2`와 충돌하며 `-O3`에서 +2.77 MiB(+37.6%)가 늘어난다.

## Decision

우리는 **Option C(`bake-css` 기본 유지 + W3C 표준 크레이트 단계 교체)**를 채택한다.

1. `CssBackend` trait([backend.rs](../../native/rust/crates/bake-core/src/css_bridge/backend.rs))는 정적 디스패치 경계로 유지하고, 미완성 `css-stylo` 백엔드는 `main`에서 제거한다(PR #228 완료).
2. 표준 서브모듈을 `bake-css` 경계 안으로 단계 도입한다. `cssparser 0.38`, `cssparser-color 0.6`, `selectors 0.44.0`을 적용하고 위 스펙 버그 4건을 수정했다.
3. WPT CSS 정합성 스위트(`tests/conformance/wpt/css/`)와 Playwright Chromium 차분 오라클(`tools/conformance/css-diff/`)을 확장해 스펙 검증을 자동화한다.
4. `lightningcss`는 런타임 엔진이 아닌 컴파일러 전처리(축소·구문 검증) 후보로만 제한한다.

| 표준 크레이트 | 대체 범위 | 라이선스 | 효과 |
|---|---|---|---|
| `cssparser 0.38` | CSS Syntax 3 토큰화, 블록 매칭, 중첩·린트 선언 분리 | MPL-2.0 | 수동 바이트 스캐너 제거, `lint_vars.rs` 분리와 함께 `lint.rs` ratchet 제거(1020→733줄) |
| `cssparser-color 0.6` | CSS Color 4 함수 파싱 (`oklch`, `oklab`, `lab`, `lch`) | MPL-2.0 | 색 공간 파싱 드리프트 차단 (`hwb`·Color 5는 자체 유지) |
| `selectors 0.44.0` | Selectors 4 파싱, 명시도, 속성 매칭, AST 기반 린트 | MPL-2.0 | `selectors_parse.rs`·`selectors_lint.rs` 분리로 `selectors.rs` ratchet 제거(860→386줄), 속성 버그 3건 수정 |

`stylo`는 아래 다섯 조건을 모두 충족할 때만 기본 엔진 후보로 재평가한다.

| # | `stylo` 재평가 선행 조건 |
|---|---|
| 1 | 업스트림 Servo 모드가 `@container`, `:dir()`, `scroll-padding/margin`, `-webkit-line-clamp`, non-zero safe-area를 포크·문자열 핵 없이 지원 |
| 2 | `bake-host-gpui`(macOS/Windows)와 `bake-wasm`(wasm32)을 포함한 5개 타깃에서 충돌 없이 컴파일 |
| 3 | `CssBackend` 경유로 WPT CSS와 Playwright Chromium 차분 오라클을 회귀 없이 통과 |
| 4 | `collect_declared` 문자열 직렬화 없이 타입 기반 프로젝션(transition/`@keyframes`, gradient/`mask-image`, grid areas)과 정밀 무효화 완성 |
| 5 | `bake-css-lint` Fail-Closed 규칙과 단일 진실성을 통합하고 Android `-O3` 바이너리 증가폭을 수용 범위 내로 유지 |

## Alternatives

| Option | Why not |
|---|---|
| A. crates.io `stylo` Servo 모드 기본화 | Gecko 게이트(92/437 longhand, `@container`, `:dir()`, safe-area 0 고정)로 문자열 핵이 필요해 AGENTS 원칙에 위배 |
| B. `stylo` 자체 MPL-2.0 포크 | 142k LOC·월간 0.x breaking 릴리스 추적과 파일 단위 copyleft 유지 비용이 자체 구현 부담을 초과 |
| D. `css-stylo` opt-in 상시 유지 | 5플랫폼 CI·WPT·Chromium 오라클 밖에 방치된 3,792줄·50개 `unsafe` 코드가 빠르게 부패 |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | `bake-css`에서 `selectors 0.44`·`cssparser` 통합 및 스펙 버그 4건 수정 통과 | `cargo test --manifest-path native/rust/Cargo.toml -p bake-css -q` | exit 0 (단위 97, Swift 148, Golden 7, WPT 3 모두 통과) | ✅ 2026-12-19 |
| E2 | WPT CSS 정합성 스위트 93건 무결성 통과 | `cargo test --manifest-path native/rust/Cargo.toml -p bake-css --test wpt_css` | `3 passed; 0 failed` (93/93, xfail 0) | ✅ 2026-12-19 |
| E3 | Playwright Chromium 차분 오라클 일치 | `pnpm conformance:css-diff` | CSS 60건(59 pass, 1 tracked xfail, 0 unexpected), Layout 24/24 | ✅ 2026-12-19 |
| E4 | `bake-css` 파일 크기 ratchet 항목 완전 제거 | `node tools/check-repo-rules.ts && ! grep -q bake-css tools/file-size-ratchet.json` | exit 0 (`bake-css` ratchet 항목 0건) | ✅ 2026-12-19 |
| E5 | `selectors 0.44.0` MPL-2.0 라이선스 검증 통과 | `node tools/release/third-party.ts --check` | exit 0 (`tools/release/licenses/MPL-2.0.txt` 포함 전 패키지 통과) | ✅ 2026-12-19 |
| E6 | `bake-wasm`(wasm32) 및 `bake-host-gpui` 크로스 컴파일 | `cargo check --manifest-path native/rust/Cargo.toml -p bake-wasm --target wasm32-unknown-unknown && cargo check --manifest-path native/rust/Cargo.toml -p bake-host-gpui` | exit 0 (`serde_fmt` 충돌 없음) | ✅ 2026-12-19 |
| E7 | `CssBackend` 유지 및 `css-stylo` 제거 검증 | `cargo test --manifest-path native/rust/Cargo.toml -p bake-core --lib css_bridge::backend && ! grep -q css-stylo native/rust/crates/bake-core/Cargo.toml` | `2 passed; 0 failed`, `css-stylo` 0건 | ✅ 2026-12-19 |

## Not doing

- `bake-css`의 캐스케이드·무효화·바이너리 `.baked` 코덱을 외부 엔진으로 일괄 교체하지 않는다.
- `lightningcss`를 런타임 CSS 계산이나 빌드타임 캐스케이드 근사 도구로 사용하지 않는다.

## Risks

| Risk | Signal | Response |
|---|---|---|
| `selectors` 0.x breaking 릴리스 | 업그레이드 시 `SelectorImpl`/`Parser` 컴파일 오류 | 버전을 고정하고 분기 단위로 WPT·Chromium 오라클과 함께 갱신 |
| WPT·Chromium 오라클 커버리지 부족 | 실제 앱에서 오라클에 없는 스펙 버그 발견 | 버그마다 red-first WPT·Chromium 케이스를 먼저 추가한 뒤 수정 |
| `CssBackend`가 `bake-css` 타입에 과결합 | 향후 새 백엔드 실험 시 trait 시그니처 변경 필요 | 재평가 조건 충족 시점에 `CssBackend` 경계를 별도 설계로 재정비 |
