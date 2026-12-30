export class ApiError extends Error {}

/** `base` is the path before every route, `onUnauthorized` runs when the server does not know this browser. */
export function connect(base, onUnauthorized) {
  async function api(method, path, body) {
    const response = await send(method, path, body);
    return response.json();
  }

  /** Sends a message and calls `onEvent` for every line of the answer. */
  async function sendMessage(text, onEvent) {
    const response = await send('POST', '/messages', { text });
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = '';
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        const lines = (buffer + value).split('\n');
        buffer = lines.pop();
        for (const line of lines) onEvent(JSON.parse(line));
      }
    } catch {
      throw new ApiError('connection');
    }
  }

  async function send(method, path, body) {
    let response;
    try {
      response = await fetch(base + path, {
        method,
        ...(method === 'GET'
          ? {}
          : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }),
      });
    } catch {
      throw new ApiError('connection');
    }
    if (response.status === 401) onUnauthorized();
    if (!response.ok) {
      const { error } = await response.json().catch(() => ({}));
      throw new ApiError(error ?? 'other');
    }
    return response;
  }

  return { api, sendMessage };
}
