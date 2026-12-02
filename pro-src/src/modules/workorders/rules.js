/** Submit gates. Service needs 3 photos or videos. Estimate may have none. */

export function countVisualMedia(items) {
  return (items || []).filter((m) => m.role === "photo" || m.role === "video").length;
}

export function submitBlockers({ kind, items, who, workDone }) {
  const blockers = [];
  if (!who) blockers.push("Pick your name before submitting.");
  if (kind === "service") {
    if (countVisualMedia(items) < 3) {
      blockers.push("A service call needs at least 3 photos or videos.");
    }
    if (!workDone) blockers.push("Say what was done.");
  }
  if (kind === "estimate" && !workDone) {
    blockers.push("Say what needs to be done.");
  }
  if (kind !== "service" && kind !== "estimate") blockers.push("Unknown report type.");
  return blockers;
}
