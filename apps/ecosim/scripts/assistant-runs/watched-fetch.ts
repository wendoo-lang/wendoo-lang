/**
 * `send`, with `onEvent` given each JSON event of an answer that is an event
 * stream, before the bytes that hold it are passed on.
 */
export function watchedFetch(send: typeof fetch, onEvent: (event: unknown) => void): typeof fetch {
  return async (input, init) => {
    const answer = await send(input, init);
    if (!answer.ok || !answer.body) return answer;
    const decoder = new TextDecoder();
    let rest = "";
    const watching = new TransformStream<Uint8Array, Uint8Array>({
      transform: (piece, passOn) => {
        const lines = (rest + decoder.decode(piece, { stream: true })).split("\n");
        rest = lines.pop()!;
        for (const line of lines) if (line.startsWith("data: {")) onEvent(JSON.parse(line.slice("data: ".length)));
        passOn.enqueue(piece);
      },
    });
    return new Response(answer.body.pipeThrough(watching), answer);
  };
}
