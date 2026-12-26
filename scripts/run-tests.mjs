import { build } from "esbuild";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";

const testsDir = resolve("tests");
const testFiles = readdirSync(testsDir)
  .filter((name) => name.endsWith(".test.ts"))
  .sort()
  .map((name) => join(testsDir, name));

if (testFiles.length === 0) {
  console.error("No test files found in tests/.");
  process.exit(1);
}

const outDir = mkdtempSync(join(tmpdir(), "vault-agent-hub-tests-"));
let failed = false;

try {
  await build({
    entryPoints: testFiles,
    outdir: outDir,
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node20",
    outExtension: { ".js": ".mjs" },
  });

  const compiledFiles = readdirSync(outDir)
    .filter((name) => name.endsWith(".mjs"))
    .sort()
    .map((name) => join(outDir, name));

  await new Promise((resolveRun, rejectRun) => {
    const stream = run({ files: compiledFiles });
    stream.on("test:fail", () => {
      failed = true;
    });
    stream.on("error", rejectRun);
    stream.on("end", resolveRun);
    stream.compose(new spec()).pipe(process.stdout);
  });
} finally {
  rmSync(outDir, { recursive: true, force: true });
}

if (failed) {
  process.exit(1);
}
