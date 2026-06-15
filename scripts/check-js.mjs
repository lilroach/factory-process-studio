import { readdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const IGNORED = new Set([".git", ".superpowers", ".od-skills", "node_modules"]);

async function findJavaScriptFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    if (IGNORED.has(entry.name)) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) files.push(...await findJavaScriptFiles(path));
    else if (entry.isFile() && /\.(?:js|mjs)$/.test(entry.name)) files.push(path);
  }
  return files;
}

function check(path) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, ["--check", path], { stdio: "inherit" });
    child.on("error", reject);
    child.on("exit", (code) => code === 0
      ? resolvePromise()
      : reject(new Error(`node --check failed for ${path}`)));
  });
}

const files = await findJavaScriptFiles(process.cwd());
for (const file of files) await check(file);
console.log(`Checked ${files.length} JavaScript files.`);
