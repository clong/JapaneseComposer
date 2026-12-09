import * as THREE from 'three';
import { VISEMES } from './tutor-avatar-model.js';

const MOUTH_SHAPES = VISEMES.map((name) => `viseme_${name}`);
const clamp = THREE.MathUtils.clamp;
const lerp = THREE.MathUtils.lerp;
const ease = (value) => { const t = clamp(value, 0, 1); return t * t * (3 - 2 * t); };
const abortedLoad = () => new DOMException('Character loading was cancelled.', 'AbortError');

// Second-order spring-damper physics for organic Live2D secondary motion
// (ear lag, tail wag, breathing bounce, hops, head turn, camera parallax).
class Spring {
  constructor(initial = 0, stiffness = 130, damping = 14) {
    this.value = initial;
    this.velocity = 0;
    this.stiffness = stiffness;
    this.damping = damping;
  }
  step(target, dt) {
    if (dt <= 0) { this.value = target; this.velocity = 0; return this.value; }
    const steps = dt > 0.025 ? 2 : 1;
    const h = dt / steps;
    for (let i = 0; i < steps; i++) {
      const accel = (target - this.value) * this.stiffness - this.velocity * this.damping;
      this.velocity += accel * h;
      this.value += this.velocity * h;
    }
    return this.value;
  }
  impulse(v) { this.velocity += v; }
  reset(v = 0) { this.value = v; this.velocity = 0; }
}

function disposeObjects(roots) {
  const geometries = new Set(), materials = new Set(), textures = new Set();
  for (const root of roots) root?.traverse((object) => {
    if (object.geometry) geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      if (!material) continue;
      materials.add(material);
      if (material.uniforms) {
        for (const u of Object.values(material.uniforms)) {
          if (u?.value?.isTexture) textures.add(u.value);
        }
      }
      for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
    }
  });
  for (const texture of textures) { texture.source?.data?.close?.(); texture.dispose(); }
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
}

async function fetchImageTexture(url, signal, { srgb = true } = {}) {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`Character visual asset failed (${response.status}).`);
  const blob = await response.blob();
  if (signal?.aborted) throw abortedLoad();
  const bitmap = await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  if (signal?.aborted) { bitmap.close(); throw abortedLoad(); }
  const texture = new THREE.Texture(bitmap);
  texture.flipY = false;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.needsUpdate = true;
  return texture;
}

// ============================================================================
// PROCEDURAL SPRITE TEXTURES (Sakura Petals, Electric Lightning Sparks, Bokeh)
// ============================================================================
function createSakuraPetalTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.translate(32, 32);
  const grad = ctx.createRadialGradient(-4, -6, 2, 0, 2, 26);
  grad.addColorStop(0, 'rgba(255, 244, 247, 0.96)');
  grad.addColorStop(0.55, 'rgba(255, 206, 220, 0.92)');
  grad.addColorStop(1, 'rgba(244, 168, 192, 0.78)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.moveTo(0, 22);
  ctx.bezierCurveTo(-18, 12, -20, -12, -5, -21);
  ctx.lineTo(0, -14);
  ctx.lineTo(5, -21);
  ctx.bezierCurveTo(20, -12, 18, 12, 0, 22);
  ctx.closePath();
  ctx.fill();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createElectricSparkTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.24, 'rgba(255, 246, 178, 0.96)');
  grad.addColorStop(0.56, 'rgba(255, 208, 52, 0.42)');
  grad.addColorStop(1, 'rgba(255, 188, 24, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  // Crisp electric 4-point star + zigzag core
  ctx.save();
  ctx.translate(32, 32);
  ctx.fillStyle = 'rgba(255, 255, 245, 0.98)';
  for (let i = 0; i < 2; i++) {
    ctx.rotate(Math.PI / 2);
    ctx.beginPath();
    ctx.ellipse(0, 0, 2.2, 20, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createLightningBoltTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  ctx.shadowColor = '#ffd83d';
  ctx.shadowBlur = 12;
  ctx.strokeStyle = '#fffbe0';
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(12, 50);
  ctx.lineTo(28, 34);
  ctx.lineTo(22, 28);
  ctx.lineTo(42, 14);
  ctx.lineTo(52, 10);
  ctx.stroke();
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGlowMoteTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d');
  const grad = ctx.createRadialGradient(32, 32, 1, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255, 252, 232, 0.96)');
  grad.addColorStop(0.42, 'rgba(255, 224, 134, 0.45)');
  grad.addColorStop(1, 'rgba(255, 208, 96, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 64);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

// ============================================================================
// LIVE2D 2.5D CUSTOM GLSL SHADERS
// ============================================================================

// Background Kyoto Shoji Room Shader: smooth Day <-> Night crossfade +
// animated diagonal morning sunbeams (Day) & cozy flickering paper lantern glow (Night)!
const BG_VERTEX_SHADER = `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const BG_FRAGMENT_SHADER = `
  uniform sampler2D uDayMap;
  uniform sampler2D uNightMap;
  uniform float uDarkMix;
  uniform float uTime;
  uniform float uEnergy;
  uniform vec3 uMoodTint;
  uniform float uMoodStrength;
  varying vec2 vUv;

  void main() {
    vec4 dayCol = texture2D(uDayMap, vUv);
    vec4 nightCol = texture2D(uNightMap, vUv);
    vec3 col = mix(dayCol.rgb, nightCol.rgb, uDarkMix);

    // Subtle animated warm morning sunbeams drifting through shoji screens (Day mode)
    float diag = vUv.x * 0.72 + vUv.y * 0.68;
    float ray1 = smoothstep(0.45, 0.92, sin(diag * 7.5 + uTime * 0.28) * 0.5 + 0.5);
    float ray2 = smoothstep(0.55, 0.95, sin(diag * 13.0 - uTime * 0.18 + 1.4) * 0.5 + 0.5);
    float windowMask = smoothstep(0.22, 0.78, vUv.y) * smoothstep(0.05, 0.45, vUv.x);
    col += vec3(1.0, 0.95, 0.78) * (ray1 * 0.045 + ray2 * 0.025) * windowMask * (1.0 - uDarkMix);

    // Cozy warm breathing paper-lantern glow on the far left tatami (Night mode)
    float lanternDist = length((vUv - vec2(0.08, 0.36)) * vec2(1.1, 1.5));
    float flicker = 0.92 + 0.08 * sin(uTime * 3.1) * sin(uTime * 1.7 + 0.6);
    float lanternHalo = exp(-lanternDist * lanternDist * 4.5) * flicker;
    col += vec3(1.0, 0.68, 0.24) * lanternHalo * 0.14 * uDarkMix;

    // Gentle mood aura glow behind Pikachu center
    float centerGlow = exp(-length((vUv - vec2(0.5, 0.46)) * vec2(1.2, 1.0)) * 2.4);
    col += uMoodTint * centerGlow * (uMoodStrength * (0.08 + uEnergy * 0.12));

    // Soft vignette for studio portrait framing
    float vig = smoothstep(0.95, 0.28, length((vUv - 0.5) * vec2(1.05, 0.95)));
    col *= mix(0.86, 1.02, vig);

    gl_FragColor = vec4(col, 1.0);
  }
`;

// Grounded Tatami Shadow + Audio-Reactive Luminous Ripple Ring Shader
const FLOOR_AURA_FRAGMENT = `
  uniform float uTime;
  uniform float uEnergy;
  uniform float uOpacity;
  uniform float uJump;
  uniform float uDarkMix;
  uniform vec3 uColor;
  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;

    // Grounded soft contact shadow under Pikachu's feet (scales & softens during hop!)
    float sScale = 1.0 + uJump * 0.45;
    float shadowR = length(p * vec2(1.45 * sScale, 2.6 * sScale));
    float shadow = exp(-shadowR * shadowR * 2.2) * (0.42 + uDarkMix * 0.16) * (1.0 - uJump * 0.45);

    // Concentric audio-reactive expanding soundwave rings on the tatami mat
    float ring1R = fract(uTime * 0.45) * 0.66 + 0.26;
    float ring2R = fract(uTime * 0.45 + 0.5) * 0.66 + 0.26;
    float w = 0.042 + uEnergy * 0.028;
    float r1 = exp(-pow((r - ring1R) / w, 2.0)) * (1.0 - smoothstep(0.64, 0.96, ring1R));
    float r2 = exp(-pow((r - ring2R) / w, 2.0)) * (1.0 - smoothstep(0.64, 0.96, ring2R));
    float steady = exp(-pow((r - (0.50 + uEnergy * 0.09)) / 0.044, 2.0)) * 0.34;
    float auraAlpha = (steady + (r1 + r2) * (0.38 + uEnergy * 0.68)) * uOpacity * smoothstep(1.0, 0.78, r);

    vec3 shadowCol = mix(vec3(0.24, 0.18, 0.10), vec3(0.04, 0.05, 0.08), uDarkMix);
    vec3 outCol = mix(shadowCol, uColor, clamp(auraAlpha / max(0.001, shadow + auraAlpha), 0.0, 1.0));
    float outAlpha = clamp(shadow + auraAlpha * 0.64, 0.0, 0.82);
    gl_FragColor = vec4(outCol, outAlpha);
  }
`;

// Articulated Back Lightning Tail Vertex + Fragment Shader
const TAIL_VERTEX_SHADER = `
  uniform float uTailWag;
  uniform float uTailLift;
  uniform float uBodyX;
  uniform float uBodyY;
  uniform float uBodyLean;
  uniform float uBreath;
  uniform float uSquash;
  uniform float uHeadYaw;
  varying vec2 vUv;

  void main() {
    vUv = uv;
    // Image top-down normalized coordinates: (0,0) top-left -> (1,1) bottom-right
    vec2 img = vec2(uv.x, 1.0 - uv.y);
    vec3 pos = position;

    // Pivot cleanly around tail root behind right hip (img x=0.68, y=0.66)
    vec2 rootImg = vec2(0.68, 0.66);
    vec2 rel = img - rootImg;
    float dist = length(rel);
    float flex = smoothstep(0.02, 0.34, dist);

    // Smooth elastic whip rotation around tail root
    float ang = uTailWag * (0.45 + 0.55 * flex) + uTailLift * 0.35 * flex;
    float ca = cos(ang), sa = sin(ang);
    vec2 rotRel = vec2(rel.x * ca - rel.y * sa, rel.x * sa + rel.y * ca);
    vec2 deltaImg = rotRel - rel;

    // Convert img UV delta to plane world units (plane width = 1.5, height = 2.0)
    pos.x += deltaImg.x * 1.50;
    pos.y -= deltaImg.y * 2.00;

    // Subtle 2.5D depth parallax opposite to head turn (sits behind torso!)
    pos.x -= uHeadYaw * 0.055 * (0.5 + 0.5 * flex);

    // Follow grounded body sway, breathing & hop squash/stretch cleanly!
    float groundY = -0.696; // matches Pikachu feet bottom at img y=0.848
    float h = max(0.0, pos.y - groundY);
    pos.x += uBodyLean * h * 0.16 + uBodyX;
    pos.y = groundY + h * (1.0 + uBreath * 0.35 + uSquash) + uBodyY;
    pos.x *= (1.0 - uSquash * 0.42);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const TAIL_FRAGMENT_SHADER = `
  uniform sampler2D uTailMap;
  uniform float uDarkMix;
  uniform float uPortraitMode;
  varying vec2 vUv;

  void main() {
    vec4 tex = texture2D(uTailMap, vUv);
    if (tex.a < 0.01) discard;
    vec3 col = tex.rgb;

    if (uPortraitMode < 0.5) {
      // Harmonize tail with Moonlit Night Kyoto lighting (subtle cool-indigo edge shading)
      vec3 nightTint = mix(vec3(0.86, 0.84, 0.92), vec3(0.76, 0.80, 0.95), smoothstep(0.65, 0.92, vUv.x));
      col = mix(col, col * nightTint, uDarkMix * 0.72);
    }
    gl_FragColor = vec4(col, tex.a);
  }
`;

// Hero Live2D Pikachu Body + Head + Ears + Seamless Multi-Expression & Lip-Sync Shader!
const HERO_VERTEX_SHADER = `
  uniform float uBreath;
  uniform float uBodyX;
  uniform float uBodyY;
  uniform float uBodyLean;
  uniform float uSquash;
  uniform float uHeadYaw;
  uniform float uHeadPitch;
  uniform float uHeadRoll;
  uniform float uEarL;
  uniform float uEarR;
  uniform float uEarPerk;
  uniform float uPawLift;
  uniform float uJawOpen;
  varying vec2 vUv;
  varying vec2 vImg;

  void main() {
    vUv = uv;
    // Image top-down coords: x in [0,1] left->right, y in [0,1] top->bottom
    vec2 img = vec2(uv.x, 1.0 - uv.y);
    vImg = img;
    vec3 pos = position;

    // 1. Soft anatomical region weights (smooth & zero-seam!)
    float headMask = smoothstep(0.62, 0.48, img.y);
    float faceCenterMask = exp(-dot((img - vec2(0.50, 0.455)) / vec2(0.18, 0.13), (img - vec2(0.50, 0.455)) / vec2(0.18, 0.13)));
    float torsoMask = smoothstep(0.84, 0.68, img.y) * smoothstep(0.45, 0.60, img.y);

    // Left Ear (rooted at 0.36, 0.34 -> tip at 0.18, 0.17)
    vec2 earLRoot = vec2(0.365, 0.345);
    vec2 earLRel = img - earLRoot;
    float earLMask = smoothstep(0.41, 0.33, img.x) * smoothstep(0.37, 0.30, img.y);
    float earLFlex = clamp(length(earLRel) / 0.24, 0.0, 1.0);

    // Right Ear (rooted at 0.635, 0.345 -> tip at 0.82, 0.17)
    vec2 earRRoot = vec2(0.635, 0.345);
    vec2 earRRel = img - earRRoot;
    float earRMask = smoothstep(0.59, 0.67, img.x) * smoothstep(0.37, 0.30, img.y);
    float earRFlex = clamp(length(earRRel) / 0.24, 0.0, 1.0);

    // 2. Smooth quadratic ear bend + attentive listening perk!
    if (earLMask > 0.001) {
      float ang = (uEarL + uEarPerk * 0.14) * earLFlex * earLMask;
      float ca = cos(ang), sa = sin(ang);
      vec2 rot = vec2(earLRel.x * ca - earLRel.y * sa, earLRel.x * sa + earLRel.y * ca);
      vec2 d = (rot - earLRel);
      pos.x += d.x * 1.50;
      pos.y -= d.y * 2.00;
      // 2.5D head-turn ear parallax (ears shift slightly opposite to face turn!)
      pos.x -= uHeadYaw * 0.032 * earLFlex * earLMask;
    }
    if (earRMask > 0.001) {
      float ang = (uEarR - uEarPerk * 0.14) * earRFlex * earRMask;
      float ca = cos(ang), sa = sin(ang);
      vec2 rot = vec2(earRRel.x * ca - earRRel.y * sa, earRRel.x * sa + earRRel.y * ca);
      vec2 d = (rot - earRRel);
      pos.x += d.x * 1.50;
      pos.y -= d.y * 2.00;
      pos.x -= uHeadYaw * 0.032 * earRFlex * earRMask;
    }

    // 3. Organic Live2D 2.5D Head Roll, Pitch & Volumetric Turn around neck pivot (0.50, 0.56)
    vec2 neckPivot = vec2(0.50, 0.565);
    vec2 headRel = img - neckPivot;
    float rollAng = uHeadRoll * headMask;
    float cr = cos(rollAng), sr = sin(rollAng);
    vec2 headRot = vec2(headRel.x * cr - headRel.y * sr, headRel.x * sr + headRel.y * cr);
    vec2 headDelta = headRot - headRel;
    pos.x += headDelta.x * 1.50;
    pos.y -= headDelta.y * 2.00;

    // 2.5D perspective face shift (inner face shifts more than outer skull = authentic 3D turn!)
    pos.x += uHeadYaw * (0.040 * headMask + 0.056 * faceCenterMask);
    pos.y += uHeadPitch * (0.032 * headMask + 0.048 * faceCenterMask);

    // Subtle elastic jaw/cheek bounce synced to speech articulation!
    float jawMask = exp(-dot((img - vec2(0.50, 0.545)) / vec2(0.11, 0.055), (img - vec2(0.50, 0.545)) / vec2(0.11, 0.055)));
    pos.y -= uJawOpen * 0.014 * jawMask;

    // Subtle expressive chest & paw buoyancy on greetings/gestures!
    float pawMask = exp(-dot((img - vec2(0.50, 0.68)) / vec2(0.18, 0.10), (img - vec2(0.50, 0.68)) / vec2(0.18, 0.10)));
    pos.y += uPawLift * 0.034 * pawMask;

    // 4. Organic Ribcage Breathing (expands torso softly while feet remain planted!)
    pos.x += (img.x - 0.50) * uBreath * 0.065 * torsoMask;
    pos.y += uBreath * 0.018 * smoothstep(0.84, 0.55, img.y);

    // 5. Grounded Sway + Elastic Squash-and-Stretch Hop (anchored cleanly at Pikachu's feet!)
    float groundY = -0.696;
    float h = max(0.0, pos.y - groundY);
    pos.x += uBodyLean * h * 0.16 + uBodyX;
    pos.y = groundY + h * (1.0 + uSquash) + uBodyY;
    pos.x *= (1.0 - uSquash * 0.42);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const HERO_FRAGMENT_SHADER = `
  uniform sampler2D uBodyMap;
  uniform sampler2D uFacesMap;
  uniform float uBlink;
  uniform float uHappyEyes;
  uniform float uVisemeAA;
  uniform float uVisemeO;
  uniform float uVisemeE;
  uniform float uHappyMouth;
  uniform vec2 uGaze;
  uniform float uCheekGlow;
  uniform float uDarkMix;
  uniform float uPortraitMode;
  uniform float uTime;
  varying vec2 vUv;
  varying vec2 vImg;

  // Face atlas bounding box in base image top-down UV coordinates
  const vec2 FACE_ORIGIN = vec2(0.3102, 0.3698);
  const vec2 FACE_SIZE   = vec2(0.3796, 0.2101);

  // Sample tile (col in 0..2, row in 0..1 where row 0 is top row of atlas)
  vec3 sampleFaceTile(vec2 localFace, float col, float row) {
    // Clamp slightly inside tile padding to avoid neighbor bilinear bleed
    vec2 f = clamp(localFace, vec2(0.008), vec2(0.992));
    float u = (col + f.x) / 3.0;
    // WebGL flipY=true -> v=1 is top of image, v=0 is bottom
    float v = 1.0 - ((row + f.y) / 2.0);
    return texture2D(uFacesMap, vec2(u, v)).rgb;
  }

  float ellipseMask(vec2 p, vec2 center, vec2 radii, float feather) {
    float d = length((p - center) / radii);
    return 1.0 - smoothstep(1.0 - feather, 1.0 + feather, d);
  }

  void main() {
    vec4 base = texture2D(uBodyMap, vUv);
    if (base.a < 0.01) discard;
    vec3 col = base.rgb;

    // 1. Subtle 2.5D cursor-tracking eye gaze shift (moves glossy iris/catchlight inside dark eyes!)
    float eyeLInner = ellipseMask(vImg, vec2(0.3976, 0.4306), vec2(0.032, 0.025), 0.35);
    float eyeRInner = ellipseMask(vImg, vec2(0.6013, 0.4306), vec2(0.032, 0.025), 0.35);
    float eyeInner = max(eyeLInner, eyeRInner);
    if (eyeInner > 0.01 && uBlink < 0.85 && uHappyEyes < 0.85) {
      vec2 gazeOffset = vec2(-uGaze.x * 0.010, uGaze.y * 0.007);
      vec3 gazed = texture2D(uBodyMap, vUv + gazeOffset).rgb;
      col = mix(col, gazed, eyeInner * 0.85);
    }

    // 2. Seamless Pixel-Locked Facial Expression & Lip-Sync Atlas Blending!
    vec2 localFace = (vImg - FACE_ORIGIN) / FACE_SIZE;
    if (localFace.x > 0.0 && localFace.x < 1.0 && localFace.y > 0.0 && localFace.y < 1.0) {
      // Eye regions (centered on measured left & right eye ellipses)
      float eyeLMask = ellipseMask(vImg, vec2(0.3976, 0.4306), vec2(0.056, 0.044), 0.32);
      float eyeRMask = ellipseMask(vImg, vec2(0.6013, 0.4306), vec2(0.056, 0.044), 0.32);
      float eyeMask = max(eyeLMask, eyeRMask);

      if (eyeMask > 0.002) {
        if (uHappyEyes > 0.005) {
          vec3 happyCol = sampleFaceTile(localFace, 2.0, 0.0); // tile 2 = happy "^ ^"
          col = mix(col, happyCol, eyeMask * clamp(uHappyEyes, 0.0, 1.0));
        } else if (uBlink > 0.005) {
          vec3 blinkCol = sampleFaceTile(localFace, 1.0, 0.0); // tile 1 = closed blink
          col = mix(col, blinkCol, eyeMask * clamp(uBlink, 0.0, 1.0));
        }
      }

      // Mouth region (centered cleanly below tiny dark nose at y=0.464 -> mouth y=0.48..0.56)
      float mouthMask = ellipseMask(vImg, vec2(0.502, 0.522), vec2(0.095, 0.054), 0.30)
                      * smoothstep(0.470, 0.486, vImg.y);
      if (mouthMask > 0.002) {
        float wAA = uVisemeAA;
        float wO  = uVisemeO;
        float wE  = uVisemeE;
        float speechSum = wAA + wO + wE;

        if (speechSum > 0.01) {
          // Subtle continuous vertical jaw-stretch inside the mouth patch for silky-smooth vowel transitions
          vec2 mouthUV = localFace;
          float openAmp = clamp(speechSum, 0.0, 1.0);
          float mouthCenterY = (0.505 - FACE_ORIGIN.y) / FACE_SIZE.y;
          mouthUV.y = mouthCenterY + (localFace.y - mouthCenterY) / (0.86 + 0.16 * openAmp);

          vec3 colAA = sampleFaceTile(mouthUV, 0.0, 1.0); // tile 3 = mouth_aa
          vec3 colO  = sampleFaceTile(mouthUV, 1.0, 1.0); // tile 4 = mouth_O
          vec3 colE  = sampleFaceTile(mouthUV, 2.0, 1.0); // tile 5 = mouth_E

          vec3 speechCol = (colAA * wAA + colO * wO + colE * wE) / max(0.0001, speechSum);
          col = mix(col, speechCol, mouthMask * smoothstep(0.02, 0.32, openAmp));
        } else if (uHappyMouth > 0.01) {
          vec3 joyMouth = sampleFaceTile(localFace, 2.0, 0.0); // joyful beaming smile
          col = mix(col, joyMouth, mouthMask * clamp(uHappyMouth, 0.0, 1.0));
        }
      }
    }

    // 3. Dynamic Real-Time Electric Cheek Glow (warm golden-scarlet bloom on both rosy cheeks!)
    float cheekL = ellipseMask(vImg, vec2(0.342, 0.496), vec2(0.052, 0.048), 0.65);
    float cheekR = ellipseMask(vImg, vec2(0.658, 0.496), vec2(0.052, 0.048), 0.65);
    float cheekPulse = max(cheekL, cheekR) * uCheekGlow;
    col += vec3(1.0, 0.56, 0.18) * cheekPulse * 0.42;

    // 4. Environmental Kyoto Lighting Integration (skipped in pure transparent portrait export!)
    if (uPortraitMode < 0.5) {
      // Daylight sunlit morning rim on upper-left silhouette + warm tatami floor bounce
      float leftRim = smoothstep(0.56, 0.24, vImg.x) * smoothstep(0.66, 0.22, vImg.y);
      float dayGlow = leftRim * 0.055 * (1.0 - uDarkMix);
      col += vec3(1.0, 0.96, 0.80) * dayGlow;

      // Dark Mode ("Evening Kyoto Lantern"): warm golden andon lantern light from left +
      // serene cool moonlit indigo shadow on right so Pikachu belongs 100% inside the room!
      float lanternSide = smoothstep(0.68, 0.26, vImg.x) * smoothstep(0.20, 0.72, vImg.y);
      float moonSide = smoothstep(0.46, 0.78, vImg.x);
      float flicker = 0.94 + 0.06 * sin(uTime * 3.1) * sin(uTime * 1.7 + 0.6);
      vec3 nightBalance = mix(vec3(0.95, 0.90, 0.86), vec3(0.76, 0.80, 0.96), moonSide * 0.75);
      col = mix(col, col * nightBalance + vec3(0.22, 0.12, 0.02) * lanternSide * flicker, uDarkMix * 0.78);
    }

    gl_FragColor = vec4(col, base.a);
  }
`;

// The character rig is independent of the conversation's audio graph. Opening
// or replacing this renderer cannot start or stop the audible playback path.
export async function createTutorAvatarRenderer(node, avatar, { sample = () => ({}), onError = () => {}, onInteract = () => {}, signal } = {}) {
  if (signal?.aborted) throw abortedLoad();
  let disposed = false, visible = true, motion = 'auto', expression = 'idle', frameId = null;
  let initializing = true, initializationError = null, rejectInitialization;
  const request = new AbortController();
  let lastFrame = 0, animationClock = 0, gesture = null, frameDuration = 0;
  let fps = 0, fpsCount = 0, fpsSince = performance.now(), measuredFrames = 0, slowFrames = 0;
  let nextBlink = 1.6 + Math.random() * 2.4, blinkStart = -10, blinkDoublePending = false;
  let nextGaze = 1.8, nextEarTwitch = 3.2 + Math.random() * 3.6, earTwitchStart = -10, earTwitchSide = 1;
  let smoothEnergy = 0, prevEnergy = 0, speechNodImpulse = 0;
  let pointerHover = false;
  const pointer = new THREE.Vector2(0, 0);
  const gaze = new THREE.Vector2(), gazeTarget = new THREE.Vector2();
  const weights = Object.fromEntries(MOUTH_SHAPES.map((name) => [name, 0]));

  // Second-order springs for buttery-smooth Live2D secondary animation!
  const springs = {
    headYaw: new Spring(0, 82, 12.5),
    headPitch: new Spring(0, 88, 13),
    headRoll: new Spring(0, 76, 11.5),
    bodyX: new Spring(0, 68, 12),
    bodyY: new Spring(0, 145, 13.5),
    bodyLean: new Spring(0, 72, 12),
    squash: new Spring(0, 165, 14),
    earL: new Spring(0, 120, 9.5),
    earR: new Spring(0, 120, 9.5),
    earPerk: new Spring(0, 95, 12),
    tailWag: new Spring(0, 115, 8.8),
    tailLift: new Spring(0, 90, 11),
    pawLift: new Spring(0, 110, 12),
    happyEyes: new Spring(0, 175, 18),
    happyMouth: new Spring(0, 160, 17),
    cheekGlow: new Spring(0, 85, 12),
    darkMix: new Spring(0, 60, 13),
    auraEnergy: new Spring(0, 68, 11),
    camX: new Spring(0, 45, 10.5),
    camY: new Spring(0, 45, 10.5)
  };
  let prevHeadRoll = 0, prevBodyY = 0;

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(28, 0.8, 0.1, 20);
  camera.position.set(0, 0, 4.15);

  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.domElement.setAttribute('aria-hidden', 'true');
  renderer.domElement.addEventListener('webglcontextlost', lost);
  node.append(renderer.domElement);

  const stageHost = node.parentElement || node;
  let isDarkTheme = document.documentElement.dataset.theme === 'dark';
  springs.darkMix.reset(isDarkTheme ? 1 : 0);

  // Scene references populated after asset loading
  let bgMesh, floorAuraMesh, tailMesh, heroMesh;
  let sparkGroup, moteGroup, thinkGroup;
  const sparks = [], motes = [], thinkOrbs = [];
  const moodColorCurrent = new THREE.Color(0xf0b83a);
  const moodColorTarget = new THREE.Color(0xf0b83a);

  function burstSparks(count = 10, strength = 1.0) {
    if (motion !== 'auto' || !sparks.length) return;
    let spawned = 0;
    // Exact world coordinates of Pikachu's left & right red cheeks on the hero plane (1.5 x 2.0)
    const cheekY = 0.01 + springs.bodyY.value;
    for (const s of sparks) {
      if (s.life > 0) continue;
      const side = spawned % 2 === 0 ? -1 : 1;
      s.life = 0.001;
      s.maxLife = 0.48 + Math.random() * 0.34;
      s.size = (s.isBolt ? 0.18 : 0.13) * (0.8 + Math.random() * 0.5) * (0.85 + 0.25 * strength);
      s.sprite.position.set(
        side * (0.24 + Math.random() * 0.06) + springs.bodyX.value,
        cheekY + (Math.random() - 0.35) * 0.08,
        0.24 + Math.random() * 0.05
      );
      s.vx = side * (0.48 + Math.random() * 0.85) * strength;
      s.vy = (0.35 + Math.random() * 0.92) * strength;
      s.rotSpeed = (Math.random() - 0.5) * 6.0;
      s.sprite.material.rotation = Math.random() * Math.PI * 2;
      s.sprite.visible = true;
      if (++spawned >= count) break;
    }
  }

  function resize() {
    if (disposed) return;
    const width = Math.max(1, node.clientWidth), height = Math.max(1, node.clientHeight);
    const aspect = width / height;
    camera.aspect = aspect;
    // Ensure full-bleed framing of the Kyoto room + centered Pikachu across any viewport aspect
    const fovRad = THREE.MathUtils.degToRad(camera.fov);
    const halfH = Math.tan(fovRad / 2) * 4.15;
    const halfW = halfH * aspect;
    if (bgMesh) {
      // Scale background generously with +12% overscan for smooth parallax without exposing edges!
      const bgAspect = 0.75;
      const distRatio = 6.15 / 4.15;
      const neededH = halfH * 2 * distRatio * 1.14;
      const neededW = halfW * 2 * distRatio * 1.14;
      const scaleH = Math.max(neededH, neededW / bgAspect);
      bgMesh.scale.set(scaleH * bgAspect, scaleH, 1);
    }
    camera.updateProjectionMatrix();
    renderer.setSize(width, height, false);
    if (visible) renderer.render(scene, camera);
  }

  function setTheme() {
    if (disposed) return;
    isDarkTheme = document.documentElement.dataset.theme === 'dark';
    if (visible) renderer.render(scene, camera);
  }

  function onPointerMove(e) {
    if (disposed || motion !== 'auto') return;
    const rect = stageHost.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    pointerHover = true;
    pointer.x = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1);
    pointer.y = clamp(-(((e.clientY - rect.top) / rect.height) * 2 - 1), -1, 1);
  }
  function onPointerLeave() {
    pointerHover = false;
    pointer.set(0, 0);
  }
  function onStageClick(e) {
    if (disposed || !visible) return;
    if (e.target.closest('button, select, a, input')) return;
    if (motion === 'auto') {
      gesture = { kind: 'pet', start: animationClock, duration: 1.3 };
      springs.bodyY.impulse(1.55);
      springs.squash.impulse(-1.45);
      springs.tailWag.impulse(5.5);
      springs.earL.impulse(-3.2);
      springs.earR.impulse(3.2);
      burstSparks(12, 1.05);
    }
    onInteract();
  }
  stageHost.addEventListener('pointermove', onPointerMove);
  stageHost.addEventListener('pointerleave', onPointerLeave);
  stageHost.addEventListener('click', onStageClick);

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(node);
  const themeObserver = new MutationObserver(setTheme);
  themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

  function lost(event) {
    event.preventDefault();
    if (disposed) return;
    const error = new Error('The 3D display needs to be reloaded.');
    if (initializing) { failInitialization(error); return; }
    pause();
    onError(error);
  }
  function failInitialization(error) {
    if (disposed || !initializing) return;
    initializationError = error;
    rejectInitialization?.(error);
    dispose();
  }
  function cancelled() { failInitialization(abortedLoad()); }
  function pause() {
    if (frameId !== null) cancelAnimationFrame(frameId);
    frameId = null; lastFrame = 0;
  }
  function start() {
    if (disposed || !visible || frameId !== null) return;
    lastFrame = 0; fpsSince = performance.now(); fpsCount = 0;
    frameId = requestAnimationFrame(animate);
  }

  function articulate(frame) {
    let maxSpeech = 0;
    for (const name of MOUTH_SHAPES) {
      const w = frame.audible ? clamp(Number(frame.weights?.[name]) || 0, 0, 1) : 0;
      weights[name] = w;
      if (name !== 'viseme_sil' && name !== 'viseme_PP') maxSpeech = Math.max(maxSpeech, w);
    }
    // Map HeadAudio's 15 Japanese visemes cleanly onto our 3 pixel-locked painted mouth shapes!
    const wAA = clamp(weights.viseme_aa + weights.viseme_kk * 0.72 + weights.viseme_TH * 0.60 + weights.viseme_RR * 0.55, 0, 1);
    const wO  = clamp(weights.viseme_O + weights.viseme_U * 0.88 + weights.viseme_CH * 0.65 + weights.viseme_RR * 0.35, 0, 1);
    const wE  = clamp(weights.viseme_E + weights.viseme_I * 0.92 + weights.viseme_SS * 0.55 + weights.viseme_DD * 0.60 + weights.viseme_FF * 0.45 + weights.viseme_nn * 0.45, 0, 1);

    if (heroMesh) {
      const u = heroMesh.material.uniforms;
      u.uVisemeAA.value = frame.audible ? wAA : 0;
      u.uVisemeO.value  = frame.audible ? wO  : 0;
      u.uVisemeE.value  = frame.audible ? wE  : 0;
      u.uJawOpen.value  = frame.audible ? clamp(wAA * 0.95 + wO * 0.68 + wE * 0.48, 0, 1) : 0;
    }
    return frame.audible ? clamp(Math.max(Number(frame.level) || 0, maxSpeech), 0, 1) : 0;
  }

  function pose(now, dt, audible, audioEnergy) {
    if (!heroMesh || !tailMesh || !bgMesh || !floorAuraMesh) return;

    const hostStyle = stageHost ? getComputedStyle(stageHost) : null;
    const isPortraitCapture = Boolean(hostStyle && hostStyle.backgroundColor === 'rgba(0, 0, 0, 0)' && hostStyle.backgroundImage === 'none');
    const darkVal = springs.darkMix.step(isDarkTheme ? 1 : 0, dt);

    // Smooth energy + rising edge detection for natural Japanese speech prosody nods
    smoothEnergy = lerp(smoothEnergy, audioEnergy, 1 - Math.exp(-dt * 16));
    const energyRise = Math.max(0, smoothEnergy - prevEnergy);
    prevEnergy = smoothEnergy;
    if (audible && energyRise > 0.04) speechNodImpulse = Math.min(1, speechNodImpulse + energyRise * 2.1);
    speechNodImpulse *= Math.exp(-dt * 7.5);

    // Organic natural blinking with occasional cute double-blink!
    if (now >= nextBlink) {
      blinkStart = now;
      if (blinkDoublePending) {
        blinkDoublePending = false;
        nextBlink = now + 2.8 + Math.random() * 3.8;
      } else if (Math.random() < 0.22) {
        blinkDoublePending = true;
        nextBlink = now + 0.24;
      } else {
        nextBlink = now + 2.5 + Math.random() * 3.8;
      }
    }
    const blinkTime = now - blinkStart;
    const blink = blinkTime >= 0 && blinkTime < 0.16
      ? Math.sin(Math.PI * blinkTime / 0.16) ** 0.72
      : 0;

    bgMesh.visible = !isPortraitCapture;
    floorAuraMesh.visible = !isPortraitCapture;
    heroMesh.material.uniforms.uPortraitMode.value = isPortraitCapture ? 1 : 0;
    tailMesh.material.uniforms.uPortraitMode.value = isPortraitCapture ? 1 : 0;
    heroMesh.material.uniforms.uDarkMix.value = darkVal;
    tailMesh.material.uniforms.uDarkMix.value = darkVal;
    heroMesh.material.uniforms.uTime.value = now;
    bgMesh.material.uniforms.uDarkMix.value = darkVal;
    bgMesh.material.uniforms.uTime.value = now;

    if (motion !== 'auto') {
      const hu = heroMesh.material.uniforms;
      hu.uBlink.value = blink;
      hu.uHappyEyes.value = 0;
      hu.uHappyMouth.value = 0;
      hu.uGaze.value.set(0, 0);
      hu.uCheekGlow.value = audible ? 0.28 : 0.02;
      hu.uBreath.value = 0; hu.uBodyX.value = 0; hu.uBodyY.value = 0; hu.uBodyLean.value = 0;
      hu.uSquash.value = 0; hu.uHeadYaw.value = 0; hu.uHeadPitch.value = 0; hu.uHeadRoll.value = 0;
      hu.uEarL.value = 0; hu.uEarR.value = 0; hu.uEarPerk.value = 0; hu.uPawLift.value = 0;
      const tu = tailMesh.material.uniforms;
      tu.uTailWag.value = 0; tu.uTailLift.value = 0; tu.uBodyX.value = 0; tu.uBodyY.value = 0;
      tu.uBodyLean.value = 0; tu.uBreath.value = 0; tu.uSquash.value = 0; tu.uHeadYaw.value = 0;
      floorAuraMesh.material.uniforms.uOpacity.value = 0;
      sparkGroup.visible = false;
      moteGroup.visible = false;
      thinkGroup.visible = false;
      camera.position.set(0, 0, 4.15);
      camera.lookAt(0, 0, 0);
      return;
    }

    // Gaze & cursor tracking
    if (pointerHover) {
      gazeTarget.set(pointer.x * 0.95, pointer.y * 0.72);
    } else if (expression === 'preparing') {
      gazeTarget.set(0.45 + Math.sin(now * 0.9) * 0.14, 0.35);
    } else if (now > nextGaze) {
      const contactFocus = Math.random() < (audible || expression === 'listening' ? 0.86 : 0.65);
      gazeTarget.set(
        contactFocus ? 0 : (Math.random() - 0.5) * 0.55,
        contactFocus ? 0 : (Math.random() - 0.5) * 0.35
      );
      nextGaze = now + 1.8 + Math.random() * 2.8;
    }
    gaze.lerp(gazeTarget, 1 - Math.exp(-dt * (pointerHover ? 6.5 : 3.0)));

    // Organic idle breath & calm living presence
    const breath = Math.sin(now * 1.85) * 0.52 + Math.sin(now * 0.82 + 1.1) * 0.20;
    let targetHeadYaw = gaze.x * 0.42 + Math.sin(now * 0.54) * 0.08;
    let targetHeadPitch = gaze.y * 0.36 + Math.sin(now * 1.05 + 0.6) * 0.06;
    let targetHeadRoll = Math.sin(now * 0.68) * 0.032 - gaze.x * 0.035;
    let targetBodyX = Math.sin(now * 0.45) * 0.012;
    let targetBodyY = 0;
    let targetBodyLean = Math.sin(now * 0.64) * 0.032;
    let targetSquash = 0;
    let targetEarL = Math.sin(now * 1.48 + 0.5) * 0.045;
    let targetEarR = Math.sin(now * 1.32 + 1.9) * 0.045;
    let targetEarPerk = 0;
    let targetTailWag = Math.sin(now * 1.65) * 0.11 + Math.sin(now * 0.72) * 0.04;
    let targetTailLift = 0;
    let targetPawLift = 0;
    let targetHappyEyes = 0;
    let targetHappyMouth = 0;
    let targetCheekGlow = 0.04;

    // Playful idle ear twitch!
    if (now >= nextEarTwitch && !gesture) {
      earTwitchStart = now;
      earTwitchSide = Math.random() < 0.5 ? -1 : 1;
      nextEarTwitch = now + 3.2 + Math.random() * 4.4;
    }
    const twitchDt = now - earTwitchStart;
    if (twitchDt >= 0 && twitchDt < 0.34) {
      const flick = Math.sin(twitchDt * Math.PI / 0.17) * Math.exp(-twitchDt * 5.0) * 0.24;
      if (earTwitchSide < 0) targetEarL -= flick;
      else targetEarR += flick;
    }

    // Conversational state choreography
    if (audible) {
      targetHeadPitch -= speechNodImpulse * 0.36 - Math.sin(now * 4.4) * 0.10 * smoothEnergy;
      targetHeadRoll += Math.sin(now * 2.5) * 0.045 * (0.4 + smoothEnergy);
      targetBodyY += smoothEnergy * 0.018;
      targetSquash += smoothEnergy * 0.025;
      targetEarL -= smoothEnergy * 0.09;
      targetEarR += smoothEnergy * 0.09;
      targetTailWag += Math.sin(now * 5.6) * (0.08 + smoothEnergy * 0.14);
      targetPawLift += smoothEnergy * 0.32;
      targetCheekGlow = 0.16 + smoothEnergy * 0.65;
      moodColorTarget.setHex(0xf4bc32);
    } else if (expression === 'listening') {
      targetHeadRoll += 0.055;
      targetHeadPitch += 0.10;
      targetEarPerk = 0.85;
      targetTailLift = 0.25;
      targetTailWag += Math.sin(now * 2.8) * 0.08;
      targetCheekGlow = 0.12;
      moodColorTarget.setHex(0x2ea08a);
    } else if (expression === 'preparing') {
      targetHeadRoll -= 0.095;
      targetHeadYaw += 0.25;
      targetHeadPitch += 0.16;
      targetEarL -= 0.14;
      targetEarR += 0.06;
      targetTailWag += Math.sin(now * 1.1) * 0.05;
      targetCheekGlow = 0.14 + Math.sin(now * 3.5) * 0.06;
      moodColorTarget.setHex(0xe8a428);
    } else if (expression === 'correction') {
      targetHeadRoll -= 0.055;
      targetHeadPitch -= 0.06;
      targetEarL -= 0.12;
      targetEarR += 0.10;
      targetCheekGlow = 0.08;
      moodColorTarget.setHex(0xdc6d4b);
    } else if (expression === 'completion') {
      targetHappyEyes = 1;
      targetHappyMouth = 0.9;
      targetHeadRoll += Math.sin(now * 2.8) * 0.05;
      targetTailWag += Math.sin(now * 7.5) * 0.22;
      targetCheekGlow = 0.45 + Math.sin(now * 5.0) * 0.12;
      moodColorTarget.setHex(0xf2b238);
    } else {
      moodColorTarget.setHex(0xebb33a);
    }

    // Gesture overlays (greeting, invite, explain, acknowledge, success, pet)
    if (gesture) {
      const elapsed = now - gesture.start, duration = gesture.duration;
      if (elapsed >= duration) {
        gesture = null;
      } else {
        const amount = ease(elapsed / 0.20) * (1 - ease((elapsed - duration + 0.28) / 0.28));
        if (gesture.kind === 'greeting') {
          const hop = Math.sin(Math.PI * clamp(elapsed / 0.44, 0, 1));
          targetBodyY += 0.085 * hop;
          targetSquash += 0.055 * Math.sin(Math.PI * 2 * clamp(elapsed / 0.54, 0, 1));
          targetHeadRoll += (0.075 + Math.sin(elapsed * 8.0) * 0.03) * amount;
          targetPawLift += (0.75 + Math.sin(elapsed * 14.0) * 0.22) * amount;
          targetEarL -= 0.12 * amount;
          targetEarR += 0.18 * amount;
          targetTailWag += Math.sin(elapsed * 12.0) * 0.28 * amount;
          targetHappyEyes = Math.max(targetHappyEyes, amount);
          targetHappyMouth = Math.max(targetHappyMouth, audible ? 0 : amount);
          targetCheekGlow = Math.max(targetCheekGlow, 0.58 * amount);
        } else if (gesture.kind === 'invite') {
          targetHeadRoll -= 0.065 * amount;
          targetHeadYaw += 0.18 * amount;
          targetEarPerk = Math.max(targetEarPerk, 0.7 * amount);
          targetPawLift += 0.45 * amount;
        } else if (gesture.kind === 'explain') {
          targetHeadRoll += Math.sin(elapsed * 4.5) * 0.055 * amount;
          targetHeadPitch += Math.sin(elapsed * 5.2) * 0.15 * amount;
          targetPawLift += (0.4 + Math.sin(elapsed * 6.5) * 0.2) * amount;
        } else if (gesture.kind === 'success' || gesture.kind === 'pet') {
          const jumpT = clamp(elapsed / 0.52, 0, 1);
          const hop = Math.sin(Math.PI * jumpT);
          targetBodyY += (gesture.kind === 'success' ? 0.13 : 0.095) * hop;
          targetSquash += (hop > 0.25 ? 0.075 : -0.055) * amount;
          targetHeadRoll += Math.sin(elapsed * 9.5) * 0.08 * amount;
          targetPawLift += (0.95 + Math.sin(elapsed * 14.0) * 0.22) * amount;
          targetEarL -= 0.20 * amount;
          targetEarR += 0.20 * amount;
          targetTailWag += Math.sin(elapsed * 16.0) * 0.34 * amount;
          targetHappyEyes = Math.max(targetHappyEyes, amount);
          targetHappyMouth = Math.max(targetHappyMouth, audible ? 0 : amount);
          targetCheekGlow = Math.max(targetCheekGlow, 0.78 * amount);
        } else if (gesture.kind === 'acknowledge') {
          targetHeadPitch -= 0.35 * Math.sin(elapsed * Math.PI * 2 / duration) * amount;
          targetHappyEyes = Math.max(targetHappyEyes, 0.75 * amount);
        }
      }
    }

    // Step second-order springs + inertial ear/tail coupling!
    const headYaw = springs.headYaw.step(targetHeadYaw, dt);
    const headPitch = springs.headPitch.step(targetHeadPitch, dt);
    const headRoll = springs.headRoll.step(targetHeadRoll, dt);
    const bodyX = springs.bodyX.step(targetBodyX, dt);
    const bodyY = springs.bodyY.step(targetBodyY, dt);
    const bodyLean = springs.bodyLean.step(targetBodyLean, dt);
    const squash = springs.squash.step(targetSquash, dt);

    const headRollVel = dt > 0 ? (headRoll - prevHeadRoll) / dt : 0;
    const bodyYVel = dt > 0 ? (bodyY - prevBodyY) / dt : 0;
    prevHeadRoll = headRoll; prevBodyY = bodyY;

    const earL = springs.earL.step(targetEarL - bodyYVel * 0.42 - headRollVel * 0.35, dt);
    const earR = springs.earR.step(targetEarR + bodyYVel * 0.42 - headRollVel * 0.35, dt);
    const earPerk = springs.earPerk.step(targetEarPerk, dt);
    const tailWag = springs.tailWag.step(targetTailWag + bodyYVel * 0.35, dt);
    const tailLift = springs.tailLift.step(targetTailLift, dt);
    const pawLift = springs.pawLift.step(targetPawLift, dt);
    const happyEyes = springs.happyEyes.step(targetHappyEyes, dt);
    const happyMouth = springs.happyMouth.step(targetHappyMouth, dt);
    const cheekGlow = springs.cheekGlow.step(targetCheekGlow, dt);

    // Push uniforms to Hero Live2D shader
    const hu = heroMesh.material.uniforms;
    hu.uBreath.value = breath;
    hu.uBodyX.value = bodyX;
    hu.uBodyY.value = bodyY;
    hu.uBodyLean.value = bodyLean;
    hu.uSquash.value = squash;
    hu.uHeadYaw.value = headYaw;
    hu.uHeadPitch.value = headPitch;
    hu.uHeadRoll.value = headRoll;
    hu.uEarL.value = earL;
    hu.uEarR.value = earR;
    hu.uEarPerk.value = earPerk;
    hu.uPawLift.value = pawLift;
    hu.uBlink.value = blink;
    hu.uHappyEyes.value = happyEyes;
    hu.uHappyMouth.value = happyMouth;
    hu.uGaze.value.set(gaze.x, gaze.y);
    hu.uCheekGlow.value = cheekGlow;

    // Push uniforms to articulated Lightning Tail shader
    const tu = tailMesh.material.uniforms;
    tu.uTailWag.value = tailWag;
    tu.uTailLift.value = tailLift;
    tu.uBodyX.value = bodyX;
    tu.uBodyY.value = bodyY;
    tu.uBodyLean.value = bodyLean;
    tu.uBreath.value = breath;
    tu.uSquash.value = squash;
    tu.uHeadYaw.value = headYaw;

    // Multi-plane 2.5D Kyoto camera parallax tracking cursor!
    const cx = springs.camX.step(pointerHover ? pointer.x * 0.14 : Math.sin(now * 0.32) * 0.028, dt);
    const cy = springs.camY.step(pointerHover ? pointer.y * 0.08 : Math.sin(now * 0.48) * 0.014, dt);
    camera.position.set(cx, cy, 4.15);
    camera.lookAt(0, -0.02, 0);

    // Update Kyoto mood glow & Tatami audio-reactive ripple ring
    moodColorCurrent.lerp(moodColorTarget, 1 - Math.exp(-dt * 5));
    const targetAura = audible ? 0.35 + smoothEnergy * 0.95
      : expression === 'listening' ? 0.45
      : expression === 'preparing' ? 0.32
      : expression === 'completion' ? 0.58 : 0.0;
    const auraE = springs.auraEnergy.step(targetAura, dt);

    bgMesh.material.uniforms.uEnergy.value = smoothEnergy;
    bgMesh.material.uniforms.uMoodTint.value.copy(moodColorCurrent);
    bgMesh.material.uniforms.uMoodStrength.value = audible || expression !== 'idle' ? 0.85 : 0.18;

    const fu = floorAuraMesh.material.uniforms;
    fu.uTime.value = now;
    fu.uEnergy.value = auraE;
    fu.uOpacity.value = audible || expression !== 'idle' ? 0.92 : 0.0;
    fu.uJump.value = clamp(bodyY / 0.14, 0, 1);
    fu.uDarkMix.value = darkVal;
    fu.uColor.value.copy(moodColorCurrent);

    // Electric cheek sparks & lightning bolts
    sparkGroup.visible = !isPortraitCapture;
    if (sparkGroup.visible) {
      if (audible && smoothEnergy > 0.55 && Math.random() < dt * 4.5) burstSparks(2, 0.58);
      for (const s of sparks) {
        if (s.life <= 0) continue;
        s.life += dt;
        if (s.life >= s.maxLife) { s.life = 0; s.sprite.visible = false; continue; }
        const t = s.life / s.maxLife;
        s.sprite.position.x += s.vx * dt;
        s.sprite.position.y += s.vy * dt;
        s.vx *= Math.exp(-dt * 3.0);
        s.vy -= 1.25 * dt;
        s.sprite.material.rotation += s.rotSpeed * dt;
        const pop = Math.sin(Math.PI * Math.min(1, t * 1.15));
        const sc = s.size * (0.45 + 0.78 * pop);
        s.sprite.scale.set(sc, sc, 1);
        s.sprite.material.opacity = clamp((1 - t) * 1.45, 0, 1);
      }
    }

    // Floating Sakura Petals (Day) / Cozy Golden Lantern Fireflies (Night)
    moteGroup.visible = !isPortraitCapture;
    if (moteGroup.visible) {
      for (const m of motes) {
        const useSakura = darkVal < 0.5 && m.isSakura;
        if (m.sprite.material.map !== (useSakura ? m.sakuraMap : m.glowMap)) {
          m.sprite.material.map = useSakura ? m.sakuraMap : m.glowMap;
          m.sprite.material.needsUpdate = true;
        }
        if (useSakura) {
          // Gentle falling & swaying cherry blossom petals!
          const ySpan = 2.6;
          const yOff = 1.3 - ((m.baseY + now * m.speed * 0.85) % ySpan);
          const xOff = m.baseX + Math.sin(now * 0.95 + m.phase) * 0.24;
          m.sprite.position.set(xOff, yOff, m.baseZ);
          m.sprite.material.rotation = now * m.spin + m.phase;
          const fade = Math.sin(Math.PI * clamp((1.3 - yOff) / ySpan, 0, 1));
          m.sprite.material.color.setHex(0xffd8e4);
          m.sprite.material.opacity = 0.74 * fade;
          m.sprite.scale.set(m.scale * 1.15, m.scale * 1.15, 1);
        } else {
          // Rising sunlit dust motes (Day) or warm golden firefly embers (Night)!
          const ySpan = 2.4;
          const yOff = -1.15 + ((m.baseY + now * m.speed * 0.65) % ySpan);
          const xOff = m.baseX + Math.sin(now * 0.62 + m.phase) * 0.16;
          m.sprite.position.set(xOff, yOff, m.baseZ);
          const fade = Math.sin(Math.PI * clamp((yOff + 1.15) / ySpan, 0, 1));
          const pulse = 0.55 + 0.45 * Math.sin(now * 2.1 + m.phase);
          m.sprite.material.color.setHex(darkVal > 0.5 ? 0xffd570 : 0xfff5d4);
          m.sprite.material.opacity = (darkVal > 0.5 ? 0.62 : 0.44) * fade * pulse;
          m.sprite.scale.set(m.scale, m.scale, 1);
        }
      }
    }

    // Floating thinking orbit sparkles when preparing a response
    thinkGroup.visible = !isPortraitCapture && expression === 'preparing' && !audible;
    if (thinkGroup.visible) {
      for (let i = 0; i < thinkOrbs.length; i++) {
        const o = thinkOrbs[i];
        const ang = now * 2.2 + o.phase;
        o.sprite.visible = true;
        o.sprite.position.set(
          0.34 + Math.cos(ang) * 0.12,
          0.54 + Math.sin(ang * 1.3) * 0.06 + i * 0.04,
          0.30
        );
        const pulse = 0.75 + 0.25 * Math.sin(now * 4.5 + o.phase);
        o.sprite.scale.set(o.size * pulse, o.size * pulse, 1);
        o.sprite.material.opacity = 0.82 * pulse;
      }
    }
  }

  function animate(timestamp) {
    frameId = null;
    if (disposed || !visible) return;
    const deltaMs = lastFrame ? timestamp - lastFrame : 1000 / 60;
    if (deltaMs >= frameDuration - 1) {
      lastFrame = timestamp;
      const dt = Math.min(deltaMs / 1000, 0.05);
      animationClock += dt;
      const frame = sample() || {};
      const energy = articulate(frame);
      pose(animationClock, dt, Boolean(frame.audible), energy);
      renderer.render(scene, camera);
      fpsCount++;
      if (timestamp - fpsSince >= 1000) { fps = Math.round(fpsCount * 1000 / (timestamp - fpsSince)); fpsSince = timestamp; fpsCount = 0; }
      measuredFrames++; if (deltaMs > 26) slowFrames++;
      if (measuredFrames >= 180) {
        if (slowFrames > 100 && renderer.getPixelRatio() > 1) renderer.setPixelRatio(1);
        else if (slowFrames > 100) frameDuration = 1000 / 30;
        measuredFrames = slowFrames = 0;
      }
    }
    frameId = requestAnimationFrame(animate);
  }

  function dispose() {
    if (disposed) return;
    disposed = true; pause(); gesture = null;
    signal?.removeEventListener('abort', cancelled);
    request.abort();
    stageHost.removeEventListener('pointermove', onPointerMove);
    stageHost.removeEventListener('pointerleave', onPointerLeave);
    stageHost.removeEventListener('click', onStageClick);
    resizeObserver.disconnect(); themeObserver.disconnect();
    renderer.domElement.removeEventListener('webglcontextlost', lost);
    disposeObjects([scene]);
    scene.clear();
    renderer.renderLists.dispose(); renderer.dispose(); renderer.forceContextLoss();
    node.remove();
  }

  try {
    const interrupted = new Promise((_, reject) => { rejectInitialization = reject; });
    signal?.addEventListener('abort', cancelled, { once: true });
    if (signal?.aborted) cancelled();

    const modelURL = new URL(avatar.model, document.baseURI);
    const assetBase = new URL('.', modelURL);

    // Fetch avatar.model alongside the compact Live2D WebP textures so aborting or
    // failing the primary character download triggers standard fallback recovery cleanly.
    const loading = Promise.all([
      fetch(modelURL, { signal: request.signal }).then((r) => {
        if (!r.ok) throw new Error(`Character download failed (${r.status}).`);
        return r.arrayBuffer();
      }),
      fetchImageTexture(new URL('pikachu-live-body.webp', assetBase), request.signal),
      fetchImageTexture(new URL('pikachu-live-tail.webp', assetBase), request.signal),
      fetchImageTexture(new URL('pikachu-live-faces.webp', assetBase), request.signal),
      fetchImageTexture(new URL('stage-kyoto-day.webp', assetBase), request.signal),
      fetchImageTexture(new URL('stage-kyoto-night.webp', assetBase), request.signal)
    ]);

    const [, bodyTex, tailTex, facesTex, dayTex, nightTex] = await Promise.race([loading, interrupted]);
    if (disposed || renderer.getContext().isContextLost()) {
      for (const tex of [bodyTex, tailTex, facesTex, dayTex, nightTex]) { tex.source?.data?.close?.(); tex.dispose(); }
      throw initializationError || new Error('The 3D display needs to be reloaded.');
    }

    // 1. Kyoto Shoji Studio Parallax Backplane (Day & Night cross-fade!)
    bgMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1, 1),
      new THREE.ShaderMaterial({
        depthWrite: false,
        uniforms: {
          uDayMap: { value: dayTex },
          uNightMap: { value: nightTex },
          uDarkMix: { value: isDarkTheme ? 1 : 0 },
          uTime: { value: 0 },
          uEnergy: { value: 0 },
          uMoodTint: { value: new THREE.Color(0xf0b83a) },
          uMoodStrength: { value: 0.18 }
        },
        vertexShader: BG_VERTEX_SHADER,
        fragmentShader: BG_FRAGMENT_SHADER
      })
    );
    bgMesh.position.set(0, 0, -2.0);
    scene.add(bgMesh);

    // 2. Grounded Tatami Shadow + Audio-Reactive Floor Aura Ring
    floorAuraMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.55, 0.56),
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          uTime: { value: 0 },
          uEnergy: { value: 0 },
          uOpacity: { value: 0 },
          uJump: { value: 0 },
          uDarkMix: { value: isDarkTheme ? 1 : 0 },
          uColor: { value: new THREE.Color(0xf0b83a) }
        },
        vertexShader: BG_VERTEX_SHADER,
        fragmentShader: FLOOR_AURA_FRAGMENT
      })
    );
    floorAuraMesh.position.set(0, -0.665, -0.35);
    scene.add(floorAuraMesh);

    // 3. Dedicated Back Lightning Tail Layer (slides smoothly behind Pikachu's hip!)
    const tailGeom = new THREE.PlaneGeometry(1.50, 2.00, 32, 40);
    tailMesh = new THREE.Mesh(
      tailGeom,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          uTailMap: { value: tailTex },
          uTailWag: { value: 0 },
          uTailLift: { value: 0 },
          uBodyX: { value: 0 },
          uBodyY: { value: 0 },
          uBodyLean: { value: 0 },
          uBreath: { value: 0 },
          uSquash: { value: 0 },
          uHeadYaw: { value: 0 },
          uDarkMix: { value: isDarkTheme ? 1 : 0 },
          uPortraitMode: { value: 0 }
        },
        vertexShader: TAIL_VERTEX_SHADER,
        fragmentShader: TAIL_FRAGMENT_SHADER
      })
    );
    tailMesh.position.set(-0.04, 0.02, -0.15);
    scene.add(tailMesh);

    // 4. Hero Live2D Articulated Pikachu Mesh (80 x 104 subdivided elastic GPU rig!)
    const heroGeom = new THREE.PlaneGeometry(1.50, 2.00, 80, 104);
    heroMesh = new THREE.Mesh(
      heroGeom,
      new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        uniforms: {
          uBodyMap: { value: bodyTex },
          uFacesMap: { value: facesTex },
          uBreath: { value: 0 },
          uBodyX: { value: 0 },
          uBodyY: { value: 0 },
          uBodyLean: { value: 0 },
          uSquash: { value: 0 },
          uHeadYaw: { value: 0 },
          uHeadPitch: { value: 0 },
          uHeadRoll: { value: 0 },
          uEarL: { value: 0 },
          uEarR: { value: 0 },
          uEarPerk: { value: 0 },
          uPawLift: { value: 0 },
          uJawOpen: { value: 0 },
          uBlink: { value: 0 },
          uHappyEyes: { value: 0 },
          uVisemeAA: { value: 0 },
          uVisemeO: { value: 0 },
          uVisemeE: { value: 0 },
          uHappyMouth: { value: 0 },
          uGaze: { value: new THREE.Vector2(0, 0) },
          uCheekGlow: { value: 0.04 },
          uDarkMix: { value: isDarkTheme ? 1 : 0 },
          uPortraitMode: { value: 0 },
          uTime: { value: 0 }
        },
        vertexShader: HERO_VERTEX_SHADER,
        fragmentShader: HERO_FRAGMENT_SHADER
      })
    );
    heroMesh.position.set(-0.04, 0.02, 0.0);
    scene.add(heroMesh);

    // 5. Electric Cheek Sparks & Mini Lightning Bolts
    const sparkTex = createElectricSparkTexture();
    const boltTex = createLightningBoltTexture();
    sparkGroup = new THREE.Group();
    for (let i = 0; i < 20; i++) {
      const isBolt = i % 3 === 0;
      const mat = new THREE.SpriteMaterial({
        map: isBolt ? boltTex : sparkTex,
        color: isBolt ? 0xfff4a8 : 0xffd54a,
        transparent: true,
        opacity: 0,
        depthWrite: false,
        blending: THREE.AdditiveBlending
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      sparkGroup.add(sprite);
      sparks.push({ sprite, isBolt, life: 0, maxLife: 0.55, vx: 0, vy: 0, size: 0.14, rotSpeed: 0 });
    }
    scene.add(sparkGroup);

    // 6. Layered Sakura Petals (Day) & Cozy Golden Lantern Fireflies (Night)
    const sakuraTex = createSakuraPetalTexture();
    const glowTex = createGlowMoteTexture();
    moteGroup = new THREE.Group();
    for (let i = 0; i < 18; i++) {
      const isSakura = i < 9;
      const isFront = i % 5 === 0;
      const mat = new THREE.SpriteMaterial({
        map: isSakura ? sakuraTex : glowTex,
        color: 0xffe4ec,
        transparent: true,
        opacity: 0,
        depthWrite: false
      });
      const sprite = new THREE.Sprite(mat);
      const seed = (i + 1) * 1.6180339;
      moteGroup.add(sprite);
      motes.push({
        sprite,
        sakuraMap: sakuraTex,
        glowMap: glowTex,
        isSakura,
        baseX: Math.sin(seed * 3.7) * 0.92,
        baseY: ((i * 0.37) % 1) * 2.4,
        baseZ: isFront ? 0.32 : -0.95 - (i % 4) * 0.18,
        speed: 0.16 + (i % 5) * 0.045,
        phase: seed * 2.1,
        spin: (i % 2 === 0 ? 1 : -1) * (0.45 + (i % 4) * 0.25),
        scale: isFront ? 0.095 : 0.055 + (i % 4) * 0.018
      });
    }
    scene.add(moteGroup);

    // 7. Floating Thinking Orbit Sparkles
    thinkGroup = new THREE.Group();
    for (let i = 0; i < 3; i++) {
      const mat = new THREE.SpriteMaterial({
        map: sparkTex,
        color: 0xffdf72,
        transparent: true,
        opacity: 0,
        depthWrite: false
      });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      thinkGroup.add(sprite);
      thinkOrbs.push({ sprite, phase: i * (Math.PI * 2 / 3), size: 0.12 + i * 0.03 });
    }
    scene.add(thinkGroup);

    setTheme(); resize(); articulate({ audible: false }); pose(0, 0, false, 0);
    renderer.render(scene, camera);
    if (renderer.getContext().isContextLost()) throw new Error('The 3D display needs to be reloaded.');
    initializing = false; rejectInitialization = null;
    signal?.removeEventListener('abort', cancelled);
    start();
  } catch (error) { dispose(); throw error; }

  return {
    dispose,
    setVisible(value) {
      if (disposed || visible === Boolean(value)) return;
      visible = Boolean(value); gesture = null; gaze.set(0, 0); gazeTarget.set(0, 0);
      if (visible) {
        nextBlink = animationClock + 1.2 + Math.random();
        const frame = sample() || {}; const energy = articulate(frame);
        pose(animationClock, 0, Boolean(frame.audible), energy);
        resize(); start();
      } else pause();
    },
    setMotion(value) {
      if (disposed || motion === value) return;
      motion = value; gesture = null; gaze.set(0, 0); gazeTarget.set(0, 0);
      for (const [k, s] of Object.entries(springs)) if (k !== 'darkMix') s.reset(0);
    },
    setState(value) { expression = value; },
    gesture(kind) {
      if (disposed || !visible || motion !== 'auto') return;
      const durations = { greeting: 1.65, invite: 1.35, explain: 1.6, success: 1.35, acknowledge: 0.85, pet: 1.30 };
      if (durations[kind]) {
        gesture = { kind, start: animationClock, duration: durations[kind] };
        if (kind === 'greeting') { springs.bodyY.impulse(1.1); burstSparks(8, 0.85); }
        else if (kind === 'success' || kind === 'pet') { springs.bodyY.impulse(1.6); burstSparks(14, 1.15); }
      }
    },
    reset() {
      if (disposed) return;
      gesture = null; articulate({ audible: false });
      for (const [k, s] of Object.entries(springs)) if (k !== 'darkMix') s.reset(0);
      gaze.set(0, 0); gazeTarget.set(0, 0);
      if (!disposed && visible) { pose(animationClock, 0, false, 0); renderer.render(scene, camera); }
    },
    get articulation() { return { ...weights }; },
    captureFrame() { if (disposed) return null; renderer.render(scene, camera); return renderer.domElement; },
    get stats() {
      return {
        fps,
        running: !disposed && visible && frameId !== null,
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        geometries: renderer.info.memory.geometries
      };
    }
  };
}
