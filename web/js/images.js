const cache = new Map();

export function loadImage(url) {
  if (!url) return Promise.reject(new Error("empty url"));
  if (cache.has(url)) return cache.get(url);
  const p = new Promise((resolve, reject) => {
    const im = new Image();
    im.onload = () => resolve(im);
    im.onerror = () => reject(new Error("image load failed: " + url));
    im.src = url;
  });
  cache.set(url, p);
  return p;
}

export function clearImageCache() {
  cache.clear();
}
