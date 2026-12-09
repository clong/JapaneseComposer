// Compiles the studio-grade Live2D character layers, expression atlas, fallback
// portraits, and Day/Night Kyoto studio backgrounds into optimized WebP assets.
// Usage: node scripts/build-pikachu-live2d-assets.mjs /path/to/source-artwork
import sharp from 'sharp';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = resolve(fileURLToPath(new URL('..', import.meta.url)));
const outDir = resolve(rootDir, 'src/assets/tutor');
const srcArg = process.argv[2];
if (!srcArg) {
  throw new Error('Usage: node scripts/build-pikachu-live2d-assets.mjs /path/to/source-artwork');
}
const srcDir = resolve(srcArg);

const BASE_IMG = resolve(srcDir, 'pikachu_companion_chroma_1796795271452.jpg');
const EXPR_IMGS = {
  neutral:  BASE_IMG,
  blink:    resolve(srcDir, 'pikachu_companion_chroma_blink_1796795326977.jpg'),
  happy:    resolve(srcDir, 'pikachu_companion_happy_chroma_1796795327633.jpg'),
  mouth_aa: resolve(srcDir, 'pikachu_companion_chroma_mouth_open_1796795329567.jpg'),
  mouth_O:  resolve(srcDir, 'pikachu_companion_chroma_mouth_o_1796795331866.jpg'),
  mouth_E:  resolve(srcDir, 'pikachu_companion_mouth_ee_v3_1796795374665.jpg')
};
const DAY_BG = resolve(srcDir, 'kyoto_studio_day_v2_1796795288281.jpg');
const NIGHT_BG = resolve(srcDir, 'kyoto_studio_night_1796795305007.jpg');

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const smoothstep = (e0, e1, x) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

// Load full-resolution base RGB (864 x 1152)
const { data: rgb, info } = await sharp(BASE_IMG).raw().toBuffer({ resolveWithObject: true });
const W = info.width;
const H = info.height;

// Step 1: Precision Chroma-Key Alpha Matting + Spill Suppression (zero green fringe!)
const fullRGBA = Buffer.alloc(W * H * 4);
const bgMask = new Uint8Array(W * H);

// Mark ALL pure chroma-green pixels (including enclosed pockets between body and zigzag tail!)
// Pikachu has zero chroma-green pigments anywhere in its yellow/red/brown/black/white artwork.
const extBg = new Uint8Array(W * H);
for (let p = 0; p < W * H; p++) {
  const r = rgb[p * 3], g = rgb[p * 3 + 1], b = rgb[p * 3 + 2];
  const gExcess = g - Math.max(r, b);
  if (gExcess > 42) extBg[p] = 1;
}

// Compute distance-to-external-background (within 4px band) for clean sub-pixel anti-aliased matting
const nearBg = new Uint8Array(W * H);
for (let y = 1; y < H - 1; y++) {
  for (let x = 1; x < W - 1; x++) {
    const idx = y * W + x;
    if (extBg[idx]) { nearBg[idx] = 1; continue; }
    for (let dy = -3; dy <= 3; dy++) {
      const ny = y + dy;
      if (ny < 0 || ny >= H) continue;
      for (let dx = -3; dx <= 3; dx++) {
        const nx = x + dx;
        if (nx >= 0 && nx < W && extBg[ny * W + nx]) { nearBg[idx] = 2; break; }
      }
      if (nearBg[idx]) break;
    }
  }
}

for (let p = 0; p < W * H; p++) {
  let r = rgb[p * 3], g = rgb[p * 3 + 1], b = rgb[p * 3 + 2];
  const gExcess = g - Math.max(r, b);
  let alpha = 255;

  if (extBg[p]) {
    alpha = 0;
  } else if (nearBg[p] === 2) {
    // Soft anti-aliased edge alpha + aggressive green spill removal!
    const bgAmt = smoothstep(4, 48, gExcess);
    alpha = Math.round((1 - bgAmt) * 255);
    if (gExcess > 0) {
      // Despill green cleanly back toward natural warm yellow/brown edge color
      const maxRB = Math.max(r, b);
      const despilledG = Math.min(g, maxRB * 0.96 + Math.min(r, b) * 0.04);
      const spillK = smoothstep(0, 32, gExcess);
      g = Math.round(g * (1 - spillK) + despilledG * spillK);
      // Slightly un-premultiply residual green tint on translucent fringe pixels
      if (alpha > 10 && alpha < 235) {
        const aFrac = alpha / 255;
        r = clamp(Math.round(r / Math.max(0.55, aFrac * 0.85 + 0.15)), 0, 255);
        g = clamp(Math.round(g * 0.95), 0, 255);
      }
    }
  } else if (gExcess > 14) {
    // Gentle despill on any slightly green-bounced rim pixel near ears/tail
    g = Math.round(Math.max(r, b) + (gExcess - 14) * 0.15);
  }

  fullRGBA[p * 4]     = r;
  fullRGBA[p * 4 + 1] = g;
  fullRGBA[p * 4 + 2] = b;
  fullRGBA[p * 4 + 3] = alpha;
}

// Step 2: Separate Body+Head+Ears from Lightning Tail cleanly using exact left-right body symmetry!
// Find leftmost foreground x for each scanline y in the head/torso zone [0.34*H .. 0.72*H]
const leftEdgeX = new Float32Array(H);
for (let y = 0; y < H; y++) {
  let lx = W * 0.5;
  for (let x = Math.floor(W * 0.15); x < Math.floor(W * 0.5); x++) {
    if (fullRGBA[(y * W + x) * 4 + 3] > 128) { lx = x; break; }
  }
  leftEdgeX[y] = lx;
}
// Smooth leftEdgeX slightly to remove any 1px jitter
const smoothRightBoundary = new Float32Array(H);
for (let y = 0; y < H; y++) {
  let sum = 0, cnt = 0;
  for (let dy = -3; dy <= 3; dy++) {
    const ny = clamp(y + dy, 0, H - 1);
    sum += leftEdgeX[ny]; cnt++;
  }
  // Exact mirrored right boundary of Pikachu's symmetric head & torso!
  smoothRightBoundary[y] = (W - 1) - (sum / cnt);
}

const bodyRGBA = Buffer.from(fullRGBA);
const tailRGBA = Buffer.alloc(W * H * 4);

const tailMinY = Math.floor(H * 0.365);
const tailMaxY = Math.floor(H * 0.702);

for (let y = tailMinY; y <= tailMaxY; y++) {
  const cutX = smoothRightBoundary[y];
  // Check if tail actually exists past the body outline on this scanline
  let hasTailOnRow = false;
  for (let x = Math.floor(cutX + 14); x < W; x++) {
    if (fullRGBA[(y * W + x) * 4 + 3] > 180) { hasTailOnRow = true; break; }
  }
  if (!hasTailOnRow) continue;
  for (let x = Math.floor(cutX + 2); x < W; x++) {
    const idx = (y * W + x) * 4;
    const a = fullRGBA[idx + 3];
    if (x > cutX + 5.5) {
      tailRGBA[idx]     = fullRGBA[idx];
      tailRGBA[idx + 1] = fullRGBA[idx + 1];
      tailRGBA[idx + 2] = fullRGBA[idx + 2];
      tailRGBA[idx + 3] = a;
    }
    const bodyErase = smoothstep(cutX + 1.0, cutX + 4.0, x);
    bodyRGBA[idx + 3] = Math.round(a * (1 - bodyErase));
  }
}

// Extend the tail cleanly inward behind the opaque body ONLY where solid tail connects to the body!
for (let y = tailMinY; y <= tailMaxY; y++) {
  const cutX = Math.floor(smoothRightBoundary[y]);
  let solidRightAtCut = true;
  for (let dx = 7; dx <= 12; dx++) {
    if (tailRGBA[(y * W + Math.min(W - 1, cutX + dx)) * 4 + 3] < 220) { solidRightAtCut = false; break; }
  }
  if (!solidRightAtCut) continue;
  const sIdx = (y * W + Math.min(W - 1, cutX + 9)) * 4;
  for (let dx = -7; dx <= 30; dx++) {
    const tx = cutX - dx;
    if (tx < 0) break;
    const tIdx = (y * W + tx) * 4;
    const fade = smoothstep(30, 18, dx);
    tailRGBA[tIdx]     = tailRGBA[sIdx];
    tailRGBA[tIdx + 1] = tailRGBA[sIdx + 1];
    tailRGBA[tIdx + 2] = tailRGBA[sIdx + 2];
    tailRGBA[tIdx + 3] = Math.max(tailRGBA[tIdx + 3], Math.round(255 * fade));
  }
}

// Export Body Layer (768 x 1024 transparent WebP) & Tail Layer (768 x 1024 aligned transparent WebP)
await sharp(bodyRGBA, { raw: { width: W, height: H, channels: 4 } })
  .resize(768, 1024, { kernel: 'lanczos3' })
  .webp({ quality: 92, alphaQuality: 95 })
  .toFile(resolve(outDir, 'pikachu-live-body.webp'));

await sharp(tailRGBA, { raw: { width: W, height: H, channels: 4 } })
  .resize(768, 1024, { kernel: 'lanczos3' })
  .webp({ quality: 90, alphaQuality: 95 })
  .toFile(resolve(outDir, 'pikachu-live-tail.webp'));

// Export crisp full-silhouette transparent fallback portrait & thumbnail!
await sharp(fullRGBA, { raw: { width: W, height: H, channels: 4 } })
  .resize(768, 1024, { kernel: 'lanczos3' })
  .webp({ quality: 92, alphaQuality: 95 })
  .toFile(resolve(outDir, 'pikachu.webp'));

await sharp(fullRGBA, { raw: { width: W, height: H, channels: 4 } })
  .trim()
  .resize(160, 160, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
  .webp({ quality: 90 })
  .toFile(resolve(outDir, 'pikachu-thumb.webp'));

// Step 3: Build Compact Pixel-Locked 3x2 Face Expression Atlas!
// Face patch normalized bounds in base image: x:[0.31..0.69] (w=0.38), y:[0.37..0.58] (h=0.21)
const faceX = Math.round(W * 0.31);
const faceY = Math.round(H * 0.37);
const faceW = Math.round(W * 0.38);
const faceH = Math.round(H * 0.21);
const tileW = 320;
const tileH = 240;

const tileOrder = ['neutral', 'blink', 'happy', 'mouth_aa', 'mouth_O', 'mouth_E'];
const composites = [];
for (let idx = 0; idx < tileOrder.length; idx++) {
  const key = tileOrder[idx];
  const col = idx % 3;
  const row = Math.floor(idx / 3);
  const resizedBuf = await sharp(EXPR_IMGS[key]).resize(W, H).png().toBuffer();
  const patch = await sharp(resizedBuf)
    .extract({ left: faceX, top: faceY, width: faceW, height: faceH })
    .resize(tileW, tileH, { kernel: 'lanczos3' })
    .png()
    .toBuffer();
  composites.push({ input: patch, left: col * tileW, top: row * tileH });
}

await sharp({
  create: { width: tileW * 3, height: tileH * 2, channels: 3, background: { r: 255, g: 215, b: 60 } }
})
  .composite(composites)
  .webp({ quality: 92 })
  .toFile(resolve(outDir, 'pikachu-live-faces.webp'));

// Step 4: Optimize Day & Night Kyoto Studio Backdrops (768 x 1024 WebP)
await sharp(DAY_BG)
  .resize(768, 1024, { fit: 'cover', kernel: 'lanczos3' })
  .webp({ quality: 88 })
  .toFile(resolve(outDir, 'stage-kyoto-day.webp'));

await sharp(NIGHT_BG)
  .resize(768, 1024, { fit: 'cover', kernel: 'lanczos3' })
  .webp({ quality: 88 })
  .toFile(resolve(outDir, 'stage-kyoto-night.webp'));

console.log('Compiled all Live2D Pikachu + Kyoto studio assets cleanly!');
console.log('Face atlas UV box:', {
  x0: +(faceX / W).toFixed(4),
  y0: +(faceY / H).toFixed(4),
  w:  +(faceW / W).toFixed(4),
  h:  +(faceH / H).toFixed(4)
});
