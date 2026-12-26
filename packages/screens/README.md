# @bake-native/screens

> **TL;DR** 앱이나 라우터가 방문 기록을 관리하고, Screens는 그 순서대로 네이티브 화면을 표시합니다. React와 Octane에서 같은 규칙을 쓰며, 라우터 작성자는 독립 배포되는 Screens를 peer로 선언합니다.

## Problem

같은 URL을 두 번 방문해도 각 화면의 입력값과 스크롤 위치는 다를 수 있습니다.
라우터와 네이티브 스택이 각각 기록을 수정하면 뒤로 가기 한 번에 두 화면이 사라질 수 있습니다.

## Decision

### 누가 무엇을 결정하나요?

| 담당 | 책임 |
|---|---|
| 앱 또는 메모리 라우터 | URL 매칭, 파라미터, 방문 기록과 각 방문의 고유한 `key` |
| 라우터 어댑터 | 기록을 화면 배열로 변환하고 네이티브에서 닫힌 방문을 기록에서 한 번만 제거 |
| `ScreenStack` | 배열과 네이티브 화면의 순서를 맞추고 제거 전환이 끝날 때까지 기존 화면을 유지 |
| 네이티브 호스트 | 화면의 수명주기, 뒤로 가기, 레이아웃 대기, 전환 애니메이션 실행 |
| `@bake-native/react/ui` 또는 `@bake-native/octane/ui` | 각 화면에서 `Header`로 제목과 버튼 선언. iOS는 화면별 `UINavigationItem`에, Android는 활성 화면의 툴바에 연결 |

### 앱과 라우터 연결

`pnpm create bake-app`에서 iOS나 Android를 선택하면 앱에 Screens 의존성과 네이티브 스펙이 포함됩니다.
기존 앱은 `pnpm add @bake-native/screens` 후 패키지의 `BakeNativeScreen.native.ts`를 앱의 `native/bake-native-screen/`에 복사합니다.

```tsx
import { ScreenStack } from '@bake-native/react/screens';
// Octane에서는 '@bake-native/octane/screens'에서 가져옵니다.

<ScreenStack
  screens={entries} renderScreen={(entry) => entry.content}
  onDismiss={(key) => removeVisit(key)}
/>
```

`entries`와 `removeVisit`은 앱에서 제공합니다. 화면을 아래부터 위 순서로 전달하고, 추가하거나 줄일 때 새 배열을 넘깁니다.

같은 방문은 렌더 사이에 `key`를 유지합니다. `content`는 이 예제에서 정한 필드입니다. [사진 예제](https://github.com/gronxb/bake-native/blob/main/examples/brownfield-embed/stack/src/App.tsx)는 선택 패키지인 `@bake-native/react-router`로 이 배열을 관리합니다.

시스템 뒤로 가기가 완료되면 `onDismiss(key)`에서 해당 방문을 제거합니다.
제스처를 취소했거나 앱이 먼저 배열을 줄였을 때는 기록을 다시 수정하지 않습니다.

저장하지 않은 입력이 있는 화면은 항목에 `preventDismiss: true`를 넣습니다. 네이티브 뒤로 가기는 그 화면을 제거하지 않고, 시도할 때마다 `onDismissPrevented(key)`를 한 번 호출합니다. 앱이 배열에서 항목을 빼면 바로 닫힙니다. 첫 화면과 웹, 데스크톱에는 적용되지 않습니다.

서드파티 라우터는 기본 라우터를 설치할 필요가 없습니다. 예를 들어 React 어댑터는 `@bake-native/screens`, `@bake-native/react`, `react`를 peer로 선언하고 `@bake-native/react/screens`의 `ScreenStack`에 방문 배열을 전달합니다.

Screens의 유일한 peer는 `@bake-native/core`입니다. 각 렌더러가 훅과 화면 뷰를 담당합니다. 새 렌더러도 `createScreenHost`를 사용하면 네이티브 전환과 뒤로 가기 동기화를 그대로 쓸 수 있습니다.

### 단일 런타임과 전환

모바일 루트 하나에 스택 하나를 설치합니다. 모든 화면이 Hermes 런타임과 앱 상태를 공유합니다.

새 모바일 템플릿은 호스트를 설치합니다. 직접 구성할 때는 번들 로드 전에 아래 메서드를 호출합니다.

| 호스트 | 설치 | 기본 전환 | `zoom` |
|---|---|---|---|
| Android | 단일 `FragmentActivity`에서 `BakeNativeScreen.installStack(this, rootView)` | Fragment 간 AndroidX Fade | 공유 요소 전환 |
| iOS | `UINavigationController` 안의 VC에서 `rootView.installScreenStack(in: self)` | UIKit push/pop | iOS 18부터 네이티브 줌 |
| 웹 | 네이티브 설치 불필요 | 맨 위 화면만 표시하고 아래 화면은 마운트 유지 | 네이티브 줌 없음 |

```ts
const photo = {
  key: 'photo-12-visit-1', template: 'zoom',
  context: { sourceId: 'thumb-12', destinationId: 'full-12', postpone: true },
};
```

각 이미지의 `id`를 위 값과 맞추고 마운트된 화면 사이에서 중복을 피합니다.
`postpone: true`이면 로드 성공과 실패 양쪽에서 `@bake-native/screens`의 `startPostponedEnterTransition()`을 호출합니다.

목적지의 레이아웃 효과에서 `postponeEnterTransition()`을 호출하고 반환된 해제 함수를 해당 방문에 사용할 수도 있습니다.
호스트는 레이아웃을 확인하고 대기를 3초로 제한합니다. 애니메이션 프레임은 네이티브에서 처리합니다.

설치 시 루트별 `templates`에 이름과 구현을 등록합니다. 이름이 없거나 미등록이면 해당 루트의 `default`를 사용하며, 기본 구현도 교체할 수 있습니다.

| 플랫폼 | `template: 'sheet'` 등록 예시 |
|---|---|
| Android | `templates = mapOf("sheet" to { BakeScreenTransition(enter = Slide(Gravity.BOTTOM)) })`. AndroidX 전환을 방문마다 생성하고 `exit`, `popEnter`, `popExit`, `sharedElement`, `sharedElementReturn`을 지정할 수 있습니다. |
| iOS | `templates: ["sheet": .animator { operation, _, _, _ in SheetAnimator(operation: operation) }]`. 앱이 `UIViewControllerAnimatedTransitioning`을 구현합니다. `.configure`로 UIKit 전환을 설정할 수도 있습니다. |

기존 iOS 내비게이션 델리게이트가 있다면 애니메이터 요청을 `rootView.navigationController(_:animationControllerFor:from:to:)`에 전달합니다.

### 호스트가 경로를 소유하는 기존 앱

Brownfield 갤러리는 목적지마다 별도 뷰와 Hermes 런타임을 만듭니다.
이 방식에서는 `hasNativeScreens()`로 모듈 설치 여부를 확인하고, 패키지 루트의 `pushScreen`과 `popScreen()`으로 이동합니다.

```js
pushScreen('photo', {
  template: 'zoom', params: { photoId: 'photo-coast' },
  context: { sourceId: 'photo-coast', destinationId: 'expanded-photo', postpone: true },
});
```

이 루트에서는 기본 스택 설치를 빼고 번들을 로드하기 전에 경로 핸들러만 `registerModule("BakeNativeScreen", …)`으로 등록합니다. 두 방식이 같은 모듈 이름을 사용하므로 `hasNativeScreens()`만으로는 구별할 수 없습니다.

JSON으로 표현할 수 있는 전환 옵션은 `context`에, 경로 인자는 `params`에 둡니다. 갤러리는 템플릿이 없거나 알 수 없으면 시스템 전환을 사용합니다.

| 예제 | 네이티브 처리 |
|---|---|
| [iOS 갤러리](https://github.com/gronxb/bake-native/blob/main/examples/ios-brownfield/App/ScreenViewController.swift) | `GalleryScreenHost.present(from:)`이 자체 내비게이션 컨트롤러를 엽니다. iOS 18부터 push 전에 `preferredTransition`을 설정합니다. `transitionSource(id:)`로 두 이미지를 찾고 복귀할 때 원본을 다시 찾습니다. |
| [Android 갤러리](https://github.com/gronxb/bake-native/blob/main/examples/android-brownfield/app/src/main/kotlin/com/bakenative/examples/brownfield/ExampleActivity.kt) | 같은 태스크에서 Activity를 열고 첫 화면의 뒤로 가기는 호스트로 돌아갑니다. 양쪽 `onCreate`에서 `setContentView` 전에 `BakeNativeScreen.zoomTransitions(this)`를 호출하고 `matchSharedElements`로 현재 뷰를 매칭합니다. `sharedElementOptions`를 `startActivity`에 전달합니다. |
| Android 공유 요소 | `ChangeBounds`, `ChangeTransform`, `ChangeClipBounds`, `ChangeImageTransform`을 300ms 동안 fast-out-slow-in으로 실행합니다. 이미지 맞춤을 유지하고 시스템 바와 액션 바를 페이드에서 제외합니다. 원본이 사라지거나 화면 밖으로 스크롤되면 매칭을 해제하고 복귀하는 이미지도 창과 함께 페이드합니다. |
| Android 대기와 복귀 | 목적지에서 `BakeNativeScreen.postponeEnterTransition(this)`으로 보류하고 레이아웃과 요청한 JS 신호를 최대 3초 기다립니다. `returnOnBack(this)`으로 예측 뒤로 가기를 연결하고 `finishAfterTransition()`으로 닫습니다. |

### 독립 배포

1. Screens 변경은 `pnpm changeset`에서 `@bake-native/screens`만 선택합니다. 호스트나 앱 생성기 변경은 별도 changeset으로 기록합니다.
2. 버전 변경이 반영되면 [Release Screens or Router](https://github.com/gronxb/bake-native/actions/workflows/release-screens.yml)에서 `screens`를 선택하고 기본값인 드라이런으로 패키지를 확인합니다.
3. `dry_run`을 끄면 npm에 승인 대기 상태로 등록됩니다. 해당 버전을 참조하는 `create-bake-app`을 배포하기 전에 npm에서 승인합니다.

## Alternatives

| 선택지 | 비용 |
|---|---|
| 렌더러에 각각 내장 | 라우터가 화면 전환 기능의 호환 범위를 렌더러 버전으로 표현해야 합니다. |
| Screens가 라우터와 헤더 옵션까지 제공 | 방문 기록과 기존 UI 선언에 두 개의 관리 지점이 생깁니다. |

## Expected result

| # | Check | How | Expect | Seen |
|---|---|---|---|---|
| E1 | 독립 패키징 | `node tools/release/publish.ts --screens --dry-run --out "$(mktemp -d)/screens"` | 패키지 목록에 `@bake-native/screens` 하나만 출력 | ✅ 2026-12-12 |
| E2 | 외부 기록과 뒤로 가기 | `pnpm exec vitest run packages/react/native-reconciler.test.ts -t "the host follows external keys"` | `1 passed`, 앱 요청 시 콜백 0회, 네이티브 뒤로 가기 시 1회 | ✅ 2026-12-12 |
| E3 | 기본 전환, 줌, 대기 해제와 복귀 | `cd native/android && ./gradlew --offline :bakenative:testDebugUnitTest --tests com.bakenative.BakeScreenStackTest` | 종료 코드 0, 테스트 8개 성공 | ✅ 2026-12-12 |

## Risks

JS 패키지 업데이트로 앱에 내장된 네이티브 코드가 바뀌지는 않습니다. 새 전환을 배포할 때는 지원하는 호스트로 앱을 다시 빌드하세요.
