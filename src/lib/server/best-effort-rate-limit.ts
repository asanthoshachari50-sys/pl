const WINDOW_MS = 60_000;
const MAX_REQUESTS_PER_WINDOW = 5;
const MAX_TRACKED_CLIENTS = 10_000;

type ClientWindow = { startedAt: number; count: number };

const windows = new Map<string, ClientWindow>();

export function checkAnalysisRateLimit(clientId: string, now = Date.now()) {
  const key = clientId.trim().slice(0, 128) || "unknown";
  const current = windows.get(key);
  const elapsed = current ? now - current.startedAt : 0;

  if (!current || elapsed < 0 || elapsed >= WINDOW_MS) {
    if (windows.size >= MAX_TRACKED_CLIENTS) {
      for (const [trackedKey, bucket] of windows) {
        if (now - bucket.startedAt >= WINDOW_MS || now < bucket.startedAt) windows.delete(trackedKey);
      }
      if (windows.size >= MAX_TRACKED_CLIENTS) {
        const oldestKey = windows.keys().next().value;
        if (oldestKey !== undefined) windows.delete(oldestKey);
      }
    }
    windows.set(key, { startedAt: now, count: 1 });
    return { allowed: true, retryAfterSeconds: 0 };
  }

  if (current.count >= MAX_REQUESTS_PER_WINDOW) {
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil((WINDOW_MS - elapsed) / 1000)),
    };
  }

  current.count += 1;
  return { allowed: true, retryAfterSeconds: 0 };
}