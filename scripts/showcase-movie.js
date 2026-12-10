/**
 * Record named showcase scenes at glance or tour and write one mp4.
 * Clip order is the movie order. The site must already be running: npm run serve
 *
 * node scripts/showcase-movie.js --mode tour --gap 2 --out showcase/movies/tour.mp4 languages backup
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { sceneById, scenes } from '../showcase/registry.js';

const BASE = process.env.SHOWCASE_URL || 'http://127.0.0.1:4173';
const MODES = new Set(['glance', 'tour']);

function usage() {
  const ids = scenes.map((scene) => scene.id).join(', ');
  return [
    'Usage: node scripts/showcase-movie.js --mode glance|tour [--gap <seconds>] --out <file.mp4> <clip> [clip...]',
    `Clips: ${ids}`,
  ].join('\n');
}

export function parseArgs(argv) {
  let mode = '';
  let out = '';
  let gap = 0;
  const clips = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--') continue;
    if (arg === '--mode') {
      mode = (argv[++i] || '').toLowerCase();
      continue;
    }
    if (arg === '--gap') {
      gap = Number(argv[++i]);
      continue;
    }
    if (arg === '--out') {
      out = argv[++i] || '';
      continue;
    }
    if (arg.startsWith('--')) throw new Error(`Unknown option ${arg}\n${usage()}`);
    clips.push(arg);
  }
  if (!Number.isFinite(gap) || gap < 0) {
    throw new Error(`--gap must be a number of seconds, 0 or more.\n${usage()}`);
  }
  if (!MODES.has(mode)) throw new Error(`Mode must be glance or tour.\n${usage()}`);
  if (!out) throw new Error(`Pass --out with an .mp4 path.\n${usage()}`);
  if (!out.toLowerCase().endsWith('.mp4')) {
    throw new Error(`The movie file must be an .mp4 path.\n${usage()}`);
  }
  if (!clips.length) throw new Error(`Name at least one clip.\n${usage()}`);
  const seen = new Set();
  for (const id of clips) {
    if (!sceneById(id)) throw new Error(`Unknown clip "${id}".\n${usage()}`);
    if (seen.has(id)) throw new Error(`Clip "${id}" is listed more than once.`);
    seen.add(id);
  }
  return { mode, out: path.resolve(out), clips, gap };
}

function sceneUrl(id, mode) {
  const scene = sceneById(id);
  const url = new URL(scene.start, BASE);
  url.searchParams.set('showcase', '1');
  url.searchParams.set('scene', id);
  url.searchParams.set('detail', mode);
  return url.href;
}

async function recordClip(browser, id, mode, dir) {
  const take = fs.mkdtempSync(path.join(dir, `.${id}-`));
  const context = await browser.newContext({
    viewport: { width: 1280, height: 800 },
    recordVideo: { dir: take, size: { width: 1280, height: 800 } },
    acceptDownloads: true,
  });
  const page = await context.newPage();
  console.log(`Recording ${id} (${mode})`);
  await page.goto(sceneUrl(id, mode), { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(
    () => document.documentElement.dataset.showcase === 'done'
      || document.documentElement.dataset.showcase === 'error',
    null,
    { timeout: 180000 }
  );
  const failed = await page.evaluate(() => window.__showcaseError || '');
  const video = page.video();
  await context.close();
  const recorded = video ? await video.path() : '';
  const dest = path.join(dir, `${id}.webm`);
  if (recorded) fs.copyFileSync(recorded, dest);
  fs.rmSync(take, { recursive: true, force: true });
  if (failed) throw new Error(`${id}: ${failed}`);
  if (!fs.existsSync(dest)) throw new Error(`${id}: recording was empty`);
  return dest;
}

function ffmpeg(args) {
  const result = spawnSync('ffmpeg', args, { stdio: 'inherit' });
  if (result.error) throw new Error('ffmpeg is required to build the movie.');
  if (result.status) throw new Error(`ffmpeg exited ${result.status}`);
}

function gapClip(dir, seconds) {
  const file = path.join(dir, 'gap.mp4');
  ffmpeg([
    '-y',
    '-f', 'lavfi',
    '-i', `color=c=black:s=1280x800:r=25:d=${seconds}`,
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-an',
    file,
  ]);
  return file;
}

export function writeMovie(files, out, gapSeconds) {
  const dir = path.dirname(files[0]);
  const sequence = [];
  const pause = gapSeconds > 0 && files.length > 1 ? gapClip(dir, gapSeconds) : '';
  files.forEach((file, index) => {
    if (index > 0 && pause) sequence.push(pause);
    sequence.push(file);
  });
  const inputs = sequence.flatMap((file) => ['-i', file]);
  const pads = sequence.map((_, index) => `[${index}:v]`).join('');
  ffmpeg([
    '-y',
    ...inputs,
    '-filter_complex', `${pads}concat=n=${sequence.length}:v=1:a=0[v]`,
    '-map', '[v]',
    '-c:v', 'libx264',
    '-pix_fmt', 'yuv420p',
    '-an',
    '-movflags', '+faststart',
    out,
  ]);
}

async function main() {
  const { mode, out, clips, gap } = parseArgs(process.argv.slice(2));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'showcase-movie-'));
  fs.mkdirSync(path.dirname(out), { recursive: true });
  let browser;
  try {
    browser = await chromium.launch({ headless: true, channel: 'chrome' });
    const files = [];
    for (const id of clips) {
      files.push(await recordClip(browser, id, mode, dir));
    }
    writeMovie(files, out, gap);
    console.log(`Wrote ${out}`);
  } finally {
    if (browser) await browser.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
