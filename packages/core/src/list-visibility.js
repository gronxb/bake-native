// A smooth scroll can be between the rendered window and its destination.
// Read the actual viewport without moving the layout's scroll anchor.
export function createListVisibility(viewportIndices) {
  let previous;
  return (report, offset) => {
    if (!report) {
      previous = undefined;
      return;
    }
    const indices = viewportIndices(offset);
    if (indices === null) return;
    if (previous && previous.length === indices.length && indices.every((row, i) => row === previous[i])) return;
    // Store a private snapshot before app code can reenter or mutate the event.
    previous = indices.slice();
    report({ indices });
  };
}
