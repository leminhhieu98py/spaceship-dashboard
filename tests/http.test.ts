import { test } from "node:test";
import assert from "node:assert/strict";
import { readJson, RequestError, trustedOrigin, validateBrowserRequest } from "../src/server/http";

test("browser POST requires matching configured origin", () => {
  const req = (origin: string | undefined) => new Request("https://app.example/api/agent", {
    method: "POST", headers: origin ? { origin } : undefined,
  });
  assert.ok(trustedOrigin(req("https://app.example"), "https://app.example"));
  assert.ok(!trustedOrigin(req("https://other.example"), "https://app.example"));
  assert.ok(!trustedOrigin(req(undefined), "https://app.example"));
  assert.throws(() => validateBrowserRequest(req("https://other.example"), "https://app.example"), RequestError);
});

test("oversized and malformed request bodies return a bounded error", async () => {
  const req = (body: string) => new Request("https://app.example/api/datasets/preview", {
    method: "POST", body, headers: { "content-type": "application/json" },
  });
  await assert.rejects(readJson(req(JSON.stringify("1234567")), 7), (error) => error instanceof RequestError && error.status === 413);
  await assert.rejects(readJson(req("{broken"), 200), (error) => error instanceof RequestError && error.status === 400);
  assert.deepEqual(await readJson(req('{"a":1}'), 200), { a: 1 });
});

test("a framework-normalized loopback URL still honors the exact incoming loopback host", () => {
  const req = new Request("http://localhost:8080/api/agent", {
    method: "POST", headers: { host: "127.0.0.1:8080", origin: "http://127.0.0.1:8080" },
  });
  assert.ok(trustedOrigin(req));
  assert.ok(!trustedOrigin(req, "http://localhost:8080"));
  const external = new Request("https://app.example/api/agent", { headers: { host: "other.example", origin: "https://other.example" } });
  assert.ok(!trustedOrigin(external));
});
