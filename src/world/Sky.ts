import * as THREE from 'three';
import { BALANCE } from '../config/balance';

/**
 * Shared Noon Pacific horizon color (sRGB) matching <fog_fragment>, Sky dome,
 * ocean horizon fade, island fade, cloud fade, and naval wake fog seamlessly.
 */
export const SKY_HORIZON_HEX = 0xb5e2f9;
export const SKY_HORIZON_SRGB = new THREE.Vector3(181 / 255, 226 / 255, 249 / 255);

const SKY_VERTEX_SHADER = /* glsl */ `
  varying vec3 vWorldPos;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const SKY_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uHorizonSrgb;
  uniform float uTime;
  uniform float uCirrusStrength;

  varying vec3 vWorldPos;

  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm3(vec2 p) {
    return vnoise(p) * 0.55 + vnoise(p * 2.13 + 3.7) * 0.30 + vnoise(p * 4.4 + 8.1) * 0.15;
  }

  void main() {
    vec3 dir = normalize(vWorldPos - cameraPosition);
    float y = clamp(dir.y, -0.35, 1.0);

    vec3 zenith = vec3(0.055, 0.275, 0.665);
    vec3 midSky = vec3(0.205, 0.545, 0.885);
    vec3 horizon = uHorizonSrgb;
    vec3 seaTint = vec3(0.05, 0.32, 0.58);

    vec3 col;
    if (y >= 0.0) {
      float t = pow(y, 0.55);
      col = mix(horizon, midSky, smoothstep(0.0, 0.36, t));
      col = mix(col, zenith, smoothstep(0.28, 1.0, t));
      // Soft humid marine horizon band matching tropical noon Pacific
      col = mix(col, vec3(0.81, 0.92, 0.985), exp(-y * 16.0) * 0.34);
      // Faint drifting high-altitude cirrus wisps for upper-sky depth
      if (uCirrusStrength > 0.005 && y > 0.045) {
        vec2 cuv = dir.xz / (y + 0.14) * 1.15 + vec2(uTime * 0.0025, -uTime * 0.0012);
        float c = fbm3(cuv * vec2(1.0, 2.3)) * 0.70 + fbm3(cuv * 2.6 + 4.1) * 0.30;
        float cirrus = smoothstep(0.61, 0.88, c) * smoothstep(0.045, 0.20, y) * (1.0 - smoothstep(0.55, 0.92, y));
        col = mix(col, vec3(0.92, 0.96, 1.0), cirrus * uCirrusStrength);
      }
    } else {
      // Keep horizon color down to y = -0.18 so high-altitude flight shows zero dark band
      col = mix(horizon, seaTint, smoothstep(0.18, 0.34, -y));
    }

    // Crisp noon sun disc + warm Mie forward-scattering aura
    float mu = max(dot(dir, normalize(uSunDir)), 0.0);
    col += vec3(1.0, 0.93, 0.78) * pow(mu, 9.0) * 0.24;
    col += vec3(1.0, 0.96, 0.86) * pow(mu, 110.0) * 0.48;
    col += vec3(1.0, 0.98, 0.93) * smoothstep(0.9986, 0.9996, mu) * 1.05;

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

const CLOUD_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aInstPosRad; // xyz world center, w billboard radius
  attribute vec4 aInstMeta;   // x rot, y tileIdx (0..3), z height01 (0 base..1 crown), w sunBias

  uniform vec3 uSunDir;

  varying vec2 vUv;
  varying float vHeight01;
  varying float vSunBias;
  varying vec2 vSun2D;
  varying float vMuSun;
  varying float vAlphaFade;
  varying float vDist;

  void main() {
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

    float cs = cos(aInstMeta.x);
    float sn = sin(aInstMeta.x);
    vec2 r = vec2(position.x * cs - position.y * sn, position.x * sn + position.y * cs);
    // Wide trade-wind cumulus aspect ratio (flat condensation base, towering dome)
    vec3 wp = aInstPosRad.xyz + (camRight * r.x * 1.24 + camUp * r.y * 0.90) * aInstPosRad.w;

    float ti = floor(aInstMeta.y + 0.5);
    vec2 tile = vec2(mod(ti, 2.0), floor(ti * 0.5));
    vec2 localUv = position.xy * 0.5 + 0.5;
    vUv = (tile + clamp(localUv, 0.015, 0.985)) * 0.5;

    vec3 toCloud = aInstPosRad.xyz - cameraPosition;
    float d = length(toCloud);
    vDist = d;
    vec3 dir = toCloud / max(d, 0.001);
    vec3 L = normalize(uSunDir);
    vMuSun = max(dot(dir, L), 0.0);
    vec2 s2 = vec2(dot(L, camRight), dot(L, camUp));
    vSun2D = length(s2) > 0.05 ? normalize(s2) : vec2(0.0, 1.0);
    vHeight01 = aInstMeta.z;
    vSunBias = aInstMeta.w;
    vAlphaFade = smoothstep(55.0, 190.0, d);

    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

const CLOUD_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D uCloudAtlas;
  uniform vec3 uHorizonSrgb;

  varying vec2 vUv;
  varying float vHeight01;
  varying float vSunBias;
  varying vec2 vSun2D;
  varying float vMuSun;
  varying float vAlphaFade;
  varying float vDist;

  void main() {
    vec4 tex = texture2D(uCloudAtlas, vUv);
    float alpha = tex.a * vAlphaFade;
    if (alpha < 0.02) discard;

    // Smooth baked metaball-billow gradient normal (R/G) + optical thickness (B)
    vec2 n2 = tex.rg * 2.0 - 1.0;
    float density = tex.b;

    // Whole-cluster volumetric gradient + crisp billowing lobe curvature
    float localBump = clamp(0.42 + 0.72 * dot(n2, normalize(vSun2D * 0.68 + vec2(0.0, 0.73))), 0.0, 1.0);
    float clusterLit = pow(clamp(vHeight01 * 0.74 + vSunBias * 0.28 - 0.04, 0.0, 1.0), 1.12);
    float lit = mix(clusterLit, localBump, 0.50);

    // Beer-Lambert powder effect: thin sunlit wisps glow brighter, dense low cores carry azure depth
    float optical = mix(0.25, 1.0, density);
    float selfShadow = mix(1.0, 0.56, (1.0 - vHeight01) * optical);
    float shade = clamp(lit * selfShadow + (1.0 - optical) * 0.10, 0.0, 1.0);

    // Linear HDR Noon Pacific cumulus palette (sky-cerulean underside -> sculpted warm cream crown)
    vec3 shadowAzure = mix(vec3(0.13, 0.29, 0.57), vec3(0.27, 0.48, 0.76), smoothstep(0.0, 0.58, vHeight01));
    vec3 midTint = vec3(0.68, 0.79, 0.91);
    vec3 sunlitCream = vec3(1.58, 1.50, 1.36);

    vec3 col = mix(shadowAzure, midTint, smoothstep(0.06, 0.46, shade));
    col = mix(col, sunlitCream, smoothstep(0.40, 0.88, shade));

    // Delicate Henyey-Greenstein Mie forward-scattering silver lining on backlit rims
    float rim = (1.0 - smoothstep(0.24, 0.86, tex.a)) * smoothstep(0.05, 0.44, tex.a);
    float hg = pow(vMuSun, 4.2);
    col += vec3(1.45, 1.30, 1.02) * hg * (0.20 + 1.05 * rim) * (0.40 + 0.60 * vHeight01);

    float outA = smoothstep(0.02, 0.94, alpha) * 0.95;
    gl_FragColor = vec4(col * 0.96, outA);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    float fog = smoothstep(1600.0, 4600.0, vDist);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uHorizonSrgb, fog * 0.65);
  }
`;

interface CloudPuff {
  x: number;
  y: number;
  z: number;
  r: number;
  rot: number;
  tile: number;
  h01: number;
  sunBias: number;
  distSq: number;
}

interface CloudBlobDef {
  x: number;
  y: number;
  r: number;
  w: number;
}

interface CloudClusterDef {
  x: number;
  y: number;
  z: number;
  s: number;
  n: number;
}

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function hash2(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function vnoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  const ab = a + (b - a) * ux;
  const cd = c + (d - c) * ux;
  return ab + (cd - ab) * uy;
}

function fbm2(x: number, y: number, oct: number): number {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  let norm = 0;
  let cx = x;
  let cy = y;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise2(cx * f, cy * f);
    norm += amp;
    const nx = cx * 0.8 - cy * 0.6;
    const ny = cx * 0.6 + cy * 0.8;
    cx = nx + 13.7;
    cy = ny + 7.1;
    f *= 2.04;
    amp *= 0.5;
  }
  return sum / (norm || 1);
}

/**
 * Bakes a 512x512 2x2 seamless volumetric cumulus atlas (RGBA):
 * R/G = multi-scale dome+billow gradient normal, B = optical density, A = soft feathered alpha.
 */
function bakeCloudAtlas(): THREE.DataTexture {
  const S = 512;
  const HALF = 256;
  const data = new Uint8Array(S * S * 4);
  const rng = createRng(1945);

  const tiles: Array<{ blobs: CloudBlobDef[]; ox: number; oy: number }> = [];
  for (let t = 0; t < 4; t++) {
    const blobs: CloudBlobDef[] = [];
    const count = 11 + t;
    for (let i = 0; i < count; i++) {
      const isTop = i < 5;
      const bx = (rng() - 0.5) * (isTop ? 0.68 : 1.05);
      const by = isTop ? 0.06 + rng() * 0.34 : -0.22 + rng() * 0.24;
      const br = (isTop ? 0.32 : 0.28) + rng() * 0.16;
      blobs.push({ x: bx, y: by, r: br, w: isTop ? 0.95 : 0.80 });
    }
    tiles.push({ blobs, ox: rng() * 40, oy: rng() * 40 });
  }

  const dBuf = new Float32Array(HALF * HALF);
  const aBuf = new Float32Array(HALF * HALF);

  for (let ty = 0; ty < 2; ty++) {
    for (let tx = 0; tx < 2; tx++) {
      const tile = tiles[ty * 2 + tx];
      const blobs = tile.blobs;
      const blobCount = blobs.length;
      const ox = tile.ox;
      const oy = tile.oy;

      for (let py = 0; py < HALF; py++) {
        const ny = (py / (HALF - 1)) * 2 - 1;
        const rowOff = py * HALF;
        for (let px = 0; px < HALF; px++) {
          const nx = (px / (HALF - 1)) * 2 - 1;
          const wx = (fbm2(nx * 2.1 + ox, ny * 2.1 + oy, 3) - 0.5) * 0.30;
          const wy = (fbm2(nx * 2.1 + ox + 7.3, ny * 2.1 + oy + 3.9, 3) - 0.5) * 0.26;
          const sx = nx + wx;
          const sy = ny + wy;

          let field = 0;
          for (let i = 0; i < blobCount; i++) {
            const b = blobs[i];
            const dx = (sx - b.x) / b.r;
            const dy = (sy - b.y) / (b.r * 0.92);
            field += b.w * Math.exp(-(dx * dx + dy * dy) * 2.35);
          }

          const billow = fbm2(nx * 4.5 + ox + 12.1, ny * 4.5 + oy + 4.4, 4);
          const wisp = fbm2(nx * 8.2 + ox + 2.7, ny * 8.2 + oy + 9.6, 3);
          const edgeEnv = 1.0 - smoothstep(0.62, 0.98, Math.hypot(nx * 0.94, ny * 1.02));
          const baseCut = smoothstep(-0.78, -0.28, ny + wx * 0.45);

          const raw =
            (field * 0.52 + (billow - 0.46) * 0.56 + (wisp - 0.5) * 0.18) *
            edgeEnv *
            (0.28 + 0.72 * baseCut);

          dBuf[rowOff + px] = clamp(smoothstep(0.08, 0.95, raw), 0, 1);
          aBuf[rowOff + px] = smoothstep(0.11, 0.70, raw);
        }
      }

      for (let py = 0; py < HALF; py++) {
        const y0b = py > 6 ? py - 6 : 0;
        const y1b = py + 6 < HALF ? py + 6 : HALF - 1;
        const y0f = py > 2 ? py - 2 : 0;
        const y1f = py + 2 < HALF ? py + 2 : HALF - 1;
        const rowOff = py * HALF;
        const gy = ty * HALF + py;
        for (let px = 0; px < HALF; px++) {
          const x0b = px > 6 ? px - 6 : 0;
          const x1b = px + 6 < HALF ? px + 6 : HALF - 1;
          const x0f = px > 2 ? px - 2 : 0;
          const x1f = px + 2 < HALF ? px + 2 : HALF - 1;

          const gxBroad = (dBuf[rowOff + x0b] - dBuf[rowOff + x1b]) * 2.2;
          const gyBroad = (dBuf[y0b * HALF + px] - dBuf[y1b * HALF + px]) * 2.2;
          const gxFine = (dBuf[rowOff + x0f] - dBuf[rowOff + x1f]) * 1.4;
          const gyFine = (dBuf[y0f * HALF + px] - dBuf[y1f * HALF + px]) * 1.4;
          const nxx = gxBroad + gxFine;
          const nyy = gyBroad + gyFine + 0.16;
          const nl = Math.hypot(nxx, nyy, 1.0);

          const gx = tx * HALF + px;
          const o = (gy * S + gx) * 4;
          data[o] = Math.round(clamp((nxx / nl) * 0.5 + 0.5, 0, 1) * 255);
          data[o + 1] = Math.round(clamp((nyy / nl) * 0.5 + 0.5, 0, 1) * 255);
          data[o + 2] = Math.round(dBuf[rowOff + px] * 255);
          data[o + 3] = Math.round(aBuf[rowOff + px] * 255);
        }
      }
    }
  }

  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.flipY = false;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

export class Sky {
  readonly dome: THREE.Mesh;
  readonly cloudGroup: THREE.Group;
  readonly cloudMesh: THREE.Mesh;
  readonly fogColor: THREE.Color;

  private readonly fog: THREE.Fog;
  private readonly domeMaterial: THREE.ShaderMaterial;
  private readonly cloudMaterial: THREE.ShaderMaterial;
  private readonly cloudAtlasTex: THREE.DataTexture;
  private readonly cloudGeo: THREE.InstancedBufferGeometry;
  private readonly puffs: CloudPuff[] = [];
  private readonly orderIndices: Int32Array;
  private readonly posRadData: Float32Array;
  private readonly metaData: Float32Array;
  private readonly instPosRadAttr: THREE.InstancedBufferAttribute;
  private readonly instMetaAttr: THREE.InstancedBufferAttribute;
  private readonly lastSortPos = new THREE.Vector3(1e9, 1e9, 1e9);
  private activePuffLimit = 0;
  private hasSorted = false;

  constructor(
    scene: THREE.Scene,
    sunDirection: THREE.Vector3 = new THREE.Vector3(720, 1650, -1400).normalize()
  ) {
    this.fogColor = new THREE.Color(SKY_HORIZON_HEX);
    this.fog = new THREE.Fog(SKY_HORIZON_HEX, BALANCE.WORLD.fogNear, BALANCE.WORLD.fogFar);
    scene.fog = this.fog;
    scene.background = this.fogColor.clone();

    // 1. Atmospheric Noon Pacific Sky Dome (Rayleigh + cirrus wisps + Mie sun halo)
    const domeGeo = new THREE.SphereGeometry(5200, 32, 20);
    this.domeMaterial = new THREE.ShaderMaterial({
      vertexShader: SKY_VERTEX_SHADER,
      fragmentShader: SKY_FRAGMENT_SHADER,
      uniforms: {
        uSunDir: { value: sunDirection.clone().normalize() },
        uHorizonSrgb: { value: SKY_HORIZON_SRGB.clone() },
        uTime: { value: 0 },
        uCirrusStrength: { value: 0.22 },
      },
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      fog: false,
      lights: false,
      toneMapped: false,
    });
    this.dome = new THREE.Mesh(domeGeo, this.domeMaterial);
    this.dome.renderOrder = -100;
    this.dome.frustumCulled = false;
    scene.add(this.dome);

    // 2. Seamless 1-Draw-Call Instanced Volumetric-Style Cumulus Cloudscape
    this.cloudAtlasTex = bakeCloudAtlas();
    this.cloudGroup = new THREE.Group();

    const rng = createRng(2044);
    const clusters: CloudClusterDef[] = [
      // 6 hero framing banks behind the 4 volcanic islands + northern fleet backdrop
      { x: 1060, y: 350, z: -1480, s: 1.48, n: 13 },
      { x: -1520, y: 365, z: -1040, s: 1.56, n: 14 },
      { x: 1640, y: 340, z: 1080, s: 1.38, n: 12 },
      { x: -1160, y: 355, z: 1460, s: 1.44, n: 12 },
      { x: -140, y: 385, z: -2150, s: 1.62, n: 14 },
      { x: 480, y: 370, z: -1980, s: 1.52, n: 13 },
    ];

    // 12 mid-arena trade-wind fair-weather cumulus clusters for parallax & cloud-surfing
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2 + (rng() - 0.5) * 0.34;
      const dist = 720 + rng() * 1630;
      const alt = 315 + rng() * 140;
      clusters.push({
        x: Math.cos(ang) * dist,
        y: alt,
        z: Math.sin(ang) * dist,
        s: 0.85 + rng() * 0.40,
        n: 9 + Math.floor(rng() * 3),
      });
    }

    // 10 outer Pacific horizon cumulus banks forming a continuous 360° vista
    for (let i = 0; i < 10; i++) {
      const ang = (i / 10) * Math.PI * 2 + (rng() - 0.5) * 0.28;
      const dist = 2500 + rng() * 900;
      const alt = 355 + rng() * 130;
      clusters.push({
        x: Math.cos(ang) * dist,
        y: alt,
        z: Math.sin(ang) * dist,
        s: 1.30 + rng() * 0.35,
        n: 10 + Math.floor(rng() * 3),
      });
    }

    // Generate per-cluster puff arrays, then interleave round-robin so quality slicing
    // (40% / 75% / 100%) preserves balanced 360° island and horizon cloud coverage.
    const perCluster: CloudPuff[][] = [];
    let maxClusterN = 0;
    for (let ci = 0; ci < clusters.length; ci++) {
      const cl = clusters[ci];
      const list: CloudPuff[] = [];
      const towerCount = Math.ceil(cl.n * 0.42);
      for (let i = 0; i < cl.n; i++) {
        const isTower = i < towerCount;
        const rx = (rng() - 0.5) * (isTower ? 115 : 195) * cl.s;
        const rz = (rng() - 0.5) * (isTower ? 88 : 145) * cl.s;
        const ry = (isTower ? 28 + rng() * 76 : (rng() - 0.25) * 26) * cl.s;
        const radius = (isTower ? 78 + rng() * 48 : 64 + rng() * 38) * cl.s;
        const h01 = clamp((ry + 12 * cl.s) / (108 * cl.s), 0, 1);
        const sunBias = clamp(0.5 + (rx * 0.0038 + rz * 0.0022), 0, 1);
        list.push({
          x: cl.x + rx,
          y: cl.y + ry,
          z: cl.z + rz,
          r: radius,
          rot: (rng() - 0.5) * 0.30,
          tile: Math.floor(rng() * 4),
          h01,
          sunBias,
          distSq: 0,
        });
      }
      if (list.length > maxClusterN) maxClusterN = list.length;
      perCluster.push(list);
    }

    for (let slot = 0; slot < maxClusterN; slot++) {
      for (let ci = 0; ci < perCluster.length; ci++) {
        const p = perCluster[ci][slot];
        if (p) this.puffs.push(p);
      }
    }

    const puffCount = this.puffs.length;
    this.activePuffLimit = puffCount;
    this.orderIndices = new Int32Array(puffCount);
    this.posRadData = new Float32Array(puffCount * 4);
    this.metaData = new Float32Array(puffCount * 4);

    this.cloudGeo = new THREE.InstancedBufferGeometry();
    this.cloudGeo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)
    );
    this.cloudGeo.setIndex([0, 1, 2, 0, 2, 3]);
    this.instPosRadAttr = new THREE.InstancedBufferAttribute(this.posRadData, 4);
    this.instPosRadAttr.setUsage(THREE.DynamicDrawUsage);
    this.instMetaAttr = new THREE.InstancedBufferAttribute(this.metaData, 4);
    this.instMetaAttr.setUsage(THREE.DynamicDrawUsage);
    this.cloudGeo.setAttribute('aInstPosRad', this.instPosRadAttr);
    this.cloudGeo.setAttribute('aInstMeta', this.instMetaAttr);
    this.cloudGeo.instanceCount = puffCount;

    this.cloudMaterial = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERTEX_SHADER,
      fragmentShader: CLOUD_FRAGMENT_SHADER,
      uniforms: {
        uCloudAtlas: { value: this.cloudAtlasTex },
        uSunDir: { value: sunDirection.clone().normalize() },
        uHorizonSrgb: { value: SKY_HORIZON_SRGB.clone() },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      fog: false,
      lights: false,
      toneMapped: true,
    });

    this.cloudMesh = new THREE.Mesh(this.cloudGeo, this.cloudMaterial);
    this.cloudMesh.renderOrder = 1;
    this.cloudMesh.frustumCulled = false;
    this.cloudGroup.add(this.cloudMesh);
    scene.add(this.cloudGroup);

    // Initial back-to-front sort from player spawn vantage
    this.sortClouds(0, 145, 580);
  }

  setQuality(cloudRatio: number, tier: 'low' | 'medium' | 'high'): void {
    const nextLimit = Math.max(32, Math.min(this.puffs.length, Math.round(this.puffs.length * cloudRatio)));
    this.domeMaterial.uniforms.uCirrusStrength.value = tier === 'low' ? 0.0 : tier === 'medium' ? 0.22 : 0.28;
    if (nextLimit !== this.activePuffLimit) {
      this.activePuffLimit = nextLimit;
      this.hasSorted = false;
      this.sortClouds(this.lastSortPos.x, this.lastSortPos.y, this.lastSortPos.z);
    }
  }

  private sortClouds(ox: number, oy: number, oz: number): void {
    const n = this.activePuffLimit;
    for (let i = 0; i < n; i++) {
      const p = this.puffs[i];
      const dx = p.x - ox;
      const dy = p.y - oy;
      const dz = p.z - oz;
      p.distSq = dx * dx + dy * dy + dz * dz;
      this.orderIndices[i] = i;
    }

    // Sort active slice farthest-first; insertion sort avoids comparator allocation once initialized.
    const order = this.orderIndices;
    const puffs = this.puffs;
    if (!this.hasSorted) {
      const view = order.subarray(0, n);
      view.sort((a, b) => puffs[b].distSq - puffs[a].distSq);
    } else {
      for (let i = 1; i < n; i++) {
        const keyIdx = order[i];
        const keyDist = puffs[keyIdx].distSq;
        let j = i - 1;
        while (j >= 0 && puffs[order[j]].distSq < keyDist) {
          order[j + 1] = order[j];
          j--;
        }
        order[j + 1] = keyIdx;
      }
    }

    for (let i = 0; i < n; i++) {
      const p = puffs[order[i]];
      const o = i * 4;
      this.posRadData[o] = p.x;
      this.posRadData[o + 1] = p.y;
      this.posRadData[o + 2] = p.z;
      this.posRadData[o + 3] = p.r;
      this.metaData[o] = p.rot;
      this.metaData[o + 1] = p.tile;
      this.metaData[o + 2] = p.h01;
      this.metaData[o + 3] = p.sunBias;
    }
    this.cloudGeo.instanceCount = n;
    this.instPosRadAttr.needsUpdate = true;
    this.instMetaAttr.needsUpdate = true;
    this.lastSortPos.set(ox, oy, oz);
    this.hasSorted = true;
  }

  update(playerPos: THREE.Vector3, dt = 0, cameraPos?: THREE.Vector3): void {
    this.dome.position.set(playerPos.x, 0, playerPos.z);
    if (dt > 0) {
      (this.domeMaterial.uniforms.uTime.value as number) += dt;
    }
    const sortOrigin = cameraPos ?? playerPos;
    if (!this.hasSorted || sortOrigin.distanceToSquared(this.lastSortPos) > 324) {
      this.sortClouds(sortOrigin.x, sortOrigin.y, sortOrigin.z);
    }
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.dome);
    this.dome.geometry.dispose();
    this.domeMaterial.dispose();

    scene.remove(this.cloudGroup);
    this.cloudGeo.dispose();
    this.cloudMaterial.dispose();
    this.cloudAtlasTex.dispose();
    scene.fog = null;
  }
}
