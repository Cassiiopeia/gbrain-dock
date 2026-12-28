// Stand-in model server (the Ollama endpoints gbrain-dock and gbrain use).
// The cases switch the answers off to see what a stopped model does.
export const chat = { isDown: false };
/** Milliseconds each embedding request waits: a slow computer, so that a case can stop in the middle. */
export const embedding = { delay: 0 };
function vector(text: string, size: number): number[] {
  const seed = new Bun.CryptoHasher("sha256").update(text).digest();
  const raw = Array.from({ length: size }, (_, i) => (seed[i % 32] - 127) / 128 + Math.sin(i) / 50);
  const norm = Math.hypot(...raw);
  return raw.map((x) => x / norm);
}
export const model = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const names = ["embeddinggemma:latest", "bge-m3:latest", "fake-llm:latest"];
    if (path === "/api/tags") return Response.json({ models: names.map((name) => ({ name, model: name })) });
    if (path === "/api/version") return Response.json({ version: "0.0-fake" });
    if (path === "/v1/models") return Response.json({ object: "list", data: names.map((id) => ({ id })) });
    if (request.method !== "POST") return Response.json({ ok: true });
    const body = (await request.json().catch(() => ({}))) as { model?: string; input?: string | string[]; prompt?: string; dimensions?: number; stream?: boolean };
    if (path.includes("embed")) {
      if (embedding.delay) await Bun.sleep(embedding.delay);
      const input = body.input ?? body.prompt ?? "";
      const vectors = (Array.isArray(input) ? input : [input]).map((text) => vector(String(text), body.dimensions ?? (body.model?.startsWith("bge-m3") ? 1024 : 768)));
      if (path.startsWith("/api/")) return Response.json({ model: body.model, embeddings: vectors });
      return Response.json({ object: "list", model: body.model, usage: { prompt_tokens: 1, total_tokens: 1 }, data: vectors.map((values, index) => ({ object: "embedding", index, embedding: values })) });
    }
    if (path.includes("chat")) {
      if (chat.isDown) return Response.json({ error: "model is down" }, { status: 500 });
      const message = { role: "assistant", content: "## Summary\nStand-in summary.\n\n## Done\n- checked\n\n## Decisions\n- none\n\n## Next\n- none\n" };
      return Response.json({ id: "x", object: "chat.completion", created: 0, model: body.model, message, choices: [{ index: 0, message, finish_reason: "stop" }] });
    }
    return Response.json({ error: "unknown" }, { status: 404 });
  },
});
