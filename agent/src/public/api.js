export class ApiError extends Error {}

export async function api(method, path, body) {
  const response = await send(method, path, body);
  return response.json();
}

/** Sends a message and calls `onEvent` for every line of the answer. */
export async function sendMessage(text, onEvent) {
  const response = await send('POST', '/api/messages', { text });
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
    response = await fetch(path, {
      method,
      ...(method === 'GET'
        ? {}
        : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }),
    });
  } catch {
    throw new ApiError('connection');
  }
  if (response.status === 401) location.replace('/login');
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({}));
    throw new ApiError(error ?? 'other');
  }
  return response;
}
