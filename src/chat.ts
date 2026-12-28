/** Read OpenAI-compatible JSON or data-only SSE, including split UTF-8 chunks. */
export async function readChat(response: Response, render: (text: string) => void): Promise<string> {
    if (!response.ok || !response.body) { throw new Error(`Model endpoint returned HTTP ${response.status}.`); }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let pending = '';
    let answer = '';
    let json = '';
    try {
        while (true) {
            const {value, done} = await reader.read();
            pending += decoder.decode(value, {stream: !done});
            const lines = pending.split(/\r?\n/);
            pending = done ? '' : lines.pop()!;
            for (const line of lines) {
                if (!line.startsWith('data:')) {
                    if (!line.startsWith(':')) { json += line; }
                    continue;
                }
                const payload = line.slice(5).trim();
                if (!payload) { continue; }
                if (payload === '[DONE]') {
                    if (!answer) { throw new Error('The model returned an empty response.'); }
                    return answer;
                }
                const choice = JSON.parse(payload).choices?.[0];
                const delta = choice?.delta?.content ?? choice?.message?.content;
                if (typeof delta === 'string' && delta) {
                    answer += delta;
                    render(answer);
                }
            }
            if (done) { break; }
        }
        if (!answer && json.trim()) { answer = JSON.parse(json).choices?.[0]?.message?.content; }
        if (typeof answer !== 'string' || !answer) { throw new Error('No model text received.'); }
        return answer;
    } finally {
        await reader.cancel().catch(() => undefined);
    }
}
