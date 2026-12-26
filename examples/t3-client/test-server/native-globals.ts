// Runs the tests without the globals our native runtime does not have, so that code which needs
// one of them fails here and not first on a device. Load with `node --import`.
//
// Not covered: Buffer, ReadableStream and setImmediate. Node's own fetch looks them up when it runs.
for (const name of Object.getOwnPropertyNames(Intl))
  if (!['Collator', 'DateTimeFormat', 'NumberFormat', 'getCanonicalLocales'].includes(name))
    Reflect.deleteProperty(Intl, name);
