# #882: which font Windows uses for `system-ui` and for names it does not know (stopped, no code)

## Findings
- `system-ui` in Chromium on Windows is the menu font of the system, not the message font.
- `-apple-system`, `BlinkMacSystemFont`, `ui-*` and `-webkit-standard` are unknown names there and are skipped.
- The localized menu font name is found by DirectWrite `FindFamilyName`: "맑은 고딕" gives the same family index (29) as "Malgun Gothic". `ui-sans-serif` and made-up names are not found.
- From reading the code: Tailwind's default list will then give Malgun Gothic on a Korean Windows, as in Chromium.
- Text without any `font-family` counts as `system-ui` in BakeNative; Chromium uses its standard font (Times New Roman).

## Conditions for the change
- Windows only. `ime.rs`, `measurement.rs` and `controls_paint.rs` through one function: a composed text and the text after it must have the same font.
- Tests with a made-up system font name.
- `patch` changeset that names the skipped names and says: an app that wants the system font writes `system-ui`.
- Known difference for the PR text: "Text without any `font-family` gets the menu font, Chromium uses Times New Roman".

## Chromium's fonts (Latin / Hangul) on a Korean Windows

## headless shell 159.0.8154.6 --lang=(none) navigator=en-US
| family | page lang none | en | ko |
| sans-serif | Arial / Noto Sans KR | Arial / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| serif | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Batang / Batang |
| monospace | Consolas / Noto Sans KR | Consolas / Noto Sans KR | GulimChe / GulimChe |
| unknown alone | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| no font-family | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| system-ui | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic |
| -apple-system | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| BlinkMacSystemFont | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-sans-serif | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-serif | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-monospace | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-rounded | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| -webkit-standard | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| cursive | Comic Sans MS / Noto Sans KR | Comic Sans MS / Noto Sans KR | Gungsuh / Gungsuh |
| fantasy | Impact / Noto Sans KR | Impact / Noto Sans KR | Impact / Malgun Gothic |
| Tailwind list | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic |
| Segoe UI | Segoe UI / Noto Sans KR | Segoe UI / Noto Sans KR | Segoe UI / Malgun Gothic |

## headless shell 159.0.8154.6 --lang=en-US navigator=en-US
| family | page lang none | en | ko |
| sans-serif | Arial / Noto Sans KR | Arial / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| serif | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Batang / Batang |
| monospace | Consolas / Noto Sans KR | Consolas / Noto Sans KR | GulimChe / GulimChe |
| unknown alone | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| no font-family | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| system-ui | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic |
| -apple-system | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| BlinkMacSystemFont | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-sans-serif | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-serif | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-monospace | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-rounded | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| -webkit-standard | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| cursive | Comic Sans MS / Noto Sans KR | Comic Sans MS / Noto Sans KR | Gungsuh / Gungsuh |
| fantasy | Impact / Noto Sans KR | Impact / Noto Sans KR | Impact / Malgun Gothic |
| Tailwind list | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic |
| Segoe UI | Segoe UI / Noto Sans KR | Segoe UI / Noto Sans KR | Segoe UI / Malgun Gothic |

## chromium 159.0.8154.6 --lang=(none) navigator=ko-KR
| family | page lang none | en | ko |
| sans-serif | Malgun Gothic / Malgun Gothic | Arial / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| serif | Batang / Batang | Times New Roman / Noto Sans KR | Batang / Batang |
| monospace | GulimChe / GulimChe | Consolas / Noto Sans KR | GulimChe / GulimChe |
| unknown alone | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| no font-family | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| system-ui | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic |
| -apple-system | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| BlinkMacSystemFont | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-sans-serif | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-serif | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-monospace | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-rounded | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| -webkit-standard | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| cursive | Gungsuh / Gungsuh | Comic Sans MS / Noto Sans KR | Gungsuh / Gungsuh |
| fantasy | Impact / Malgun Gothic | Impact / Noto Sans KR | Impact / Malgun Gothic |
| Tailwind list | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic |
| Segoe UI | Segoe UI / Malgun Gothic | Segoe UI / Noto Sans KR | Segoe UI / Malgun Gothic |

## chromium 159.0.8154.6 --lang=en-US navigator=en-US
| family | page lang none | en | ko |
| sans-serif | Arial / Noto Sans KR | Arial / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| serif | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Batang / Batang |
| monospace | Consolas / Noto Sans KR | Consolas / Noto Sans KR | GulimChe / GulimChe |
| unknown alone | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| no font-family | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| system-ui | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic |
| -apple-system | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| BlinkMacSystemFont | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-sans-serif | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-serif | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-monospace | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-rounded | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| -webkit-standard | Times New Roman / Noto Sans KR | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| cursive | Comic Sans MS / Noto Sans KR | Comic Sans MS / Noto Sans KR | Gungsuh / Gungsuh |
| fantasy | Impact / Noto Sans KR | Impact / Noto Sans KR | Impact / Malgun Gothic |
| Tailwind list | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic |
| Segoe UI | Segoe UI / Noto Sans KR | Segoe UI / Noto Sans KR | Segoe UI / Malgun Gothic |

## chromium 159.0.8154.6 --lang=ko navigator=ko-KR
| family | page lang none | en | ko |
| sans-serif | Malgun Gothic / Malgun Gothic | Arial / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| serif | Batang / Batang | Times New Roman / Noto Sans KR | Batang / Batang |
| monospace | GulimChe / GulimChe | Consolas / Noto Sans KR | GulimChe / GulimChe |
| unknown alone | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| no font-family | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| system-ui | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic |
| -apple-system | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| BlinkMacSystemFont | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-sans-serif | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-serif | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-monospace | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| ui-rounded | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| -webkit-standard | Malgun Gothic / Malgun Gothic | Times New Roman / Noto Sans KR | Malgun Gothic / Malgun Gothic |
| cursive | Gungsuh / Gungsuh | Comic Sans MS / Noto Sans KR | Gungsuh / Gungsuh |
| fantasy | Impact / Malgun Gothic | Impact / Noto Sans KR | Impact / Malgun Gothic |
| Tailwind list | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic | Malgun Gothic / Malgun Gothic |
| Segoe UI | Segoe UI / Malgun Gothic | Segoe UI / Noto Sans KR | Segoe UI / Malgun Gothic |
