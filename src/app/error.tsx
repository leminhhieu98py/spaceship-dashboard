"use client";

export default function ErrorPage({ reset }: { reset: () => void }) {
  return (
    <main className="error-page">
      <section className="surface">
        <h1>Workspace unavailable</h1>
        <p>The configured snapshot could not be opened. Try again in a moment.</p>
        <button className="primary" onClick={reset}>Try again</button>
      </section>
    </main>
  );
}
