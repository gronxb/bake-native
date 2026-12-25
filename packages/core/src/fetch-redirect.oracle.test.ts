/*
This oracle owns the promise of `redirect: 'error'` and `'manual'` for `fetch` on native targets: a
request never goes on to an address the app did not name. It checks the settled promise and the
requests that each address saw. It owns `packages/core/src/fetch-redirect.js`.

```ts
fetch(url, { redirect: 'error' }) // → rejects with a TypeError, when the server answers 301, 302, 303, 307 or 308
                                  // → the address in `Location` sees no request
                                  // → resolves with the answer, when it is no redirect
fetch(url, { redirect: 'manual' }) // → rejects before any request
```

The app may be older than its bundle. Such a host follows every redirect and reports only the last
answer, so by the time JavaScript sees a status the second address has already had the request. What
can a bundle do there? It has to refuse before it sends.

Two parts carry the promise. The host stops at a redirect when `HttpStream.open` says so, and
reports the redirect itself. The host's flag, `__bn.fetchRedirect`, says that it knows the option.
The buffered transport, `fetchStart`, cannot carry the option and always follows.

- `redirect-error-stops`: For every redirect status and every request with `redirect: 'error'`, no
  second address sees a request.
- `redirect-error-rejects`: For every redirect status and every request with `redirect: 'error'`,
  `fetch` rejects with a `TypeError`.
- `redirect-error-resolves`: For every request with `redirect: 'error'` whose answer is no redirect,
  the promise resolves with that answer. A request with `redirect: 'follow'` is sent as before,
  without the option.
- `redirect-manual-sends-nothing`: A request with `redirect: 'manual'` rejects before any request.

The first three follow the Fetch Standard, HTTP fetch: only for a redirect status, "if request's
redirect mode is 'error', then set response to a network error". The last is a decision: native
targets do not support the mode yet, so it fails closed. A caller of a broken version gets the
second address's answer as if it came from the first.

The model needs no host state: the promise is the same for every status, method and host. The
histories are the whole product of the five redirect statuses, four methods and four hosts: one that
knows the option, one from before it, and two whose stream does not open. The driver runs the real
`fetch` over a host that follows redirects unless told to stop, as URLSession, HttpURLConnection and
the desktop client do.

Limits: the hosts here are doubles, and their own tests stop at a real redirect. `redirect: 'manual'`
has no `opaqueredirect` response. A host that cannot stop, or whose stream does not open, gives an
`'error'` request no answer, so `redirect-error-resolves` runs that mode on a current host only.
*/
import { differs, oracleProperty, pass } from '@tanstack/oracles';
import { installSignalFetch } from './signal-fetch.js';
import { installWebFetch } from './web-fetch.js';

const STATUSES = [301, 302, 303, 307, 308] as const;
const METHODS = ['GET', 'HEAD', 'POST', 'PUT'] as const;
const HOSTS = ['current', 'before-the-option', 'stream-id-0', 'stream-unknown'] as const;

type RedirectHistory = {
  status: number;
  method: (typeof METHODS)[number];
  host: (typeof HOSTS)[number];
};
type Seen = { option: boolean; firstAddress: number; secondAddress: number; outcome: string };

const histories: RedirectHistory[] = HOSTS.flatMap((host) =>
  STATUSES.flatMap((status) => METHODS.map((method) => ({ status, method, host }))),
);

/** Runs one request over a host double and says what each address and the caller saw. */
async function run({ status, method, host }: RedirectHistory, redirect: 'error' | 'manual' | 'follow'): Promise<Seen> {
  let option = false;
  let firstAddress = 0;
  let secondAddress = 0;
  const g: any = { setTimeout, clearTimeout, console, __bnHostListeners: Object.create(null) };
  const emit = (name: string, event: object) => {
    for (const listener of [...(g.__bnHostListeners[name] ?? [])]) listener(event);
  };
  const follow = () => {
    if (!STATUSES.some((redirected) => redirected === status)) return status;
    secondAddress += 1;
    return 200;
  };
  g.__bn = {
    ...(host === 'before-the-option' ? {} : { fetchRedirect: true }),
    fetchStart: async () => {
      firstAddress += 1;
      return { status: follow(), headers: {}, body: '' };
    },
    invokeModule: (_module: string, member: string, args: any[]) => {
      if (member !== 'open') return undefined;
      option ||= 'redirect' in args[1];
      if (host === 'stream-id-0') return 0;
      if (host === 'stream-unknown') throw new Error('unknown native module HttpStream');
      firstAddress += 1;
      const stops = host === 'current' && args[1].redirect === 'error';
      const answer = stops ? status : follow();
      queueMicrotask(() => {
        emit('HttpStream.open', { id: 1, status: answer, headers: {} });
        emit('HttpStream.done', { id: 1, status: answer });
      });
      return 1;
    },
  };
  installWebFetch(g, null);
  installSignalFetch(g);
  const body = method === 'POST' || method === 'PUT' ? { body: 'note' } : {};
  const outcome = await g.fetch('https://first.example/', { method, redirect, ...body }).then(
    (response: Response) => `resolved ${response.status}`,
    (error: unknown) => (error instanceof TypeError ? 'TypeError' : `rejected ${String(error)}`),
  );
  return { option, firstAddress, secondAddress, outcome };
}

const authority =
  "Fetch Standard, HTTP fetch, redirect status: \"If request's redirect mode is 'error', then set response to a network error.\"";
const limits = 'The host is a double. Answers that are not redirects have their own law.';
const label = ({ status, method, host }: RedirectHistory) => `${host} ${method} ${status}`;

oracleProperty<RedirectHistory, number>({
  id: 'redirect-error-stops',
  owns: ['packages/core/src/fetch-redirect.js'],
  law: {
    statement: "For every redirect status and every request with redirect 'error', no second address sees a request.",
    authority,
    limits,
  },
  histories: { enumerated: histories, states: [...HOSTS] },
  label,
  reached: ({ host }) => [host],
  model: () => 0,
  driver: async (history, observe) =>
    observe('requests at the second address', (await run(history, 'error')).secondAddress),
  check: (_history, trace, expected) =>
    differs('requests at the second address', 'redirect-error-stops', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      law: 'redirect-error-stops',
      name: 'the host followed once',
      history: { enumerated: 0 },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: 1 })),
    },
  ],
});

oracleProperty<RedirectHistory, string>({
  id: 'redirect-error-rejects',
  owns: ['packages/core/src/fetch-redirect.js'],
  law: {
    statement: "For every redirect status and every request with redirect 'error', fetch rejects with a TypeError.",
    authority,
    limits,
  },
  histories: { enumerated: histories, states: [...HOSTS] },
  label,
  reached: ({ host }) => [host],
  model: () => 'TypeError',
  driver: async (history, observe) => observe('settled', (await run(history, 'error')).outcome),
  check: (_history, trace, expected) => differs('settled', 'redirect-error-rejects', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      law: 'redirect-error-rejects',
      name: 'the redirect reaches the caller as a response',
      history: { enumerated: 0 },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: 'resolved 301' })),
    },
  ],
});

oracleProperty<RedirectHistory, { requests: number; rejected: boolean }>({
  id: 'redirect-manual-sends-nothing',
  owns: ['packages/core/src/fetch-redirect.js'],
  law: {
    statement: "A request with redirect 'manual' rejects before any request.",
    authority:
      'Project decision, 2026-12-25: native targets do not support the mode, and an unsupported option fails closed.',
    limits: 'The host is a double, and the kind of the rejection is outside this law.',
  },
  histories: { enumerated: histories, states: [...HOSTS] },
  label,
  reached: ({ host }) => [host],
  model: () => ({ requests: 0, rejected: true }),
  driver: async (history, observe) => {
    const { firstAddress, secondAddress, outcome } = await run(history, 'manual');
    observe('settled', { requests: firstAddress + secondAddress, rejected: !outcome.startsWith('resolved') });
  },
  check: (_history, trace, expected) =>
    differs('settled', 'redirect-manual-sends-nothing', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      law: 'redirect-manual-sends-nothing',
      name: 'the first address saw the request',
      history: { enumerated: 0 },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: { requests: 1, rejected: true } })),
    },
  ],
});

type AnswerHistory = RedirectHistory & { redirect: 'error' | 'follow' };
type Answered = { option: boolean; firstAddress: number; outcome: string };

const answers: AnswerHistory[] = [
  // The neighbours of the redirect statuses, and one answer of every class.
  ...[200, 204, 300, 304, 305, 306, 309, 404, 500].flatMap((status) =>
    METHODS.map((method) => ({ status, method, host: 'current' as const, redirect: 'error' as const })),
  ),
  ...HOSTS.flatMap((host) =>
    [200, 307].map((status) => ({ status, method: 'POST' as const, host, redirect: 'follow' as const })),
  ),
];

oracleProperty<AnswerHistory, Answered>({
  id: 'redirect-error-resolves',
  owns: ['packages/core/src/fetch-redirect.js'],
  law: {
    statement:
      "For every request with redirect 'error' whose answer is no redirect, the promise resolves with that answer. A request with 'follow' is sent as before, without the option.",
    authority,
    limits: 'The host is a double, and the answer is judged by its status.',
  },
  histories: { enumerated: answers, states: ['error', 'follow'] },
  label: (history) => `${history.redirect} ${label(history)}`,
  reached: ({ redirect }) => [redirect],
  // A followed redirect ends at the second address, which answers 200.
  model: ({ status, redirect }) => ({
    option: redirect === 'error',
    firstAddress: 1,
    outcome: `resolved ${redirect === 'follow' ? 200 : status}`,
  }),
  driver: async (history, observe) => {
    const { option, firstAddress, outcome } = await run(history, history.redirect);
    observe('settled', { option, firstAddress, outcome });
  },
  check: (_history, trace, expected) =>
    differs('settled', 'redirect-error-resolves', trace[0]?.value, expected) ?? pass,
  calibrations: [
    {
      law: 'redirect-error-resolves',
      name: 'every request is rejected',
      history: { enumerated: 0 },
      corrupt: (trace) => trace.map((o) => ({ ...o, value: { option: false, firstAddress: 0, outcome: 'TypeError' } })),
    },
  ],
});
