import type { TrackItem } from "../shared/protocol";

const LABEL_TO_LEVEL: Record<string, string> = {
  "4320p": "highres",
  "2160p": "hd2160",
  "1440p": "hd1440",
  "1080p": "hd1080",
  "720p": "hd720",
  "480p": "large",
  "360p": "medium",
  "240p": "small",
  "144p": "tiny",
  "auto": "auto",
  "otomatik": "auto",
};

export function labelToYouTubeLevel(label: string): string {
  const normalized = label.toLowerCase().replace(/\s+/g, "").replace(/60.*|hdr.*|hd.*/g, "");
  for (const [k, v] of Object.entries(LABEL_TO_LEVEL)) {
    if (normalized.startsWith(k)) return v;
  }
  return label;
}

export function buildYouTubeQualities(
  levels: string[],
  labels: string[],
  currentLevel: string,
  currentLabel: string,
): TrackItem[] {
  const sourceLabels = labels.length > 0 ? labels : levels;
  return sourceLabels.map((label, idx) => {
    const level = levels[idx] || labelToYouTubeLevel(label);
    return {
      id: `ytq-${level}::${label}`,
      label,
      active: Boolean((currentLevel && level === currentLevel) || (currentLabel && label === currentLabel)),
    };
  });
}

export function resolveYouTubeQualityTarget(id: string): { level: string; label: string } {
  const raw = id.startsWith("ytq-") ? id.slice(4) : id;
  if (raw.includes("::")) {
    const [level, label] = raw.split("::");
    return { level, label };
  }
  return { level: labelToYouTubeLevel(raw), label: raw };
}
