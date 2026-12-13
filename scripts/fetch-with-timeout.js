export function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  // fetch resolves at headers. The signal must also cover reading the body.
  return fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
}
