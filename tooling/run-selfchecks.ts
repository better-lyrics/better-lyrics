import { spawn } from "node:child_process";
import { availableParallelism } from "node:os";
import { parseArgs } from "node:util";
import { readdirSync } from "fs";
import { dirname, join, relative } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(__dirname, "..");
const selfcheckDirs = [join(repoRoot, "src"), join(repoRoot, "tooling")];

const files = selfcheckDirs
  .flatMap(dir =>
    readdirSync(dir, { recursive: true, encoding: "utf8" })
      .filter(entry => entry.endsWith(".selfcheck.ts"))
      .map(entry => join(dir, entry))
  )
  .sort();

const { values, positionals: filters } = parseArgs({
  options: { jobs: { type: "string", short: "j" } },
  allowPositionals: true,
});
const jobs = Number(values.jobs ?? Math.min(4, availableParallelism()));
if (!Number.isSafeInteger(jobs) || jobs < 1) throw new Error("--jobs requires a positive integer");
const paths = files.map(file => relative(repoRoot, file).replaceAll("\\", "/"));
for (const filter of filters) {
  if (!paths.some(path => path.includes(filter))) throw new Error(`No self-check matches ${filter}`);
}
const selected = paths.filter(path => !filters.length || filters.some(filter => path.includes(filter)));
if (!selected.length) throw new Error("No self-checks found");

let next = 0;
let failed = 0;
async function worker() {
  while (next < selected.length) {
    const file = selected[next++];
    const child = spawn(process.execPath, ["--import", "tsx", file], {
      cwd: repoRoot,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    const collect = (chunk: string) => {
      output += chunk;
    };
    child.stdout.setEncoding("utf8").on("data", collect);
    child.stderr.setEncoding("utf8").on("data", collect);
    const code = await new Promise<number | null>((resolve, reject) => {
      child.once("error", reject);
      child.once("close", resolve);
    });
    if (code !== 0) {
      failed++;
      console.error(`Self-check failed: ${file}\n${output}`);
    } else console.log(`ok  ${file}`);
  }
}
Promise.all(Array.from({ length: Math.min(jobs, selected.length) }, worker)).then(() => {
  console.log(`${selected.length - failed}/${selected.length} self-check(s) passed`);
  if (failed) process.exitCode = 1;
});
