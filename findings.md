# Findings on #1741

Head `37e97458a7ae`, parent `c1606bfc7948`. The commit repairs what it promises on the screen. It makes one name wrong that was right (defect 1), its tests do not see three of its own changes (defect 2), and one place still treats a text on the element differently from a text in a child (defect 3).

How each value was found: **run** means measured on hosted Linux, at this head and its parent, and for Chromium in version 159.0.8154.6. **Read** means only seen in the code. "Name" is the accessibility name that the host has. No iOS, Android or desktop host was run: "host" is the mock host of the bake-core tests.

## Defects of this head

### 1. A name keeps a sign that is gone (right -> wrong)

```
.fr { display: flex; flex-direction: row; gap: 4px }
.ce::after { content: "*" }   .on .ce::after { content: "" }

<View><Text class="fr ce" role="heading">word</Text></View>
```

Commit, put the class `on` on the View, commit.

| | Name | How |
| --- | --- | --- |
| Chromium | `word` | run |
| Parent | `word` | run |
| Head | `word *` | run |
| Head, page made new in the last state | `word` | run |

- The last line says that this is a missing update. The calculation is right.
- Pages in the full set: 1768, 1769 (heading), 1828, 1829 (button), 1888, 1889 (link), and 2544 (checkbox; not a row, but `::before { content: ""; position: absolute }`; the head says `word*`). In those pages the View also has another Text before this one.
- At the parent the name was the element's own text, without any sign. It was right here because the sign is gone, and wrong while the sign shows (`word` where Chromium says `word *`).

Cause (read):

1. `doc/pseudo.rs:136-146`: an empty `content` turns the `::after` from a Text into a View. The function returns `false`, so line 107 does not set `DIRTY_CHILDREN` on the element.
2. `doc/restyle.rs:19`: the changed `::after` asks for new names around it only when it is a text host. It is a View now.
3. `doc/host_apply.rs:536-546`: the element has no dirty bit, so its name is not calculated again.

A change from `"1"` to `"2"` in the same place is right (run): the `::after` stays a Text.

### 2. The tests do not notice three of the changed lines

Each of these lines of `a11y/snapshot.rs` was put back to `n.text.as_deref()` alone. All tests of bake-core stayed green each time (run at this head: 1,762 passed, 0 failed, for each line).

| Line | Field of the tree | Smallest input | Parent | Head |
| --- | --- | --- | --- | --- |
| 272 | label | `<Text class="ae">word</Text>`, `.ae::after { content: "" }` | `word` | empty |
| 272 | label | `<Text class="a2" role="heading">word</Text>`, `.a2::after { content: "*" }` | `word` | `word*` |
| 297 | value | `<Text class="ae" role="radiogroup">word</Text>` | `word` | empty |
| 393 | text | each of the three inputs above | `word` | empty |

- Values of parent and head: run. The first screen is enough. The head equals the same page with the text in a child.
- Chromium gives the names empty, `word*` and empty (run). It has no value to compare with the fields `value` and `text`.
- Cause (read): the new test compares what the host has and never reads `a11y_snapshot()`.
- The test `the_tree_has_the_text_beside_a_sign_once` in `probe/pseudo_text_cases.rs` reads these fields. It passes at this head and fails with each of the three lines put back alone (run).

### 3. A new sign inside does not reach the outer name when the text is on the element

```
.no { white-space: normal }   .b2::before { content: "*" }

<View role="heading"><Text>Mixed Case</Text></View>
```

Commit, put the classes `no b2` on the Text, commit.

| | Name of the heading | How |
| --- | --- | --- |
| Chromium | `*Mixed Case` | run |
| Parent | `Mixed Case` | run |
| Head | `Mixed Case` | run |
| Parent and head, text in a child | `*Mixed Case` | run |
| Head, page made new in the last state | `*Mixed Case` | run |

- Wrong at the parent too, so the commit did not break it. It is listed here because the issue promises the same result for both forms.
- 10 states of the random pages: text in a child right, text on the element not updated. Page 3248 is the input above, page 2212 is a button.
- Cause (read): `doc/restyle.rs:20` renames the outer elements only if the Text has children or is in another Text. A Text with its own text has no child before its first sign. `doc/pseudo.rs:107` marks only the element itself, never the elements around it.

Defects 1 and 3 have one root (read): `sync_pseudos` does not report that the text of an element changed to those who take a name from it. One report there, for a sign that comes, goes, changes its text or turns empty, should cover both. This was not tried.

## Already wrong at the parent

These are equal at parent and head unless the table says otherwise. All values are run.

| Input | State | Chromium | Parent | Head |
| --- | --- | --- | --- | --- |
| The page of defect 1 with the text in a child (same 7 pages) | `on` | `word` | `word *` | `word *` |
| Page 2583: `<View role="checkbox">a</View>` with `::before "i"` and `::after "1"`; `.on` makes it `"2"` | `on` on the outer View | `i a 2` | `a` (in a child: `i a 1`) | `i a 1` |
| Page 3535: a link View around another View with a text; the inner View gets a `::before` (defect 3 for a View) | 4 | `* two gaps` | `two gaps two gaps` (in a child: `two gaps`) | `two gaps` |
| Page 3004: `<Text class="w be ce" role="checkbox">` with an empty text; `.on` empties its sign (defect 1 without a text) | 3 | empty | `*` | `*` |
| Page 1044: `<View role="group" aria-labelledby="le">`, `le` is a heading Text | text of `le` becomes `new` | `new` | `some words` | `some words` |
| Page 90: `<Text role="img">word</Text>`, no sign | first screen | empty | `word` (in a child: empty) | `word` (in a child: empty) |

- `aria-labelledby` (page 1044) is the largest group: about 4,000 states at the head, for texts with and without signs, on the element and in a child. The new test of the commit says so itself and asks for the name again by hand.
- Page 90 is one of 275 states of elements without a sign. They have roles that take no name from their content (`img`, `slider`, `list`, `status` and others).
- At the head, the names of 9 states in which the text is in a child do not follow a change of a sign deeper inside (for example page 2053). The parent has the same 9.

## What else was checked

3,824 pages with 17,268 states, text on the element:

| | Right at both | Wrong -> right | Wrong at both | Right -> wrong |
| --- | --- | --- | --- | --- |
| Text on the screen | 34,992 | 22,111 | 3,336 | 0 |
| Size | 32,560 | 3,229 | 13,220 | 189 |
| Name the host has | 10,187 | 9,718 | 6,707 | 15 |
| Name in the tree | 14,209 | 9,994 | 2,416 | 8 |

- Size, 189: no defect. All are on pages where the parent shows a text twice and had Chromium's size by chance.
- Names: 7 of the 15 are defect 1. The other 8, and the 8 in the tree, are page 3652 with a circular `aria-labelledby`, where the doubled text of the parent was Chromium's name by chance.
- With the two sides exchanged, the comparison reports the 22,111 texts as right -> wrong, so it can see faults.
- Pages without a sign: 3,280 states, values and host calls equal. With signs: 990,882 -> 976,356 host calls. A commit without a change makes none.
- Work for texts without a sign: equal allocations, bytes and host calls. Instructions for 20 rounds change by -0.31% to +0.15%. With signs there are fewer.
- `.baked` files: 7,648 from each side, equal byte for byte, and each side restores the files of the other. Files written after a commit were not tested.
- Tests at the head (bake-core, bake-abi, bake-host-android, bake-wasm): 1,891 passed, 0 failed, 1 ignored. The new test fails on the product code of the parent, by its assertion.
- The outputs of all pages at this head and parent are byte for byte those of the earlier pair (`b75359f542cb`, `7e4a498a94e7`).
