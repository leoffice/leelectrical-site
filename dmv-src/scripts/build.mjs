import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

// Static Pages output is already in public/. Stamp a soft-launch version file.
const out = resolve("public");
mkdirSync(out, { recursive: true });
writeFileSync(
  resolve(out, "version.json"),
  JSON.stringify(
    {
      app: "dmv-command-center",
      version: "dmv-v1-soft",
      builtAt: new Date().toISOString(),
      softLaunch: true,
    },
    null,
    2
  )
);
console.log("build ok — public/ ready (dmv-v1-soft)");
