// Turns SVG markup into a blob: URL off the main thread. Making a Blob from a string encodes it to UTF-8, and
// tile markup is large (100 KB or more with pattern images), so over a view's worth of tiles this took a good
// part of the main thread's time while tiles fill in. Blob URLs made here work on the page (same origin).
self.onmessage = (e: MessageEvent<{ id: number; svg: string }>) => {
  const url = URL.createObjectURL(new Blob([e.data.svg], { type: 'image/svg+xml' }));
  (self as any).postMessage({ id: e.data.id, url });
};
