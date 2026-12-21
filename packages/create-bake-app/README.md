# create-bake-app

Scaffold a [BakeNative](https://bake-native.com) app from a template for web, iOS, Android, macOS, and Windows.

## Usage

Interactive prompt:

```sh
pnpm create bake-app
```

Or pass flags directly:

```sh
pnpm create bake-app my-app --template router --renderer react --targets web,ios,android,mac,windows
```

## Templates

| Template | Description |
| --- | --- |
| `blank` | Hello World with `<view>` and `<text>`, a counter, and links to docs and examples. Replace `src/App.tsx` (React) or `src/App.tsrx` (Octane) to remove the whole example. |
| `router` | Home, Inbox and Settings with separate stacks, native headers and a tab bar. The former `--template tabs` flag also selects this starter. |
| `shadcn` | React gets a Base UI dashboard with Nova and Tailwind v4. Octane gets Button, Card and Badge. |

Both `react` (`.tsx`) and `octane` (`.tsrx`) renderers are supported for every template.

## Options

- `--theme teal|violet|blue|orange|neutral` — React shadcn accent (default: `teal`)
- `--template blank|router|shadcn` — App template (default: `blank`)
- `--renderer react|octane` — Renderer framework (default: `react`)
- `--targets web,ios,android,mac,windows` — Comma-separated platforms (default: all five)
- `--dir PATH` — Target directory (default: `./NAME`)
- `--app-id ID` — Native application identifier (default: `com.example.NAME`)
- `--registry URL` — Registry for default modules (`clipboard`, `linking`, `share`, `haptics`)
- `--bakenative PATH` — Local BakeNative checkout for native hosts
- `-y, --yes` — Skip interactive prompts and use defaults for omitted options
