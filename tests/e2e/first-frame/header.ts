/** Where the catalog's navigation header ends (iOS: the navigation bar; Android: the toolbar),
 *  in screen points; 0 without one. Call it when the list is on screen: `count()` looks once,
 *  while `boundingBox()` waits its whole timeout for a role that the list does not have. */
export async function headerBottom(screen: any): Promise<number> {
  for (const role of ['navigation', 'toolbar']) {
    const header = screen.getByRole(role);
    if ((await header.count()) === 0) continue;
    const box = await header.first().boundingBox();
    if (box) return box.y + box.height;
  }
  return 0;
}
