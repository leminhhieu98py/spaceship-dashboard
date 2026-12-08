export type RequestFailure = Error & { body?: Record<string, unknown> };

export async function post<T>(url: string, body: object, signal?: AbortSignal) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  const result = await response.json();
  if (!response.ok) {
    const error: RequestFailure = new Error(result.error ?? "The request could not be completed.");
    error.body = result;
    throw error;
  }
  return result as T;
}
