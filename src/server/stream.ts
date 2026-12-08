type Emit = (event: string, data: object) => void;

export function createEventStream(
  task: (stream: { emit: Emit; signal: AbortSignal }) => Promise<void>,
  parentSignal?: AbortSignal,
) {
  const encoder = new TextEncoder();
  const abort = new AbortController();
  const signal = parentSignal ? AbortSignal.any([parentSignal, abort.signal]) : abort.signal;
  let cleanup: (() => void) | undefined;

  return new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (chunk: string) => {
        if (!signal.aborted) controller.enqueue(encoder.encode(chunk));
      };
      const emit: Emit = (event, data) => send("event: " + event + "\ndata: " + JSON.stringify(data) + "\n\n");
      const heartbeat = setInterval(() => send(": waiting\n\n"), 5_000);
      const close = () => {
        clearInterval(heartbeat);
        signal.removeEventListener("abort", close);
        if (!cleanup) return;
        cleanup = undefined;
        controller.close();
      };
      cleanup = close;
      if (signal.aborted) { close(); return; }
      signal.addEventListener("abort", close, { once: true });

      void Promise.resolve().then(() => task({ emit, signal })).catch(() => {
        emit("failure", { message: "The assistant could not verify an answer. Try again in a moment." });
        emit("done", {});
      }).finally(close);
    },
    cancel() {
      cleanup = undefined;
      abort.abort();
    },
  });
}
