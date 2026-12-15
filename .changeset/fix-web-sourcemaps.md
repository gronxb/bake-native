---
'bake-native': patch
---

`bake build --target web` writes the documented hidden `.js.map` files to `dist/web/assets/` again (they were dropped from every build), so `bake symbolicate --target web` maps production stacks back to `src/` files. `sourcemap: false` / `--no-sourcemap` web builds no longer fail with "React native capability validation requires Vite source maps".
