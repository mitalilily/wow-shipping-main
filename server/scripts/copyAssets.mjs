/**
 * Copy src/assets → dist/assets after `tsc`.
 *
 * tsc only emits .js, so the brand logo used by HTML emails (and served at
 * /assets/logo.png) never reached dist/. Deployments that ship only the build
 * output therefore had no logo file to embed, and emails silently degraded to
 * the plain initial badge. Copying it here keeps `node dist/index.js`
 * self-contained.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const serverRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const src = path.join(serverRoot, "src", "assets");
const dest = path.join(serverRoot, "dist", "assets");

if (!fs.existsSync(src)) {
  console.warn(`[copyAssets] no src/assets directory at ${src} — nothing to copy`);
  process.exit(0);
}

fs.mkdirSync(dest, { recursive: true });
// Skip *.bak.* leftovers — /assets is public, and a previous brand's logo has
// no business being reachable from the deployed API.
fs.cpSync(src, dest, {
  recursive: true,
  filter: (srcPath) => !/\.bak(\.|$)/.test(path.basename(srcPath)),
});

console.log(`[copyAssets] ${src} → ${dest}`);
const migrationsSource = path.join(serverRoot, 'src', 'db', 'migrations');
const migrationsTarget = path.join(serverRoot, 'dist', 'db', 'migrations');
fs.mkdirSync(migrationsTarget, { recursive:true });
for (const filename of fs.readdirSync(migrationsSource).filter(name=>name.endsWith('.sql'))) {
  fs.copyFileSync(path.join(migrationsSource,filename),path.join(migrationsTarget,filename));
}
