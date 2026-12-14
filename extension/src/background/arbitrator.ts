import type { FrameMediaCandidate } from "../shared/protocol";

export function scoreCandidate(
  c: FrameMediaCandidate,
  activeTabId: number | null,
  audibleTabIds: Set<number>,
): number {
  if (c.area > 0 && c.area < 400 && c.duration < 20) return -1000;
  let score = 0;
  if (c.tabId === activeTabId) score += 250;
  if (audibleTabIds.has(c.tabId)) score += 180;
  if (!c.paused) score += 300;
  if (!c.muted) score += 80;
  if (c.duration >= 180) score += 220;
  else if (c.duration >= 45) score += 100;
  else if (c.duration > 0 && c.duration < 25) score -= 50;
  if (c.area >= 400 * 250) score += 160;
  else if (c.area >= 120 * 80) score += 60;
  if (c.currentTime > 5) score += 40;
  if (c.readyState >= 2) score += 30;
  return score;
}

export function pickBestCandidate(
  candidates: FrameMediaCandidate[],
  activeTabId: number | null,
  audibleTabIds: Set<number>,
): FrameMediaCandidate | null {
  if (candidates.length === 0) return null;
  let best: FrameMediaCandidate | null = null;
  let bestScore = -Infinity;
  for (const c of candidates) {
    const s = scoreCandidate(c, activeTabId, audibleTabIds);
    if (s > bestScore) {
      bestScore = s;
      best = c;
    }
  }
  return bestScore > -500 ? best : null;
}
