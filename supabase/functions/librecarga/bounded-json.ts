export async function readBoundedJson(req: Request, limit: number) {
  if (!req.body || Number(req.headers.get("content-length")) > limit || !/^application\/json(?:\s*;|$)/i.test(req.headers.get("content-type") ?? "")) return null;
  let size = 0;
  const bounded = req.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      size += chunk.byteLength;
      if (size > limit) throw new Error("LC_SIZE");
      controller.enqueue(chunk);
    },
  }));
  try {
    const bytes = await new Response(bounded).arrayBuffer();
    const body: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return body !== null && typeof body === "object" && !Array.isArray(body) ? body as Record<string, unknown> : null;
  } catch {
    return null;
  }
}
