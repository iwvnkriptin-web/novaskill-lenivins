// Timeouts include reading the response body. A timed-out write remains uncertain.
export async function fetchJson(fetchImpl, url, options, timeoutMs) {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 120000) throw new Error('Invalid timeout.');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal });
    if (!response.ok) throw new Error('HTTP request failed.');
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}
