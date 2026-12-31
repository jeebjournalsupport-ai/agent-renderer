// Grab preview frames at given times: node preview-frames.mjs <abs-index.html> <outDir> <t1,t2,...>
import fs from "node:fs";
import path from "node:path";
import { startStaticServer, REPO_ROOT } from "./core/render/server.mjs";
import { resolveTargetUrl, launchHeadlessBrowser } from "./core/render/browser.mjs";

const [target, outDir, tlist] = process.argv.slice(2);
const times = (tlist || "1,5,9").split(",").map(Number);
fs.mkdirSync(outDir, { recursive: true });
const resolved = resolveTargetUrl(target, "", REPO_ROOT);
const srv = await startStaticServer({ rootDir: REPO_ROOT, extraMount: resolved.extraMount });
const browser = await launchHeadlessBrowser();
try {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
  const page = await ctx.newPage();
  await page.goto(`${srv.baseUrl}${resolved.urlPath}?aspect=16:9&capture=1`, { waitUntil: "networkidle" });
  await page.waitForFunction(() => window.READY === true && typeof window.seekTo === "function", null, { timeout: 30000 });
  for (const t of times) {
    await page.evaluate((s) => window.seekTo(s), t);
    const buf = await page.screenshot({ type: "jpeg", quality: 90 });
    const f = path.join(outDir, `t${String(t).replace(".", "_")}.jpg`);
    fs.writeFileSync(f, buf);
    console.log(f);
  }
  await ctx.close();
} finally {
  await browser.close();
  await srv.close();
}
