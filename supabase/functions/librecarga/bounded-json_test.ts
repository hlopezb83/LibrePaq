import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readBoundedJson } from "./bounded-json.ts";

test("acota evidencia JSON con y sin cabecera de longitud", async () => {
  const headers = { "Content-Type": "application/json" };
  const post = (body: BodyInit, extra: HeadersInit = {}) =>
    new Request("http://127.0.0.1", {
      method: "POST",
      headers: { ...headers, ...extra },
      body,
    });
  assert.deepEqual(await readBoundedJson(post('{"ok":1}'), 8), { ok: 1 });
  assert.deepEqual(await readBoundedJson(post('{"ok":1}'), 7), null);
  assert.deepEqual(await readBoundedJson(post("{}", { "Content-Length": "20" }), 10), null);
  assert.deepEqual(await readBoundedJson(post("{}", { "Content-Type": "text/plain" }), 10), null);
  assert.deepEqual(await readBoundedJson(post("[1]"), 10), null);
  assert.deepEqual(await readBoundedJson(post(new Uint8Array([0xff])), 10), null);
});
