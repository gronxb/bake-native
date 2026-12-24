# Rules for the time rows of #1017

Decided by the audit before any number was seen, given through the coordinator on 24 Dec 2026, 18:20 UTC.

- Bench: `gate.py boxes` of this kit at `e77e1a224704cf3a9a9a622362639c2879016d1a`. This file is the only thing the next commit adds.
- Base `3e9004891cee367e7783e73a72c8de45d64ddba8`, head `d8f4b939c9946823fe77535b3a14a54175b98173`, iOS simulator, 40 pairs.

| Row | One sample | Limit |
| --- | --- | --- |
| `inline` | 200 boxes in text with a color per side and round corners get another background | upper end of the 95 % range of (head − base) at most **1 ms** for all 200 |
| `inline-plain` | the same 200 boxes without a border and corners | whole 95 % range at most +3 % |
| `mount` | first mount of 1,000 plain boxes | whole 95 % range at most +3 % |
| `change` | one style change among the 1,000 | whole 95 % range at most +3 % |

- Order: these rules, then compile, then base against base, then base against head.
- If the bench is repaired after the first number, base against base runs again.
- The control of each row counts in %, also that of `inline`: at most 3 points wide and within 3 % of 0. Otherwise the row says "CANNOT ANSWER". This is the rule of the kit.
- `inline` above 1 ms goes back to the audit. Its number goes into the text of the pull request.
