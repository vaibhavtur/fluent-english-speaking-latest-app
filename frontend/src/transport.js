
// Talks to the Express backend and streams the reply-back piece by piece.

const API_URL = (
  import.meta.env.VITE_API_URL || 'http://localhost:5000'
).replace(/\/$/, '');

export async function checkHealth() {
  const response = await fetch(`${API_URL}/api/health`);
  const data = await response.json();
  return Boolean(data.ok && data.configured);
}

/**
 * @param payload   { message, history, topic, level, practiceLanguage, accent, replyLanguage }
 * @param onText    called with the whole reply so far every time more text arrives
 * @returns         the complete reply text
 */
export async function streamChat(payload, onText) {
  const response = await fetch(`${API_URL}/api/chat`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!response.ok) {
    let message = 'Could not connect to the tutor.';
    try { message = (await response.json()).error || message; } catch {}
    throw new Error(message);
  }
  if (!response.body) throw new Error('Streaming is not supported by this connection.');

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let answer = '';
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    answer += decoder.decode(value, { stream: true });
    onText(answer);
  }
  return answer;
}
