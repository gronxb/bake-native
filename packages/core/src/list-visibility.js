// A smooth scroll can be between the rendered window and its destination.
// Read the actual viewport without moving the layout's scroll anchor.
export function createListVisibility(viewportIndices) {
  // A mounted list shares its snapshot across replacement layout engines.
  const local = {};
  return (report, offset, state = local) => {
    const previous = state.previous;
    if (!report) {
      state.previous = undefined;
      return;
    }
    const indices = viewportIndices(offset);
    if (indices === null) return;
    if (previous && previous.length === indices.length && indices.every((row, i) => row === previous[i])) return;
    // Store a private snapshot before app code can reenter or mutate the event.
    state.previous = indices.slice();
    report({ indices });
  };
}
