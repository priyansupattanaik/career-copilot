import { readFile, readdir } from "node:fs/promises";
import { join, relative } from "node:path";

const root = process.cwd();
const violations = [];

async function walk(directory, boundary) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (["node_modules", ".next", ".venv", "__pycache__", ".data"].includes(entry.name)) continue;
    const filePath = join(directory, entry.name);
    if (entry.isDirectory()) {
      await walk(filePath, boundary);
      continue;
    }
    if (!/[.](ts|tsx|js|mjs|py)$/.test(entry.name)) continue;
    const rel = relative(root, filePath).replaceAll("\\", "/");
    const text = await readFile(filePath, "utf8");

    if (boundary === "frontend") {
      if (/(?:from|import)\s*["'`]([^"'`]*(?:backend|\\.py)[^"'`]*)["'`]/m.test(text)) {
        violations.push(`${rel} imports backend source`);
      }
      if (
        rel !== "frontend/src/shared/config/env.ts" &&
        !rel.includes("__tests__") &&
        /\bimport\.meta\.env\b/.test(text)
      ) {
        violations.push(`${rel} reads import.meta.env directly (use @/shared/config/env)`);
      }
      if (
        /^frontend\/src\/features\/[^/]+\/components\//.test(rel) &&
        /\bfetch\s*\(/.test(text)
      ) {
        violations.push(`${rel} calls raw fetch() inside a UI component (extract to feature api/ + hooks/)`);
      }
    }

    if (boundary === "backend") {
      if (/(?:from|import)\s+["']([^"']*\.(?:ts|tsx)|frontend)["']/m.test(text)) {
        violations.push(`${rel} imports frontend source`);
      }
      if (
        rel !== "backend/app/core/config.py" &&
        /\bos\.(?:getenv\s*\(|environ\.get\s*\(|environ\s*\[)/.test(text)
      ) {
        violations.push(`${rel} reads os.getenv/os.environ directly (use app.core.config.get_settings)`);
      }
    }
  }
}

await walk(join(root, "frontend", "src"), "frontend");
await walk(join(root, "backend", "app"), "backend");
if (violations.length) {
  console.error("Architecture boundary verification failed:");
  for (const violation of violations) console.error(`- ${violation}`);
  process.exit(1);
}
console.log("Architecture boundary verification passed (cross-boundary, env isolation, and UI-fetch separation).");
