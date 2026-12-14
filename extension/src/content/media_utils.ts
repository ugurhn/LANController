export function findDeepMediaElements(root: Document | ShadowRoot | Element): HTMLMediaElement[] {
  const results: HTMLMediaElement[] = [];
  const walk = (node: Node) => {
    if (node instanceof HTMLVideoElement || node instanceof HTMLAudioElement) {
      results.push(node);
    }
    if (node instanceof Element && node.shadowRoot) {
      walk(node.shadowRoot);
    }
    node.childNodes.forEach((child) => walk(child));
  };
  walk(root);
  return results;
}

export function pickPrimaryVideoInFrame(list: HTMLMediaElement[]): HTMLMediaElement | null {
  if (list.length === 0) return null;
  let best: HTMLMediaElement | null = null;
  let bestScore = -1;
  for (const el of list) {
    const r = el.getBoundingClientRect();
    const area = r.width * r.height;
    const score = (el instanceof HTMLVideoElement ? 100000 : 0) + area + (el.paused ? 0 : 50000);
    if (score > bestScore) {
      bestScore = score;
      best = el;
    }
  }
  return best;
}
