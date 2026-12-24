# The accessibility role of each ARIA role on macOS, Android and iOS

Audit approved this table as the expectation of the host comparison (#846). Every value comes from reading the sources and the hosts, not from a run.

Hosts read at `bfa06ccd8`; nothing was run. "=" means: same as the source. A finding is where today's host differs from "expected", or the old table from the source.

- Source on macOS and Android: Core-AAM 1.2, https://www.w3.org/TR/core-aam-1.2/, `#role-map-<role>`.
- Chromium 159.0.8154.6: C = `ui/accessibility/platform/ax_platform_node_cocoa.mm`, A = `ui/accessibility/ax_assistant_structure.cc`; the number is the line.
- Rule from Audit: Chromium says the same as our host, then it is an exception. Chromium differs from our host, then it is a finding.

## macOS

| Role | Source: Core-AAM | Chromium | Old table | Today's host | Expected | Result |
|---|---|---|---|---|---|---|
| button | AXButton | = (C:861) | `.button` | = | = |  |
| button + aria-pressed | AXCheckBox / AXToggle | AXCheckBox / AXToggleButton (C:999, C:150) | `.button` | AXButton | = | **finding**; old table: AXButton too |
| button + aria-haspopup | AXPopUpButton | = (C:957) | `.button` | AXButton | = | **finding** |
| link | AXLink | = (C:925) | `.link` | = | = |  |
| heading | AXHeading | = (C:917) | `AXHeading` (value: level) | = | = |  |
| text | AXStaticText | = (C:983) | `.staticText` | = | = |  |
| paragraph | AXGroup | = (C:847) | not an element unless named (`.group`; `.button` when `clickable`) | = | = |  |
| img | AXImage | = (C:919) | `.image` | = | = |  |
| textbox | AXTextField | = (C:993) | `.textField` / `.textArea` (`multiline`) | = | = |  |
| searchbox | AXTextField / AXSearchField | = (C:975, C:135) | `.textField` / `.textArea` (`multiline`) | = | = |  |
| checkbox | AXCheckBox | = (C:867) | `.checkBox` | = | = |  |
| switch | AXCheckBox / AXSwitch | = (C:985, C:144) | `.checkBox`, subrole `.switch` | = | = |  |
| radio | AXRadioButton | = (C:961) | `.radioButton` (the hosted SwiftUI radio through a radio group representation) | = | = |  |
| slider | AXSlider | = (C:977) | `.slider` / `.incrementor` (min / max / value: `range_*`) | = | = |  |
| spinbutton | AXIncrementor | = (C:979) | `.slider` / `.incrementor` (min / max / value: `range_*`) | = | = |  |
| progressbar | AXProgressIndicator | = (C:959) | `.progressIndicator` / `.levelIndicator` | = | = |  |
| meter | AXLevelIndicator / AXMeter | = (C:953, C:129) | `.progressIndicator` / `.levelIndicator` | AXLevelIndicator | = | **finding** |
| combobox | AXComboBox | AXPopUpButton (C:880) | `.popUpButton` | AXPopUpButton | AXPopUpButton | **exception**: Chromium the same (C:880); only for the native drop-down. An app's own `role="combobox"` must be AXComboBox (Core-AAM, and Chromium C:877): **finding** |
| list | AXList / AXContentList | AXList (C:927) | `.list` (subrole content list) / `.group` | AXList | AXList | **exception**: Chromium the same (C:927) |
| listitem | AXGroup | = (C:847) | `.list` (subrole content list) / `.group` | = | = |  |
| tablist | AXTabGroup | = (C:991) | `.tabGroup` / `.radioButton` / `.group` | = | = |  |
| tab | AXRadioButton / AXTabButton | = (C:987, C:145) | `.tabGroup` / `.radioButton` / `.group` | = | = |  |
| tabpanel | AXGroup / AXTabPanel | = (C:859, C:146) | `.tabGroup` / `.radioButton` / `.group` | = | = |  |
| dialog | AXGroup / AXApplicationDialog | = (C:847, C:85) | `.group`, subrole `.dialog` | AXGroup / AXDialog | = | **finding**; old table: AXDialog too |
| alertdialog | AXGroup / AXApplicationAlertDialog | = (C:847, C:70) | `.group`, subrole `.dialog` | AXGroup / AXDialog | = | **finding**; old table: AXDialog too |
| banner | AXGroup / AXLandmarkBanner | = (C:847, C:74) | `.group`, subrole `AXLandmark*` | = | = |  |
| navigation | AXGroup / AXLandmarkNavigation | = (C:847, C:130) | `.group`, subrole `AXLandmark*` | = | = |  |
| main | AXGroup / AXLandmarkMain | = (C:847, C:95) | `.group`, subrole `AXLandmark*` | = | = |  |
| region | AXGroup / AXLandmarkRegion | = (C:847, C:133) | `.group`, subrole `AXLandmark*` | = | = | only with a name |
| complementary | AXGroup / AXLandmarkComplementary | = (C:847, C:76) | `.group`, subrole `AXLandmark*` | = | = |  |
| contentinfo | AXGroup / AXLandmarkContentInfo | = (C:847, C:82) | `.group`, subrole `AXLandmark*` | = | = |  |
| form | AXGroup / AXLandmarkForm | = (C:847, C:90) | `.group`, subrole `AXLandmark*` | = | = | only with a name |
| search | AXGroup / AXLandmarkSearch | = (C:847, C:134) | `.group`, subrole `AXLandmark*` | = | = |  |
| alert | AXGroup / AXApplicationAlert | = (C:847, C:69) | announcement on change | = | = |  |
| status | AXGroup / AXApplicationStatus | = (C:847, C:138) | announcement on change | = | = |  |
| log | AXGroup / AXApplicationLog | = (C:847, C:94) | announcement on change | = | = |  |
| separator | AXSplitter | = (C:981) | `.splitter` is not used: `.group` | = | = | old table: group |
| menu | AXMenu | = (C:937) | `.menu` | = | = |  |
| menubar | AXMenuBar | = (C:939) | - | = | = |  |
| menuitem | AXMenuItem | = (C:941) | `.menuItem` | = | = |  |
| menuitemcheckbox | AXMenuItem | = (C:943) | `.menuItem`, value 1 / 0 (2: mixed), `AXMenuItemMarkChar` "✓" when checked | = | = |  |
| menuitemradio | AXMenuItem | = (C:945) | `.menuItem`, value 1 / 0 (2: mixed), `AXMenuItemMarkChar` "✓" when checked | = | = |  |
| listbox | AXList | = (C:929) | `.list` | = | = |  |
| option | AXStaticText | = (C:931) | `.staticText` (Chromium's mapping on macOS) | = | = |  |
| grid | AXTable | = (C:913) | `.table` (AXRowCount / AXColumnCount) | = | = |  |
| table | AXTable | = (C:989) | `.table` (AXRowCount / AXColumnCount) | = | = |  |
| row | AXRow | = (C:967) | `.row` (AXIndex) | = | = |  |
| cell | AXCell | = (C:865) | `.cell` (AXRowIndexRange / AXColumnIndexRange) | = | = |  |
| gridcell | AXCell | = (C:915) | `.cell` (AXRowIndexRange / AXColumnIndexRange) | = | = |  |
| columnheader | AXCell | = (C:873) | `.cell` (AXRowIndexRange / AXColumnIndexRange) | = | = |  |
| tooltip | AXGroup / AXUserInterfaceTooltip | = (C:859, C:151) | `.staticText` / `.group`, subrole `AXUserInterfaceTooltip` | = | = |  |
| group | AXGroup / AXApplicationGroup | = (C:847, C:92) | - | AXGroup | = | **finding** |
| radiogroup | AXRadioGroup | = (C:963) | - | = | = |  |
| toolbar | AXToolbar | = (C:1001) | - | = | = |  |
| article | AXGroup / AXDocumentArticle | = (C:847, C:73) | - | = | = |  |
| figure | AXGroup | = (C:847) | - | = | = |  |
| note | AXGroup / AXDocumentNote | = (C:847, C:132) | - | = | = |  |
| generic | AXGroup | = (C:847) | not an element unless named (`.group`; `.button` when `clickable`) | = | = |  |

## Android

Our boxes report `ViewGroup`, the source says `View`. This is counted as the same here: `ViewGroup` is a `View` and names no widget. This holds for plain boxes only: where the source names a class, that class counts.

| Role | Source: Core-AAM | Chromium | Old table | Today's host | Expected | Result |
|---|---|---|---|---|---|---|
| button | Button | = (A:415) | `android.widget.Button` (`toggle`: `isCheckable`, `isChecked`) | = | = |  |
| button + aria-pressed | ToggleButton | = (A:425) | `android.widget.Button` (`toggle`: `isCheckable`, `isChecked`) | Button | = | **finding**: class only; the state arrives as checkable/checked (snapshot.rs:83, BakeViewHostA11yAndFocus.kt:121-124) |
| button + aria-haspopup | Button | = (A:415) | `android.widget.Button` (`toggle`: `isCheckable`, `isChecked`) | = | = |  |
| link | View | = (A:467) | `Button`, roleDescription "link" | Button | = | **finding**; no role description "link", which Chromium gives (browser_accessibility_android.cc:1640) |
| heading | View | = (A:467) | `TextView`, `isHeading` | TextView | = | TextView is right for a heading that holds only text (note in Core-AAM; Chromium ax_role_properties.cc:68-77) |
| text | TextView | = (A:461) | `TextView` | = | = |  |
| paragraph | View | = (A:467) | `ViewGroup` (`TextView` for paragraph, `Button` when `clickable`) | ViewGroup | = |  |
| img | Image | = (A:429) | `ImageView` | ImageView | = | **finding** |
| textbox | EditText | = (A:401) | `EditText` | = | = |  |
| searchbox | EditText | = (A:401) | `EditText` | = | = |  |
| checkbox | CheckBox | = (A:417) | `CheckBox`, `isCheckable`, `isChecked` | = | = |  |
| switch | Switch | = (A:423) | `Switch`, `isCheckable`, `isChecked` | = | = |  |
| radio | RadioButton | = (A:419) | `RadioButton`, `isCheckable`, `isChecked` | = | = |  |
| slider | SeekBar | = (A:403) | `SeekBar`, `RangeInfo` (`range_*`) | = | = | **finding**: an ARIA one has no RangeInfo |
| spinbutton | EditText | = (A:401) | `SeekBar`, `RangeInfo` (`range_*`) | NumberPicker | = | **finding** |
| progressbar | ProgressBar | = (A:432) | `ProgressBar`, `RangeInfo` | = | = | **finding**: an ARIA one has no RangeInfo |
| meter | ProgressBar | = (A:432) | `ProgressBar`, `RangeInfo` | = | = | **finding**: an ARIA one has no RangeInfo |
| combobox | EditText | View (A:467) | `Spinner` | Spinner | Spinner without a text field, EditText with one | **exception** (Audit): a combobox without a text field, as Chromium does for one that is no `<select>` (A:405-407). **finding**: with a text field ours says Spinner too |
| list | ListView | = (A:446) | `ListView` + `CollectionInfo` / `CollectionItemInfo` | = | = | **finding**: no CollectionInfo |
| listitem | View | = (A:467) | `ListView` + `CollectionInfo` / `CollectionItemInfo` | ViewGroup | = |  |
| tablist | TabWidget | ViewGroup (A:438) | `TabWidget` / `Button` + `isSelected` / `ViewGroup` | = | = | **finding**: same class as Core-AAM, but Chromium left it: TabWidget makes TalkBack drop "X of N" (crbug 474135469) |
| tab | View | = (A:467) | `TabWidget` / `Button` + `isSelected` / `ViewGroup` | Button | = | **finding**; no CollectionItemInfo |
| tabpanel | View | = (A:467) | `TabWidget` / `Button` + `isSelected` / `ViewGroup` | ViewGroup | = |  |
| dialog | Dialog | AlertDialog (A:451) | `paneTitle` | ViewGroup | = | **finding** |
| alertdialog | Dialog | AlertDialog (A:451) | `paneTitle` | ViewGroup | = | **finding** |
| banner | View | = (A:467) | `ViewGroup`, roleDescription | ViewGroup | = |  |
| navigation | NavigationView | = (A:459) | `ViewGroup`, roleDescription | ViewGroup | = | **finding** |
| main | View | = (A:467) | `ViewGroup`, roleDescription | ViewGroup | = |  |
| region | View | = (A:467) | `ViewGroup`, roleDescription | ViewGroup | = |  |
| complementary | View | = (A:467) | `ViewGroup`, roleDescription | ViewGroup | = |  |
| contentinfo | View | = (A:467) | `ViewGroup`, roleDescription | ViewGroup | = |  |
| form | View | = (A:467) | `ViewGroup`, roleDescription | ViewGroup | = |  |
| search | SearchView | = (A:466) | `ViewGroup`, roleDescription | ViewGroup | = | **finding** |
| alert | View | = (A:467) | `accessibilityLiveRegion` | ViewGroup + description "alert" | = | **finding**: no live region and no announcement in the host, known: #872 |
| status | View | = (A:467) | `accessibilityLiveRegion` | ViewGroup | = | **finding**: no live region and no announcement in the host, known: #872 |
| log | View | = (A:467) | `accessibilityLiveRegion` | ViewGroup | = | **finding**: no live region and no announcement in the host, known: #872 |
| separator | View | = (A:467) | `View` | ViewGroup | = |  |
| menu | View | = (A:467) | `ListView` + `CollectionInfo`, roleDescription "menu" | Menu + description "menu" | = | **finding** |
| menubar | View | = (A:467) | - | MenuBar + description "menu bar" | = | **finding** |
| menuitem | MenuItem | = (A:457) | `android.view.MenuItem` + `CollectionItemInfo`, roleDescription "menu item" | = + description "menu item" | = |  |
| menuitemcheckbox | MenuItem | = (A:457) | `android.view.MenuItem` + `CollectionItemInfo`, `isCheckable`, `isChecked`, roleDescription "menu item checkbox" / "menu item radio" | = + description "menu item" | = |  |
| menuitemradio | MenuItem | = (A:457) | `android.view.MenuItem` + `CollectionItemInfo`, `isCheckable`, `isChecked`, roleDescription "menu item checkbox" / "menu item radio" | = + description "menu item" | = |  |
| listbox | ListView | = (A:446) | `ListView` + `CollectionInfo`, roleDescription "list box" | ViewGroup | = | **finding** |
| option | View | = (A:467) | `CheckedTextView` + `CollectionItemInfo`, `isSelected` | Button | = | **finding** |
| grid | GridView | = (A:442) | `GridView` + `CollectionInfo(rows, columns)` | ViewGroup | = | **finding** |
| table | GridView | = (A:442) | `GridView` + `CollectionInfo(rows, columns)` | ViewGroup | = | **finding** |
| row | View | = (A:467) | `ViewGroup`, roleDescription "row" | ViewGroup | = |  |
| cell | View | = (A:467) | `TextView` + `CollectionItemInfo(row, column, heading)` | ViewGroup | = |  |
| gridcell | View | = (A:467) | `TextView` + `CollectionItemInfo(row, column, heading)` | ViewGroup | = |  |
| columnheader | View | = (A:467) | `TextView` + `CollectionItemInfo(row, column, heading)` | ViewGroup | = |  |
| tooltip | View | = (A:467) | `TextView`, roleDescription "tooltip" | ViewGroup | = |  |
| group | View | = (A:467) | - | ViewGroup | = |  |
| radiogroup | RadioGroup | = (A:421) | - | = + description "radio group" | = |  |
| toolbar | View | = (A:467) | - | Toolbar + description "tool bar" | = | **finding** |
| article | View | = (A:467) | - | ViewGroup | = |  |
| figure | View | = (A:467) | - | ViewGroup | = |  |
| note | View | = (A:467) | - | ViewGroup | = |  |
| generic | View | = (A:467) | `ViewGroup` (`TextView` for paragraph, `Button` when `clickable`) | ViewGroup | = |  |

## iOS

Source: WebKit `ebf051447c18`, `Source/WebCore/accessibility/ios/WebAccessibilityObjectWrapperIOS.mm`; the number is the line. WebKit uses private traits; "private" means: UIKit has no public trait of that name. `.toggleButton` is public from iOS 17, we support iOS 16: the check expects the trait from iOS 17 on, and only the value on iOS 16. Where WebKit uses a private trait, today's form is the expectation.

| Role | Source: WebKit | Old table | Today's host | Expected | Finding |
|---|---|---|---|---|---|
| button | button 955 | trait `.button` (pressed: `.selected`) | button | = |  |
| button + aria-pressed | button + toggle 978-981, value "1" 1809; role: AccessibilityObject.cpp:4619 | trait `.button` (pressed: `.selected`) | button, no state | button + .toggleButton (iOS 17), value 1 or 0 | **finding**: the pressed state is not in the host mapping |
| button + aria-haspopup | pop-up button, private 966-973 | trait `.button` (pressed: `.selected`) | button | button | no public trait |
| link | link 930 | `.link` | = | = |  |
| heading | header 985, value = level 1813-1824 | `.header` + `.staticText` | header + heading level attribute | header + level attribute | level is a public attribute, a value would be read twice |
| text | staticText 988 | `.staticText` | = | = |  |
| paragraph | not an element 1217 | not an element (`.button` when `clickable`) | not an element | = |  |
| img | image 949 | `.image` | = | = |  |
| textbox | text entry, private 944 | the text field (`.searchField` for searchbox) | the UIKit field | the UIKit field |  |
| searchbox | text entry + search field 908 | the text field (`.searchField` for searchbox) | the UIKit field | the UIKit field + .searchField | **finding** if the run shows no .searchField |
| checkbox | button + toggle 979-981, value "1"/"0"/"2" 1796-1804 | `.button`, value "1" / "0" / "mixed" | no trait but selected, value "checkbox, checked" | button + .toggleButton (iOS 17), value 1/0/2 | **finding**; `A11yRoleTests` changes with the fix: A11yRoleTests asserts today's form on purpose |
| switch | button + toggle 980-981, value 1/0 | `UISwitch` semantics (`.button`, value) | button, value 1/0 | button + .toggleButton (iOS 17), value 1/0 | **finding** (toggle trait), or the UISwitch itself |
| radio | radio button, private, + toggle 975 | no trait but `.selected` when checked; value `radio button, checked/unchecked, 2 of 3` (UIKit has no radio trait: React Native's encoding, which XCUITest / agent-device read as a radio); the hosted SwiftUI radio the same | value "radio button, checked", selected | as today | UIKit has no radio trait (old table) |
| slider | adjustable 994 | `.adjustable` | = | = |  |
| spinbutton | adjustable 995 | `.adjustable` | no trait (default), not a leaf | adjustable | **finding**; an `<input type="number">` is a UIKit field, to be seen in the run |
| progressbar | element, no trait 1091, value 1840 | `.updatesFrequently`, value | updatesFrequently | as today | stronger than the source, old table the same |
| meter | element, no trait 1092, value 1840 | `.updatesFrequently`, value | not in the leaf list, no trait | element with value | **finding**: an ARIA meter is no element; the native control is |
| combobox | select: pop-up button, private 966-973; with a text field: text entry 937-942 | `.button`, value | button; a UIKit field keeps its own traits | as today |  |
| list | container list 731-735 | container `.list` / container (`.semanticGroup`) | container list | = |  |
| listitem | not an element 1209 | container `.list` / container (`.semanticGroup`) | not an element | = |  |
| tablist | .tabBar 952, not an element 1240 | container, trait `.tabBar` / `.button` + `.selected` / container | no container, no trait | container semanticGroup + .tabBar | **finding** |
| tab | element, no button trait 1100, selected 1014 | container, trait `.tabBar` / `.button` + `.selected` / container | button + selected | as today | source has only "selected"; button is the closest public trait for an element that is pressed |
| tabpanel | not an element 1241 | container, trait `.tabBar` / `.button` + `.selected` / container | not an element | = |  |
| dialog | modal 705, not an element 1161 | container on the sheet, `accessibilityViewIsModal` | container semanticGroup, modal | as today |  |
| alertdialog | modal 705, not an element 1160 | container on the sheet, `accessibilityViewIsModal` | container semanticGroup, modal | as today |  |
| banner | landmark ancestor 745-757 | container `.landmark` | no container | container landmark | **finding** |
| navigation | landmark ancestor 745-757 | container `.landmark` | no container | container landmark | **finding** |
| main | landmark ancestor 745-757 | container `.landmark` | no container | container landmark | **finding** |
| region | landmark ancestor 745-757 | container `.landmark` | no container | container landmark | **finding** |
| complementary | landmark ancestor 745-757 | container `.landmark` | no container | container landmark | **finding** |
| contentinfo | landmark ancestor 745-757 | container `.landmark` | no container | container landmark | **finding** |
| form | not an element 1188, not in the landmark list 749-757 | container `.landmark` | no container | = | old table: container landmark; the source does not |
| search | landmark ancestor 745-757 | container `.landmark` | no container | container landmark | **finding** |
| alert | not an element 1159 | announcement on change | not an element | = | **finding**: no announcement on change in the host (old table: announcement), known: #872 |
| status | not an element 1164 | announcement on change | not an element | = | **finding**: no announcement on change in the host (old table: announcement), known: #872 |
| log | not an element 1162 | announcement on change | not an element | = | **finding**: no announcement on change in the host (old table: announcement), known: #872 |
| separator | element 1102 | not an element | not an element | element without a trait | **finding**; the old table said "not an element" |
| menu | not an element 1212 | container `.semanticGroup` (no menu container type) | not an element, no container | = | old table: container semanticGroup |
| menubar | not an element 1213 | - | not an element | = |  |
| menuitem | menu item, private, + button 998-1001 | no trait; value `menu item, 2 of 3` (no menu item trait: React Native's encoding) | value "menu item", no button | value "menu item" + button | **finding**; `A11yRoleTests` changes with the fix: WebKit adds button for Voice Control; A11yRoleTests asserts "not a button" |
| menuitemcheckbox | menu item, private, + toggle 1003-1005 | `.selected` when checked; value `menu item, checked/unchecked/mixed, 2 of 3` | value "menu item, checked", selected | value as today + .toggleButton (iOS 17) | **finding**; `A11yRoleTests` changes with the fix |
| menuitemradio | menu item, private, + toggle 1004-1005 | `.selected` when checked; value `menu item, checked/unchecked/mixed, 2 of 3` | value "menu item, checked", selected | value as today + .toggleButton (iOS 17) | **finding**; `A11yRoleTests` changes with the fix |
| listbox | container list 735 | container `.list` | no container | container list | **finding** |
| option | element 1099, selected 1014 | `.selected` when selected; value `2 of 3` | not in the leaf list | element + selected | **finding** |
| grid | table container 760-766 | container `.semanticGroup` (`.dataTable` needs the data-table protocol, not implemented) | no container | container dataTable | **finding** |
| table | table container 760-766 | container `.semanticGroup` (`.dataTable` needs the data-table protocol, not implemented) | no container | container dataTable | **finding** |
| row | not an element 1222 | container `.semanticGroup` | not an element | = | old table: container |
| cell | not an element unless empty 1080, 1170 | `.staticText` (`.button` when clickable) | not an element | = | old table: staticText |
| gridcell | not an element unless empty 1080, 1194 | `.staticText` (`.button` when clickable) | not an element | = | old table: staticText |
| columnheader | not an element unless empty 1080, 1173 | `.staticText` (`.button` when clickable) | not an element | = | old table: staticText |
| tooltip | not an element 1250 | `.staticText` | not an element | = | old table: staticText |
| group | not an element 1153 | - | not an element, no container | container semanticGroup with a name | **finding** for a named group |
| radiogroup | not an element 1219 | - | not an element, no container | container semanticGroup with a name | **finding** for a named group |
| toolbar | not an element 1249 | - | not an element, no container | container semanticGroup with a name | **finding** for a named one |
| article | article ancestor, private 738-742 | - | no container | container semanticGroup | **finding** |
| figure | not an element 1186 | - | not an element | = |  |
| note | not an element 1183 | - | not an element | = |  |
| generic | not an element 1189 | not an element (`.button` when `clickable`) | not an element; button with a press | = | a pressable box without a role is a finding by name |

## Exceptions, one list

| Platform | Role | Core-AAM | Ours | Chromium |
|---|---|---|---|---|
| macOS | combobox | AXComboBox | AXPopUpButton | C:880 |
| macOS | list | AXList / AXContentList | AXList | C:927 |
| Android | combobox | EditText | Spinner | A:405-407 |
