// Fails when any file under src/ calls console.*. Logs may leak names, notes,
// keys, tokens or envelopes (see SECURITY.md). Back-stop for the ESLint rule.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const hits = [];
const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p);
    else if (/\.(ts|tsx|js|jsx|mjs)$/.test(name)) {
      readFileSync(p, "utf8")
        .split("\n")
        .forEach((line, i) => {
          if (/\bconsole\s*\./.test(line)) hits.push(`${p}:${i + 1}`);
        });
    }
  }
};
walk("src");
if (hits.length > 0) {
  process.stderr.write(`console.* is forbidden in src:\n${hits.join("\n")}\n`);
  process.exit(1);
}
