import { readFile } from "node:fs/promises";
import { compare } from "./src/replay.mjs";

const args = process.argv.slice(2);
const flags = new Set(args.filter((arg) => arg.startsWith("--")));
const paths = args.filter((arg) => !arg.startsWith("--"));
if (paths.length !== 3 || [...flags].some((f) => !["--json", "--check"].includes(f))) {
  console.error("Usage: node cli.mjs FIXTURE BASELINE CANDIDATE [--json] [--check]");
  process.exitCode = 2;
} else {
  try {
    const [file, baseline, candidate] = paths;
    const result = compare(JSON.parse(await readFile(file, "utf8")), baseline, candidate);
    if (flags.has("--json")) {
      console.log(JSON.stringify(result, null, 2));
    } else {
      for (const run of [result.before, result.after]) {
        console.log(run.policy + ": " + run.tokens + "/" + run.budget + " input tokens");
      }
      for (let i = 0; i < result.before.probes.length; i++) {
        const before = result.before.probes[i];
        const after = result.after.probes[i];
        console.log(before.id + ": " + before.status + " -> " + after.status);
      }
    }
    if (flags.has("--check") && result.changes.some((item) => item.regression)) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
  }
}
