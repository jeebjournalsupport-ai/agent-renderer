#!/usr/bin/env node
/**
 * gh-film.mjs — chunked film builder for GitHub Actions matrix rendering.
 *
 *   node gh-film.mjs meta   <target> --out meta.json
 *   node gh-film.mjs chunk  <target> --index i --count N --duration D --out chunk_i.mp4 [--fps 30] [--aspect 16:9]
 *   node gh-film.mjs concat <chunksDir> --out silent.mp4
 *   node gh-film.mjs audio  <target> --video silent.mp4 --out final.mp4 [--meta meta.json] [--no-voice]
 *
 * <target> is a style id (e.g. lemmino-noir-dossier) or a path to a project index.html inside this repo.
 * Chunks are deterministic frame ranges: frame f_global = floor(i*F/N) .. floor((i+1)*F/N)-1,
 * rendered via the engine's own renderExplainer(startTime, duration).
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { startStaticServer, REPO_ROOT } from "./core/render/server.mjs";
import { launchHeadlessBrowser, resolveTargetUrl } from "./core/render/browser.mjs";
import { renderExplainer } from "./core/render/render-video.mjs";

const argv = process.argv.slice(2);
const mode = argv[0];
function arg(name, def = null) {
  const i = argv.indexOf("--" + name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : def;
}
function flag(name) { return argv.includes("--" + name); }
const target = argv[1];

async function readMeta() {
  const resolved = resolveTargetUrl(target, "", REPO_ROOT);
  const srv = await startStaticServer({ rootDir: REPO_ROOT, extraMount: resolved.extraMount });
  const browser = await launchHeadlessBrowser();
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    await page.goto(`${srv.baseUrl}${resolved.urlPath}?aspect=16:9&capture=1`, { waitUntil: "networkidle", timeout: 30000 });
    await page.waitForFunction(() => window.READY === true, null, { timeout: 30000 });
    const meta = await page.evaluate(() => ({
      ...(window.EXPLAINER_META || {}),
      duration: window.DUR || (window.EXPLAINER_META && window.EXPLAINER_META.duration) || 12,
      events: window.EV || (window.EXPLAINER_META && window.EXPLAINER_META.events) || [],
    }));
    await context.close();
    return meta;
  } finally {
    await browser.close();
    await srv.close();
  }
}

async function doMeta() {
  const meta = await readMeta();
  const out = arg("out");
  if (out) fs.writeFileSync(out, JSON.stringify(meta, null, 1));
  console.log(JSON.stringify({ duration: meta.duration, id: meta.id || null, title: meta.title || null, bgm: meta.bgm || null, hasNarration: Boolean(meta.narration) }));
}

async function doChunk() {
  const index = parseInt(arg("index"), 10);
  const count = parseInt(arg("count"), 10);
  const fps = parseInt(arg("fps", "30"), 10);
  const aspect = arg("aspect", "16:9");
  const out = arg("out");
  const duration = Number(arg("duration", null));
  if (!out || !Number.isFinite(index) || !Number.isFinite(count) || !Number.isFinite(duration)) {
    throw new Error("chunk needs --index --count --duration --out");
  }
  const totalFrames = Math.round(duration * fps);
  const f0 = Math.floor((index * totalFrames) / count);
  const f1 = Math.floor(((index + 1) * totalFrames) / count);
  const frames = Math.max(0, f1 - f0);
  if (frames === 0) throw new Error(`chunk ${index}: no frames`);
  const startTime = f0 / fps;
  const chunkDur = frames / fps;
  const t0 = Date.now();
  await renderExplainer({ target, aspect, fps, duration: chunkDur, startTime, outMp4: out });
  console.log(JSON.stringify({ chunk: index, frames, startTime, chunkDur, out, seconds: Math.round((Date.now() - t0) / 1000) }));
}

function doConcat() {
  const dir = target;
  const out = arg("out");
  const files = fs.readdirSync(dir).filter(f => /^chunk_.*\.mp4$/.test(f))
    .sort((a, b) => parseInt(a.replace(/\D+/g, ""), 10) - parseInt(b.replace(/\D+/g, ""), 10));
  if (!files.length) throw new Error(`no chunk_*.mp4 in ${dir}`);
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  const list = path.join(dir, "concat.txt");
  fs.writeFileSync(list, files.map(f => `file '${path.resolve(dir, f)}'`).join("\n") + "\n");
  execFileSync("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", list, "-c", "copy", "-movflags", "+faststart", out], { stdio: "inherit" });
  console.log(JSON.stringify({ concat: files.length, out }));
}

function doAudio() {
  const out = arg("out");
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  const video = arg("video");
  const py = process.env.PYTHON || "python3";
  const noVoice = flag("no-voice");
  const metaPath = arg("meta");
  // meta must be available as JSON (chunk job saves meta.json artifact; or pass --meta)
  const meta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
  const dur = Number(meta.duration) || 12;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "ghfilm-audio-"));
  let voiceWav = null;
  if (!noVoice && meta.narration && meta.narration.length) {
    voiceWav = path.join(work, "voice.wav");
    const srt = path.join(work, "captions.srt");
    const timed = typeof meta.narration !== "string";
    const args = [path.join(REPO_ROOT, "core/audio/tts_align.py")];
    if (timed) {
      const linesPath = path.join(work, "lines.json");
      fs.writeFileSync(linesPath, JSON.stringify(meta.narration));
      args.push("--lines-file", linesPath, "--film-duration", String(dur));
    } else {
      args.push("--text", meta.narration, "--srt-offset", "0.25");
    }
    args.push("--lang", meta.lang || "en", "--out-wav", voiceWav, "--out-srt", srt);
    execFileSync(py, args, { stdio: "inherit" });
    if (fs.existsSync(srt) && out) fs.copyFileSync(srt, out.replace(/\.mp4$/i, ".srt"));
  }
  const mixWav = path.join(work, "mix.wav");
  const eventsPath = path.join(work, "events.json");
  fs.writeFileSync(eventsPath, JSON.stringify(meta.events || []));
  const mixArgs = [path.join(REPO_ROOT, "core/audio/mix_master.py"), "--duration", String(dur),
    "--bgm", meta.bgm || "editorial_pulse", "--events-json", eventsPath, "--out", mixWav];
  if (voiceWav) mixArgs.push("--voice", voiceWav, "--voice-offset", timedOffset(meta));
  execFileSync(py, mixArgs, { stdio: "inherit" });
  execFileSync("ffmpeg", ["-y", "-i", video, "-i", mixWav, "-c:v", "copy", "-c:a", "aac", "-b:a", "192k", "-shortest", "-movflags", "+faststart", out], { stdio: "inherit" });
  console.log(JSON.stringify({ out, audio: "ok", voice: Boolean(voiceWav) }));
}
function timedOffset(meta) { return typeof meta.narration === "string" ? 0.25 : 0; }

if (mode === "meta") await doMeta();
else if (mode === "chunk") await doChunk();
else if (mode === "concat") doConcat();
else if (mode === "audio") doAudio();
else { console.error("usage: gh-film.mjs meta|chunk|concat|audio ..."); process.exit(2); }
