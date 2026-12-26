const STATUSES = [301, 302, 303, 307, 308];

/** Asks for each redirect status with a GET and a POST, and counts the TypeErrors. */
export async function stopAtRedirects(server: string) {
  let stopped = 0;
  for (const status of STATUSES) {
    for (const method of ['GET', 'POST']) {
      try {
        await fetch(server + '/' + status, {
          method,
          redirect: 'error',
          ...(method === 'POST' ? { body: 'made-up note' } : {}),
        });
      } catch (error) {
        if (error instanceof TypeError) stopped += 1;
      }
    }
  }
  return `Stopped ${stopped} of ${STATUSES.length * 2}`;
}

/** The default: the answer comes from the second address. */
export async function followRedirect(server: string) {
  const response = await fetch(server + '/302');
  return `Followed to: ${await response.text()}`;
}
