type Frame = { event: string; data: unknown };

export async function* readSse(stream: ReadableStream<Uint8Array>): AsyncGenerator<Frame> {
  const reader = stream.getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let buffer = "";
  let event = "message";
  let data: string[] = [];
  let size = 0;
  let reachedEnd = false;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) { reachedEnd = true; break; }
      buffer += decoder.decode(next.value, { stream: true });
      let newline = buffer.indexOf("\n");
      while (newline !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, "");
        buffer = buffer.slice(newline + 1);
        if (line === "") {
          if (data.length) yield { event, data: JSON.parse(data.join("\n")) as unknown };
          data = [];
          size = 0;
          event = "message";
        } else if (line.startsWith("event:")) {
          event = line.slice(6).trim();
        } else if (line.startsWith("data:")) {
          const value = line.slice(5).replace(/^ /, "");
          size += value.length;
          if (size > 256_000) throw new Error("A streamed event exceeded its size limit.");
          data.push(value);
        }
        newline = buffer.indexOf("\n");
      }
      if (size + buffer.length > 256_000) throw new Error("A streamed event exceeded its size limit.");
    }
    if (decoder.decode() || buffer.length || data.length) throw new Error("The response ended before its last event was complete.");
  } finally {
    if (!reachedEnd) await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}
