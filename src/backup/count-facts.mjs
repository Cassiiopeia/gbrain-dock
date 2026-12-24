// Runs under gbrain's own bun: prints how many fact rows the built-in brain holds. recall cannot say this: it answers
// with at most its limit and leaves out facts without an event date.
// argv: <gbrain src folder>

import { join } from "node:path";

const [sourceFolder] = process.argv.slice(2);
const load = (path) => import(join(sourceFolder, path));
const { loadConfig, toEngineConfig } = await load("core/config.ts");
const { createEngine } = await load("core/engine-factory.ts");

const config = toEngineConfig(loadConfig());
const engine = await createEngine(config);
await engine.connect(config);

try {
  const [{ n }] = await engine.executeRaw("SELECT count(*)::int AS n FROM facts");
  console.log(JSON.stringify({ facts: n }));
} finally {
  await engine.disconnect();
}
