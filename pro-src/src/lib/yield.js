/** Yield to input/scroll between batches so long scans stay interruptible. */

export function yieldToInput() {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 0);
    }
  });
}

/** Hide UI first, then run work after the next frame so the tap feels instant. */
export function closeThen(closeFn, workFn) {
  if (typeof closeFn === "function") closeFn();
  const run = () => {
    if (typeof workFn === "function") workFn();
  };
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(() => setTimeout(run, 0));
  } else {
    setTimeout(run, 0);
  }
}
