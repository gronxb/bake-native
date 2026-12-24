Planted faults for #985, at 754b39a34867bf15771a7940acee571e97309630. Apply one, run the tests, take it back.

| Patch | Must go red |
|---|---|
| `border-at-the-level-of-the-children.patch` | `ClipBorderTests/testTheBorderStaysAboveChildrenThatComeAndMove`, `ClipBorderTests/testTheBorderOfAListStaysAboveARecycledRow` |
| `mask-not-placed-on-scroll.patch` | `ClipBorderTests/testTheBorderStaysWhileTheContentScrolls` |

    git apply bench-faults-985/<patch>
    git apply -R bench-faults-985/<patch>
