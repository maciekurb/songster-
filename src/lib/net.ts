let jsonpSeq = 0;

/**
 * JSONP request (Deezer and iTunes don't send CORS headers).
 * Only used for api.deezer.com and itunes.apple.com.
 */
export function jsonp<T>(url: string, callbackParam = 'callback', timeoutMs = 12000): Promise<T> {
  const host = new URL(url).hostname;
  if (!['api.deezer.com', 'itunes.apple.com'].includes(host)) {
    return Promise.reject(new Error(`JSONP not allowed for ${host}`));
  }
  return new Promise((resolve, reject) => {
    const name = `__sgjp${Date.now().toString(36)}${jsonpSeq++}`;
    const script = document.createElement('script');
    const w = window as unknown as Record<string, unknown>;
    const cleanup = () => {
      delete w[name];
      script.remove();
      clearTimeout(timer);
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`JSONP timeout: ${host}`));
    }, timeoutMs);
    w[name] = (data: T) => {
      cleanup();
      resolve(data);
    };
    script.onerror = () => {
      cleanup();
      reject(new Error(`JSONP failed: ${host}`));
    };
    const sep = url.includes('?') ? '&' : '?';
    script.src = `${url}${sep}${callbackParam}=${name}`;
    document.head.appendChild(script);
  });
}

export async function getJson<T>(url: string, init?: RequestInit, timeoutMs = 20000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: init?.signal ?? ctrl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${new URL(url).hostname}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Serial queue enforcing a minimum gap between task starts (rate limits). */
export function rateLimiter(minGapMs: number, concurrency = 1) {
  let last = 0;
  let active = 0;
  const waiting: (() => void)[] = [];
  const next = () => {
    if (active >= concurrency || waiting.length === 0) return;
    const wait = Math.max(0, last + minGapMs - Date.now());
    active++;
    last = Date.now() + wait;
    const run = waiting.shift()!;
    setTimeout(run, wait);
  };
  return function schedule<T>(fn: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      waiting.push(() => {
        fn()
          .then(resolve, reject)
          .finally(() => {
            active--;
            next();
          });
      });
      next();
    });
  };
}

export class Cancelled extends Error {
  constructor() {
    super('Cancelled');
  }
}

export function checkAbort(signal?: AbortSignal) {
  if (signal?.aborted) throw new Cancelled();
}
