# Errors that the parent shows and 09872001 does not

Parent `41f8b7b3e91c5a8b499c965c5107b3829e7f6c7b`, head `09872001d499a8328b2ec0c424b925eea00c1a97`.
6 of 400 random apps lose 8 lines. Each has a collected error (a tag, or `view` as a CSS selector) and a syntax error in another file.
The files are in `apps/`. The outputs below are shortened after "is not supported".

## Make the apps again

    node probe/mix.mjs gen 10117 200 m1.json
    node probe/mix.mjs gen 10217 200 m2.json

The seed is the first number. The number in an app name is its index in the list.

## Run

`RB` is a folder that holds the built checkouts `head` and `parent`, and an empty `apps`. `BAKE_HERMESC` names a hermesc.

    RB=<folder> STEP=12 node probe/run.mjs head m1.json m1-head.json
    RB=<folder> STEP=12 node probe/run.mjs parent m1.json m1-parent.json
    node probe/multi.mjs . m1        # lists each "LOST parent" line

One app alone: link `node_modules` of the checkout into `apps/<name>`, go there, and run
`node <checkout>/packages/cli/dist/bake.js check -t web,ios --json`.

`probe/both.mjs gen both.json` makes 183 small apps: each kind of collected error with each syntax error, in both orders.

## mix10117-123-react (targets: ios)

```
parent 41f8b7b3 ios: s.css: error: <app>/src/s.css:2: view is a primitive, use a class selector.
parent 41f8b7b3 ios: B.tsx:3:7: error: [PARSE_ERROR] Identifier `twice` has already been declared
09872001 ios: src/s.css:2:4: error: view is a primitive, use a class selector (css-primitive-selector).
```

## mix10117-131-react (targets: web,ios)

```
parent 41f8b7b3 ios: App.tsx:2:32: error: <div> is not supported …
parent 41f8b7b3 ios: :1:10: error: [builtin:vite-transform] Unexpected token
parent 41f8b7b3 web: App.tsx:2:32: error: <div> is not supported …
parent 41f8b7b3 web: :1:10: error: [builtin:vite-transform] Unexpected token
09872001 web: src/x/App.tsx:2:32: error: <div> is not supported …
09872001 web: src/x/App.tsx:3:5: error: <div> is not supported …
09872001 ios: src/x/App.tsx:2:32: error: <div> is not supported …
09872001 ios: src/x/App.tsx:3:5: error: <div> is not supported …
```

## mix10117-137-octane (targets: web)

```
parent 41f8b7b3 web: B.tsrx:7:20: error: malformed TSRX at byte 190: expected a matching JSX closing tag (7:19)
parent 41f8b7b3 web: s.css: error: <app>/src/s.css:2: view is a primitive, use a class selector.
09872001 web: src/s.css:2:4: error: view is a primitive, use a class selector (css-primitive-selector).
```

## mix10117-178-octane (targets: web,ios)

```
parent 41f8b7b3 web: B.tsrx: error: Code must be at the top of '@{ }'; statements cannot follow the rendered output.
parent 41f8b7b3 web: s.css: error: <app>/src/s.css:2: view is a primitive, use a class selector.
parent 41f8b7b3 ios: B.tsrx: error: Code must be at the top of '@{ }'; statements cannot follow the rendered output.
parent 41f8b7b3 ios: s.css: error: <app>/src/s.css:2: view is a primitive, use a class selector.
09872001 web: src/s.css:2:4: error: view is a primitive, use a class selector (css-primitive-selector).
09872001 ios: src/s.css:2:4: error: view is a primitive, use a class selector (css-primitive-selector).
```

## mix10217-16-octane (targets: web)

```
parent 41f8b7b3 web: B.tsrx:3:15: error: `await` is only allowed within async functions and at the top levels of modules (3:14)
parent 41f8b7b3 web: s.css: error: <app>/src/s.css:2: view is a primitive, use a class selector.
09872001 web: src/s.css:2:4: error: view is a primitive, use a class selector (css-primitive-selector).
```

## mix10217-115-react (targets: ios)

```
parent 41f8b7b3 ios: B.tsx:2:16: error: <typo> is not supported …
parent 41f8b7b3 ios: :7:1: error: [builtin:vite-transform] Unexpected token. Did you mean `{'}'}` or `&rbrace;`?
09872001 ios: src/B.tsx:2:16: error: <typo> is not supported …
09872001 ios: src/B.tsx:3:12: error: type=checkbox unsupported -> <switch value onValueChange>
```
