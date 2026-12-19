import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { posix } from "node:path";

const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
  encoding: "utf8",
}).split("\0").filter((path) => path && existsSync(path));
const documents = files.filter((path) => path.endsWith(".md"));
const read = (path) => readFileSync(path, "utf8").replaceAll("\r\n", "\n");
const issues = [];
let references = 0;

for (const path of documents) {
  const body = read(path).replace(/^```[^\n]*\n[\s\S]*?^```[ \t]*$/gm, "");
  for (const [, href] of body.matchAll(/\[[^\]\n]*\]\(([^()\s]+)\)/g)) {
    if (/^(?:[a-z][a-z\d+.-]*:|#|\/\/)/i.test(href)) continue;
    const target = posix.join(posix.dirname(path), decodeURIComponent(href.split(/[?#]/)[0]));
    references++;
    if (!existsSync(target)) issues.push(`${path} references missing path ${target}`);
  }
}

const index = read("docs/README.md");
const adrRows = index.split("\n").filter((line) => line.includes("](adr/"));
if (!adrRows.length || !index.includes(adrRows.join("\n")) || !adrRows.every((row) => row.startsWith("| "))) {
  issues.push("Keep ADR links together in the docs/README.md table.");
}

for (const path of [".github/workflows/ci-e2e.yml", "scripts/release/candidate-images.mjs"]) {
  if (/scripts\.set_test_registration[^\n]*--enabled\b/.test(read(path))) {
    issues.push(`${path} enables reader registration contrary to the blog policy.`);
  }
}

const inventory = new Map();
for (const path of files) {
  if (/^plans\/\d{4}-/.test(path)) continue;
  const dir = posix.dirname(path);
  if (!inventory.has(dir)) inventory.set(dir, []);
  inventory.get(dir).push(posix.basename(path));
}
const listing = [...inventory.keys()].sort()
  .map((dir) => `${dir} :: ${inventory.get(dir).sort().join(", ")}`).join("\n");
if (process.argv.includes("--print-inventory")) {
  process.stdout.write(listing);
} else {
  if (!read("docs/architecture/project-structure.md").includes("```text\n" + listing + "\n```")) {
    issues.push("Update the project structure using node scripts/ci/check-blog-documents.mjs --print-inventory.");
  }
  if (issues.length) throw new Error(issues.join("\n"));
  console.log(`Verified ${documents.length} Markdown files, ${references} local links, ${files.length} project files and registration policy.`);
}
