import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { SKY_HORIZON_SRGB } from '../world/Sky';

interface SmokePuff {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  startRadius: number;
  endRadius: number;
  drag: number;
  gravity: number;
  rot: number;
  rotSpeed: number;
  seed: number;
  r: number;
  g: number;
  b: number;
  baseAlpha: number;
  ember: number;
  sightProtect: number;
  distSq: number;
}

interface FireballPuff {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  startRadius: number;
  endRadius: number;
  rot: number;
  rotSpeed: number;
  seed: number;
  mode: number; // 0 = shock flash corona, 1 = billowing flame core
}

interface SparkStreak {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  dir: THREE.Vector3;
  life: number;
  maxLife: number;
  length: number;
  gravity: number;
}

interface DebrisShard {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  rot: THREE.Euler;
  angVel: THREE.Vector3;
  life: number;
  maxLife: number;
  scale: number;
  colorIdx: number;
}

interface WaterSpray {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  startWidth: number;
  endWidth: number;
  maxHeight: number;
  seed: number;
  kind: number; // 0 = vertical sea splash plume, 1 = low-alt sea-skim mist
}

const MAX_SMOKE = 260;
const MAX_FIREBALLS = 64;
const MAX_SPARKS = 120;
const MAX_DEBRIS = BALANCE.EFFECTS.maxDebris; // 70
const MAX_WATER = 140;

const SHARED_NOISE_GLSL = /* glsl */ `
  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.5);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash21(i);
    float b = hash21(i + vec2(1.0, 0.0));
    float c = hash21(i + vec2(0.0, 1.0));
    float d = hash21(i + vec2(1.0, 1.0));
    return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
  }

  float fbm3(vec2 p) {
    float val = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 3; i++) {
      val += amp * vnoise(p);
      p = rot * p * 2.03 + vec2(1.7, 9.2);
      amp *= 0.5;
    }
    return val;
  }

  float fbm4(vec2 p) {
    float val = 0.0;
    float amp = 0.5;
    mat2 rot = mat2(0.80, 0.60, -0.60, 0.80);
    for (int i = 0; i < 4; i++) {
      val += amp * vnoise(p);
      p = rot * p * 2.03 + vec2(1.7, 9.2);
      amp *= 0.5;
    }
    return val;
  }
`;

// === 1. Volumetric FBM Smoke (1 DC, sightline-protected) ===
const SMOKE_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aOffset;
  attribute vec4 aParams;
  attribute vec4 aStyle;
  attribute vec2 aExtra;

  uniform vec3 uSunDir;

  varying vec2 vQuad;
  varying float vAge;
  varying float vSeed;
  varying vec4 vStyle;
  varying float vEmber;
  varying vec2 vSun2D;
  varying float vAlphaScale;
  varying float vCamDist;

  void main() {
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

    float cs = cos(aParams.y);
    float sn = sin(aParams.y);
    vec2 rotXY = vec2(
      position.x * cs - position.y * sn,
      position.x * sn + position.y * cs
    );

    vec3 centerWorld = aOffset.xyz;
    vec3 worldPos = centerWorld + (camRight * rotXY.x + camUp * rotXY.y) * aOffset.w;

    vSun2D = normalize(vec2(dot(uSunDir, camRight), dot(uSunDir, camUp)) + vec2(0.001, 0.35));

    float camDist = length(cameraPosition - centerWorld);
    float nearCamFade = smoothstep(4.2, 12.5, camDist);

    vec4 cClip = projectionMatrix * (viewMatrix * vec4(centerWorld, 1.0));
    vec2 cNdc = cClip.xy / max(0.001, abs(cClip.w));
    float nearWeight = (1.0 - smoothstep(13.5, 28.0, camDist)) * (0.45 + 0.55 * aExtra.y);
    float centerClear = smoothstep(0.05, 0.44, length(cNdc * vec2(1.35, 1.0)));
    float sightFade = mix(1.0, 0.10 + 0.90 * centerClear, nearWeight);

    vAlphaScale = nearCamFade * sightFade;
    vCamDist = camDist;
    vQuad = position.xy;
    vAge = aParams.x;
    vSeed = aParams.z;
    vStyle = aStyle;
    vEmber = aExtra.x;

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const SMOKE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunColor;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;

  varying vec2 vQuad;
  varying float vAge;
  varying float vSeed;
  varying vec4 vStyle;
  varying float vEmber;
  varying vec2 vSun2D;
  varying float vAlphaScale;
  varying float vCamDist;

  ${SHARED_NOISE_GLSL}

  void main() {
    float r2 = dot(vQuad, vQuad);
    if (r2 >= 1.0 || vAlphaScale <= 0.004) discard;

    vec2 p = vQuad * 1.9 + vec2(vSeed * 13.7, vSeed * 7.3);
    vec2 drift = vec2(vAge * 0.65, -vAge * 0.45);
    vec2 warp = vec2(
      fbm4(p + drift + vec2(0.0, 2.4)),
      fbm4(p - drift + vec2(5.2, 1.3))
    );
    float n = fbm4(p + (warp - 0.5) * 1.15 + drift * 0.7);

    float radial = pow(max(0.0, 1.0 - r2), 1.45);
    float rawD = radial * (0.36 + 0.90 * n);
    float fadeIn = smoothstep(0.0, 0.08, vAge);
    float erode = vAge * 0.40;
    float density = fadeIn
      * smoothstep(0.09 + erode, 0.66 + erode * 0.32, rawD)
      * (1.0 - smoothstep(0.70, 1.0, vAge));

    float alpha = clamp(density * vStyle.a * vAlphaScale, 0.0, 0.88);
    if (alpha <= 0.004) discard;

    float domeLit = clamp(0.5 + 0.5 * dot(vQuad, vSun2D) + (n - 0.48) * 0.55, 0.0, 1.0);
    vec3 shadowCol = vStyle.rgb * 0.48;
    vec3 litCol = vStyle.rgb * 1.38 + uSunColor * 0.10;
    vec3 col = mix(shadowCol, litCol, smoothstep(0.18, 0.86, domeLit));

    if (vEmber > 0.01 && vAge < 0.18) {
      float emberGlow = vEmber * (1.0 - smoothstep(0.0, 0.18, vAge)) * smoothstep(0.35, 0.0, r2);
      col += vec3(1.15, 0.42, 0.08) * emberGlow;
    }

    float fogFactor = smoothstep(uFogNear, uFogFar, vCamDist);
    col = mix(col, uFogColor, fogFactor);

    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// === 2. Additive Turbulent Explosion Fireball & Shock Corona (1 DC, replaces Bloom) ===
const FIREBALL_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aFirePosRad;
  attribute vec4 aFireParams; // x age 0..1, y rot, z seed, w mode (0=flash, 1=core)

  varying vec2 vQuad;
  varying float vAge;
  varying float vSeed;
  varying float vMode;

  void main() {
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

    float cs = cos(aFireParams.y);
    float sn = sin(aFireParams.y);
    vec2 rotXY = vec2(
      position.x * cs - position.y * sn,
      position.x * sn + position.y * cs
    );
    vec3 worldPos = aFirePosRad.xyz + (camRight * rotXY.x + camUp * rotXY.y) * aFirePosRad.w;

    vQuad = position.xy;
    vAge = aFireParams.x;
    vSeed = aFireParams.z;
    vMode = aFireParams.w;

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

const FIREBALL_FRAGMENT_SHADER = /* glsl */ `
  varying vec2 vQuad;
  varying float vAge;
  varying float vSeed;
  varying float vMode;

  ${SHARED_NOISE_GLSL}

  void main() {
    float r = length(vQuad);
    if (r >= 1.0) discard;

    if (vMode < 0.5) {
      // Shock flash corona: bright expanding radial burst fading swiftly
      float fade = (1.0 - smoothstep(0.0, 1.0, vAge));
      float core = pow(max(0.0, 1.0 - r), 2.6);
      float ring = exp(-pow((r - (0.38 + vAge * 0.42)) / 0.14, 2.0)) * 0.55;
      float intensity = (core * 1.15 + ring) * fade * fade;
      if (intensity <= 0.01) discard;
      vec3 col = mix(vec3(1.0, 0.55, 0.12), vec3(1.0, 0.97, 0.84), smoothstep(0.15, 0.9, core));
      gl_FragColor = vec4(col * intensity, intensity);
      return;
    }

    // Turbulent plasma flame core
    vec2 p = vQuad * 2.1 + vec2(vSeed * 9.3, vSeed * 5.7) + vec2(0.0, -vAge * 1.3);
    float n = fbm3(p);
    float eroded = (1.0 - r * r) * (0.45 + 0.95 * n) - vAge * 0.58;
    float alpha = smoothstep(0.06, 0.62, eroded) * (1.0 - smoothstep(0.65, 1.0, vAge));
    if (alpha <= 0.01) discard;

    float heat = clamp((1.0 - r) * 0.85 + n * 0.45 - vAge * 0.55, 0.0, 1.0);
    vec3 rimCol = vec3(0.85, 0.18, 0.02);
    vec3 midCol = vec3(1.0, 0.50, 0.10);
    vec3 hotCol = vec3(1.0, 0.97, 0.84);
    vec3 col = mix(rimCol, midCol, smoothstep(0.05, 0.48, heat));
    col = mix(col, hotCol, smoothstep(0.45, 0.92, heat));

    gl_FragColor = vec4(col * (alpha * 1.15), alpha);
  }
`;

// === 3. Velocity-Aligned Additive Hit Spark Streaks (1 DC) ===
const SPARK_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aSparkPosLen; // xyz world pos, w streak length
  attribute vec4 aSparkDirAge; // xyz normalized vel dir, w age 0..1

  varying vec2 vUv;
  varying float vAge;

  void main() {
    vec3 dir = normalize(aSparkDirAge.xyz);
    vec3 toCam = cameraPosition - aSparkPosLen.xyz;
    float camDist = max(length(toCam), 0.001);
    vec3 toCamDir = toCam / camDist;

    vec3 sideRaw = cross(dir, toCamDir);
    if (length(sideRaw) < 0.001) {
      sideRaw = cross(dir, vec3(0.0, 1.0, 0.0));
      if (length(sideRaw) < 0.001) {
        sideRaw = cross(dir, vec3(1.0, 0.0, 0.0));
      }
    }
    vec3 side = normalize(sideRaw);

    float halfWidth = 0.11 + camDist * 0.0003;
    vec3 wp = aSparkPosLen.xyz + dir * (position.x * aSparkPosLen.w * 0.5) + side * (position.y * halfWidth);

    vUv = vec2(position.x * 0.5 + 0.5, position.y);
    vAge = aSparkDirAge.w;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

const SPARK_FRAGMENT_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying float vAge;

  void main() {
    float across = max(0.0, 1.0 - abs(vUv.y));
    float along = smoothstep(0.0, 0.72, vUv.x) * (1.0 - smoothstep(0.82, 1.0, vUv.x));
    float fade = 1.0 - smoothstep(0.2, 1.0, vAge);
    float glow = pow(across, 1.45) * along * fade;
    if (glow <= 0.01) discard;

    vec3 col = mix(vec3(1.0, 0.48, 0.08), vec3(1.0, 0.96, 0.76), smoothstep(0.35, 0.95, across * vUv.x));
    gl_FragColor = vec4(col * (glow * 1.6), glow);
  }
`;

// === 4. Pacific Water Splash Columns & Low-Altitude Sea-Skim Mist (1 DC) ===
const WATER_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aWaterPosWidth; // xyz base/center world pos, w halfWidth
  attribute vec4 aWaterParams;   // x age 0..1, y height, z seed, w kind (0=column, 1=mist)

  varying vec2 vUv;
  varying float vAge;
  varying float vSeed;
  varying float vKind;
  varying float vCamDist;

  void main() {
    vKind = aWaterParams.w;
    vAge = aWaterParams.x;
    vSeed = aWaterParams.z;
    vUv = vec2(position.x * 0.5 + 0.5, position.y * 0.5 + 0.5);

    vec3 center = aWaterPosWidth.xyz;
    float halfW = aWaterPosWidth.w;
    vec3 wp;

    if (vKind < 0.5) {
      // Vertical sea splash column anchored at ocean surface
      vec3 toCamXZ = vec3(cameraPosition.x - center.x, 0.0, cameraPosition.z - center.z);
      float lenXZ = length(toCamXZ);
      vec3 side = lenXZ > 0.001 ? normalize(vec3(toCamXZ.z, 0.0, -toCamXZ.x)) : vec3(1.0, 0.0, 0.0);
      float yLocal = (position.y * 0.5 + 0.5) * aWaterParams.y;
      wp = center + side * (position.x * halfW) + vec3(0.0, yLocal, 0.0);
    } else {
      // Low-altitude sea-skim mist puff facing camera
      vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
      vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
      wp = center + (camRight * position.x + camUp * position.y) * halfW;
    }

    vCamDist = length(cameraPosition - wp);
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

const WATER_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uHorizonSrgb;
  uniform float uFogNear;
  uniform float uFogFar;

  varying vec2 vUv;
  varying float vAge;
  varying float vSeed;
  varying float vKind;
  varying float vCamDist;

  ${SHARED_NOISE_GLSL}

  void main() {
    if (vKind < 0.5) {
      // Vertical Pacific water column: sculpted FBM spray striations, turquoise base -> crisp white crown
      float xNorm = abs(vUv.x * 2.0 - 1.0);
      float taper = mix(1.0, 0.52, pow(vUv.y, 0.85));
      float n = fbm3(vec2(vUv.x * 4.5 + vSeed * 7.1, vUv.y * 3.2 - vAge * 1.4));
      float edge = smoothstep(taper + 0.08, taper * 0.25, xNorm + (n - 0.5) * 0.36);
      float vFade = smoothstep(0.0, 0.08, vUv.y) * (1.0 - smoothstep(0.56 + (1.0 - vAge) * 0.26, 1.0, vUv.y));
      float lifeAlpha = smoothstep(0.0, 0.08, vAge) * (1.0 - smoothstep(0.46, 1.0, vAge));
      float alpha = clamp(edge * vFade * lifeAlpha * (0.48 + 0.85 * n), 0.0, 0.90);
      if (alpha <= 0.01) discard;

      vec3 baseAqua = vec3(0.14, 0.62, 0.76);
      vec3 crownWhite = vec3(0.96, 0.99, 1.0);
      vec3 col = mix(baseAqua, crownWhite, smoothstep(0.05, 0.62, vUv.y + n * 0.22));
      gl_FragColor = vec4(col, alpha);
    } else {
      // Soft sea-skim mist puff behind aircraft wingtips
      vec2 q = vUv * 2.0 - 1.0;
      float r2 = dot(q, q);
      if (r2 >= 1.0) discard;
      float n = fbm3(q * 2.1 + vec2(vSeed * 11.3, vSeed * 4.7 + vAge * 0.8));
      float radial = pow(max(0.0, 1.0 - r2), 1.5);
      float lifeAlpha = smoothstep(0.0, 0.14, vAge) * (1.0 - smoothstep(0.32, 1.0, vAge));
      float alpha = clamp(radial * (0.35 + 0.85 * n) * lifeAlpha * 0.42, 0.0, 0.55);
      if (alpha <= 0.01) discard;
      vec3 col = mix(vec3(0.52, 0.84, 0.94), vec3(0.95, 0.99, 1.0), smoothstep(0.18, 0.82, n + 0.25));
      gl_FragColor = vec4(col, alpha);
    }

    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    float fogFactor = smoothstep(uFogNear, uFogFar, vCamDist);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uHorizonSrgb, fogFactor * 0.82);
  }
`;

const TMP_COLOR = new THREE.Color();
const DEBRIS_COLORS = [
  new THREE.Color(0x3a483c), // scorched olive alloy
  new THREE.Color(0x283138), // dark gunmetal
  new THREE.Color(0x7c5132), // warm primer/oxide shard
];

function createShardGeometry(): THREE.BufferGeometry {
  // Compact 6-triangle irregular tapered metal shard (no blocky rectangle silhouette!)
  const v = [
    // Front pyramid tip
    0.0, 0.08, 0.92,
    -0.55, -0.14, -0.18,
    0.42, -0.06, -0.22,
    // Upper crest
    0.0, 0.08, 0.92,
    0.42, -0.06, -0.22,
    0.10, 0.26, -0.35,
    // Left flank
    0.0, 0.08, 0.92,
    0.10, 0.26, -0.35,
    -0.55, -0.14, -0.18,
    // Rear cap 1
    -0.55, -0.14, -0.18,
    0.10, 0.26, -0.35,
    -0.12, -0.20, -0.68,
    // Rear cap 2
    0.42, -0.06, -0.22,
    -0.12, -0.20, -0.68,
    0.10, 0.26, -0.35,
    // Bottom hull
    -0.55, -0.14, -0.18,
    -0.12, -0.20, -0.68,
    0.42, -0.06, -0.22,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  geo.computeVertexNormals();
  geo.computeBoundingSphere();
  return geo;
}

function makeInstancedQuad(maxCount: number): THREE.InstancedBufferGeometry {
  const basePlane = new THREE.PlaneGeometry(2, 2);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = basePlane.index;
  geo.attributes.position = basePlane.attributes.position;
  geo.attributes.uv = basePlane.attributes.uv;
  geo.instanceCount = 0;
  basePlane.dispose();
  void maxCount;
  return geo;
}

/**
 * Fully GPU-instanced combat & Pacific ocean VFX system (Visual Batch C):
 * - 1 DC Volumetric FBM Smoke (260 puffs, near-camera & gunsight sightline fade)
 * - 1 DC Additive Turbulent Fireball & Shock Corona (64 puffs, replaces Bloom)
 * - 1 DC Velocity-Aligned Additive Spark Streaks (120 streaks)
 * - 1 DC Irregular Tumbling Alloy Debris Shards (70 shards, InstancedMesh)
 * - 1 DC Pacific Water Splash Columns & Low-Altitude Sea-Skim Mist (140 sprites)
 * Inactive layers automatically set visible = false for 0 Draw Calls.
 */
export class EffectsSystem {
  private readonly scene: THREE.Scene;
  private particleScale = 1.0;
  private debrisSplashCooldown = 0;

  // 1. Volumetric smoke
  private readonly smokePool: SmokePuff[] = [];
  private readonly smokeActiveIndices = new Int32Array(MAX_SMOKE);
  private readonly smokeInstGeo: THREE.InstancedBufferGeometry;
  private readonly smokeShaderMat: THREE.ShaderMaterial;
  private readonly smokeMesh: THREE.Mesh;
  private readonly smokeOffsetAttr: THREE.InstancedBufferAttribute;
  private readonly smokeParamsAttr: THREE.InstancedBufferAttribute;
  private readonly smokeStyleAttr: THREE.InstancedBufferAttribute;
  private readonly smokeExtraAttr: THREE.InstancedBufferAttribute;
  private smokeCursor = 0;

  // 2. Additive fireballs & shock flash
  private readonly firePool: FireballPuff[] = [];
  private readonly fireInstGeo: THREE.InstancedBufferGeometry;
  private readonly fireMat: THREE.ShaderMaterial;
  private readonly fireMesh: THREE.Mesh;
  private readonly firePosRadAttr: THREE.InstancedBufferAttribute;
  private readonly fireParamsAttr: THREE.InstancedBufferAttribute;
  private fireCursor = 0;

  // 3. Velocity-aligned hit sparks
  private readonly sparkPool: SparkStreak[] = [];
  private readonly sparkInstGeo: THREE.InstancedBufferGeometry;
  private readonly sparkMat: THREE.ShaderMaterial;
  private readonly sparkMesh: THREE.Mesh;
  private readonly sparkPosLenAttr: THREE.InstancedBufferAttribute;
  private readonly sparkDirAgeAttr: THREE.InstancedBufferAttribute;
  private sparkCursor = 0;

  // 4. Irregular tumbling alloy debris shards
  private readonly debrisPool: DebrisShard[] = [];
  private readonly debrisGeo: THREE.BufferGeometry;
  private readonly debrisMat: THREE.MeshStandardMaterial;
  private readonly debrisMesh: THREE.InstancedMesh;
  private debrisCursor = 0;
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();

  // 5. Pacific water splash columns & sea-skim mist
  private readonly waterPool: WaterSpray[] = [];
  private readonly waterInstGeo: THREE.InstancedBufferGeometry;
  private readonly waterMat: THREE.ShaderMaterial;
  private readonly waterMesh: THREE.Mesh;
  private readonly waterPosWidthAttr: THREE.InstancedBufferAttribute;
  private readonly waterParamsAttr: THREE.InstancedBufferAttribute;
  private waterCursor = 0;

  private readonly tmpSplashPos = new THREE.Vector3();

  constructor(scene: THREE.Scene, sunDirection?: THREE.Vector3) {
    this.scene = scene;

    const sunDir = sunDirection
      ? sunDirection.clone().normalize()
      : new THREE.Vector3(0.32, 0.72, -0.62).normalize();
    const fogColor =
      scene.fog instanceof THREE.Fog
        ? scene.fog.color.clone()
        : new THREE.Color(SKY_HORIZON_SRGB.x, SKY_HORIZON_SRGB.y, SKY_HORIZON_SRGB.z);

    // 1. Volumetric Smoke
    for (let i = 0; i < MAX_SMOKE; i++) {
      this.smokePool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        startRadius: 0.3,
        endRadius: 1.0,
        drag: 1.2,
        gravity: 0,
        rot: 0,
        rotSpeed: 0,
        seed: 0,
        r: 0.2,
        g: 0.2,
        b: 0.2,
        baseAlpha: 0.4,
        ember: 0,
        sightProtect: 0.65,
        distSq: 0,
      });
    }
    this.smokeInstGeo = makeInstancedQuad(MAX_SMOKE);
    this.smokeOffsetAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SMOKE * 4), 4);
    this.smokeParamsAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SMOKE * 4), 4);
    this.smokeStyleAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SMOKE * 4), 4);
    this.smokeExtraAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SMOKE * 2), 2);
    this.smokeOffsetAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeParamsAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeStyleAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeExtraAttr.setUsage(THREE.DynamicDrawUsage);
    this.smokeInstGeo.setAttribute('aOffset', this.smokeOffsetAttr);
    this.smokeInstGeo.setAttribute('aParams', this.smokeParamsAttr);
    this.smokeInstGeo.setAttribute('aStyle', this.smokeStyleAttr);
    this.smokeInstGeo.setAttribute('aExtra', this.smokeExtraAttr);

    this.smokeShaderMat = new THREE.ShaderMaterial({
      vertexShader: SMOKE_VERTEX_SHADER,
      fragmentShader: SMOKE_FRAGMENT_SHADER,
      uniforms: {
        uSunDir: { value: sunDir },
        uSunColor: { value: new THREE.Color(0xfff5e4) },
        uFogColor: { value: fogColor },
        uFogNear: { value: 1150.0 },
        uFogFar: { value: 4100.0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      toneMapped: true,
    });
    this.smokeMesh = new THREE.Mesh(this.smokeInstGeo, this.smokeShaderMat);
    this.smokeMesh.frustumCulled = false;
    this.smokeMesh.renderOrder = 4;
    this.smokeMesh.visible = false;
    this.scene.add(this.smokeMesh);

    // 2. Additive Turbulent Fireball & Shock Corona
    for (let i = 0; i < MAX_FIREBALLS; i++) {
      this.firePool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.4,
        startRadius: 1,
        endRadius: 8,
        rot: 0,
        rotSpeed: 0,
        seed: 0,
        mode: 1,
      });
    }
    this.fireInstGeo = makeInstancedQuad(MAX_FIREBALLS);
    this.firePosRadAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FIREBALLS * 4), 4);
    this.fireParamsAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_FIREBALLS * 4), 4);
    this.firePosRadAttr.setUsage(THREE.DynamicDrawUsage);
    this.fireParamsAttr.setUsage(THREE.DynamicDrawUsage);
    this.fireInstGeo.setAttribute('aFirePosRad', this.firePosRadAttr);
    this.fireInstGeo.setAttribute('aFireParams', this.fireParamsAttr);

    this.fireMat = new THREE.ShaderMaterial({
      vertexShader: FIREBALL_VERTEX_SHADER,
      fragmentShader: FIREBALL_FRAGMENT_SHADER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
      lights: false,
    });
    this.fireMesh = new THREE.Mesh(this.fireInstGeo, this.fireMat);
    this.fireMesh.frustumCulled = false;
    this.fireMesh.renderOrder = 5;
    this.fireMesh.visible = false;
    this.scene.add(this.fireMesh);

    // 3. Velocity-Aligned Additive Spark Streaks
    for (let i = 0; i < MAX_SPARKS; i++) {
      this.sparkPool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        dir: new THREE.Vector3(0, 1, 0),
        life: 0,
        maxLife: 0.3,
        length: 1.6,
        gravity: 18,
      });
    }
    this.sparkInstGeo = makeInstancedQuad(MAX_SPARKS);
    this.sparkPosLenAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SPARKS * 4), 4);
    this.sparkDirAgeAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_SPARKS * 4), 4);
    this.sparkPosLenAttr.setUsage(THREE.DynamicDrawUsage);
    this.sparkDirAgeAttr.setUsage(THREE.DynamicDrawUsage);
    this.sparkInstGeo.setAttribute('aSparkPosLen', this.sparkPosLenAttr);
    this.sparkInstGeo.setAttribute('aSparkDirAge', this.sparkDirAgeAttr);

    this.sparkMat = new THREE.ShaderMaterial({
      vertexShader: SPARK_VERTEX_SHADER,
      fragmentShader: SPARK_FRAGMENT_SHADER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
      lights: false,
    });
    this.sparkMesh = new THREE.Mesh(this.sparkInstGeo, this.sparkMat);
    this.sparkMesh.frustumCulled = false;
    this.sparkMesh.renderOrder = 5;
    this.sparkMesh.visible = false;
    this.scene.add(this.sparkMesh);

    // 4. Irregular Tumbling Alloy Debris Shards (InstancedMesh)
    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.debrisPool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        rot: new THREE.Euler(),
        angVel: new THREE.Vector3(),
        life: 0,
        maxLife: 1.4,
        scale: 1,
        colorIdx: 0,
      });
    }
    this.debrisGeo = createShardGeometry();
    this.debrisMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.65,
      metalness: 0.38,
    });
    this.debrisMesh = new THREE.InstancedMesh(this.debrisGeo, this.debrisMat, MAX_DEBRIS);
    this.debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.debrisMesh.frustumCulled = false;
    this.debrisMesh.renderOrder = 0;
    this.debrisMesh.count = 0;
    this.debrisMesh.visible = false;
    for (let i = 0; i < MAX_DEBRIS; i++) {
      this.debrisMesh.setColorAt(i, DEBRIS_COLORS[i % DEBRIS_COLORS.length]);
    }
    if (this.debrisMesh.instanceColor) {
      this.debrisMesh.instanceColor.needsUpdate = true;
    }
    this.scene.add(this.debrisMesh);

    // 5. Pacific Water Splash Columns & Low-Altitude Sea-Skim Mist
    for (let i = 0; i < MAX_WATER; i++) {
      this.waterPool.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1.0,
        startWidth: 2,
        endWidth: 6,
        maxHeight: 16,
        seed: 0,
        kind: 0,
      });
    }
    this.waterInstGeo = makeInstancedQuad(MAX_WATER);
    this.waterPosWidthAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_WATER * 4), 4);
    this.waterParamsAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_WATER * 4), 4);
    this.waterPosWidthAttr.setUsage(THREE.DynamicDrawUsage);
    this.waterParamsAttr.setUsage(THREE.DynamicDrawUsage);
    this.waterInstGeo.setAttribute('aWaterPosWidth', this.waterPosWidthAttr);
    this.waterInstGeo.setAttribute('aWaterParams', this.waterParamsAttr);

    this.waterMat = new THREE.ShaderMaterial({
      vertexShader: WATER_VERTEX_SHADER,
      fragmentShader: WATER_FRAGMENT_SHADER,
      uniforms: {
        uHorizonSrgb: { value: SKY_HORIZON_SRGB.clone() },
        uFogNear: { value: 1450.0 },
        uFogFar: { value: 4150.0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      toneMapped: true,
      fog: false,
      lights: false,
    });
    this.waterMesh = new THREE.Mesh(this.waterInstGeo, this.waterMat);
    this.waterMesh.frustumCulled = false;
    this.waterMesh.renderOrder = 3;
    this.waterMesh.visible = false;
    this.scene.add(this.waterMesh);
  }

  setParticleScale(ratio: number): void {
    this.particleScale = Math.max(0.35, Math.min(1.0, ratio));
  }

  private scaledCap(maxVal: number): number {
    return Math.max(8, Math.round(maxVal * this.particleScale));
  }

  private scaledCount(count: number): number {
    return Math.max(1, Math.round(count * this.particleScale));
  }

  private acquireSlot<T extends { active: boolean; life: number; maxLife: number }>(
    pool: T[],
    cap: number,
    cursor: number
  ): { item: T; nextCursor: number } {
    for (let i = 0; i < cap; i++) {
      const idx = (cursor + i) % cap;
      if (!pool[idx].active) {
        pool[idx].active = true;
        return { item: pool[idx], nextCursor: (idx + 1) % cap };
      }
    }
    let oldest = 0;
    let oldestFrac = -1;
    for (let i = 0; i < cap; i++) {
      const frac = pool[i].life / Math.max(0.001, pool[i].maxLife);
      if (frac > oldestFrac) {
        oldestFrac = frac;
        oldest = i;
      }
    }
    pool[oldest].active = true;
    return { item: pool[oldest], nextCursor: (oldest + 1) % cap };
  }

  private acquireSmokePuff(): SmokePuff {
    const cap = this.scaledCap(MAX_SMOKE);
    const res = this.acquireSlot(this.smokePool, cap, this.smokeCursor);
    this.smokeCursor = res.nextCursor;
    return res.item;
  }

  private acquireFireball(): FireballPuff {
    const cap = this.scaledCap(MAX_FIREBALLS);
    const res = this.acquireSlot(this.firePool, cap, this.fireCursor);
    this.fireCursor = res.nextCursor;
    return res.item;
  }

  private acquireSpark(): SparkStreak {
    const cap = this.scaledCap(MAX_SPARKS);
    const res = this.acquireSlot(this.sparkPool, cap, this.sparkCursor);
    this.sparkCursor = res.nextCursor;
    return res.item;
  }

  private acquireDebris(): DebrisShard {
    const cap = this.scaledCap(MAX_DEBRIS);
    const res = this.acquireSlot(this.debrisPool, cap, this.debrisCursor);
    this.debrisCursor = res.nextCursor;
    return res.item;
  }

  private acquireWater(): WaterSpray {
    const cap = this.scaledCap(MAX_WATER);
    const res = this.acquireSlot(this.waterPool, cap, this.waterCursor);
    this.waterCursor = res.nextCursor;
    return res.item;
  }

  spawnHitSparks(pos: THREE.Vector3, count = 6): void {
    const n = this.scaledCount(count);
    for (let i = 0; i < n; i++) {
      const p = this.acquireSpark();
      p.pos.copy(pos);
      p.vel.set(
        (Math.random() - 0.5) * 72,
        (Math.random() - 0.5) * 68,
        (Math.random() - 0.5) * 72
      );
      if (p.vel.lengthSq() < 1) p.vel.set(0, 12, 0);
      p.dir.copy(p.vel).normalize();
      p.life = 0;
      p.maxLife = 0.2 + Math.random() * 0.16;
      p.length = 1.1 + Math.random() * 1.3;
      p.gravity = 20;
    }
  }

  spawnEngineDamageSmoke(
    pos: THREE.Vector3,
    forward: THREE.Vector3,
    up: THREE.Vector3,
    right: THREE.Vector3,
    speed: number,
    sideSign: number,
    severity01: number
  ): void {
    const p = this.acquireSmokePuff();
    const sev = Math.max(0, Math.min(1, severity01));
    p.pos.copy(pos).addScaledVector(forward, -Math.random() * 0.35);

    const forwardCarry = speed * 0.16;
    const lateral = sideSign * (1.1 + Math.random() * 0.8);
    const downwash = -(1.15 + Math.random() * 0.75);
    p.vel
      .copy(forward)
      .multiplyScalar(forwardCarry)
      .addScaledVector(right, lateral)
      .addScaledVector(up, downwash);
    p.vel.x += (Math.random() - 0.5) * 1.5;
    p.vel.y += (Math.random() - 0.5) * 1.2;
    p.vel.z += (Math.random() - 0.5) * 1.5;

    p.life = 0;
    p.maxLife = 0.72 + sev * 0.28 + Math.random() * 0.18;
    p.startRadius = 0.2 + sev * 0.11;
    p.endRadius = 0.95 + sev * 0.55;
    p.drag = 3.0;
    p.gravity = 0.25;
    p.rot = Math.random() * Math.PI * 2;
    p.rotSpeed = (Math.random() - 0.5) * 2.1;
    p.seed = Math.random() * 100;

    const sR = 0.3 + (0.18 - 0.3) * sev;
    const sG = 0.34 + (0.2 - 0.34) * sev;
    const sB = 0.38 + (0.23 - 0.38) * sev;
    TMP_COLOR.setRGB(sR, sG, sB, THREE.SRGBColorSpace);
    p.r = TMP_COLOR.r;
    p.g = TMP_COLOR.g;
    p.b = TMP_COLOR.b;
    p.baseAlpha = 0.24 + sev * 0.16;
    p.ember = sev > 0.55 ? (sev - 0.55) * 1.8 : 0;
    p.sightProtect = 1.0;
  }

  spawnSmoke(pos: THREE.Vector3, dark = true, scale = 2.0): void {
    const p = this.acquireSmokePuff();
    p.pos.copy(pos);
    p.life = 0;
    p.rot = Math.random() * Math.PI * 2;
    p.rotSpeed = (Math.random() - 0.5) * 1.6;
    p.seed = Math.random() * 100;
    p.ember = 0;

    if (scale < 2.6) {
      p.vel.set((Math.random() - 0.5) * 4.4, 1.0 + Math.random() * 1.4, (Math.random() - 0.5) * 4.4);
      p.maxLife = dark ? 1.05 : 0.6;
      p.startRadius = scale * 0.2;
      p.endRadius = scale * 0.88;
      p.drag = 1.6;
      p.gravity = -0.3;
      if (dark) TMP_COLOR.setRGB(0.24, 0.26, 0.3, THREE.SRGBColorSpace);
      else TMP_COLOR.setRGB(0.84, 0.88, 0.92, THREE.SRGBColorSpace);
      p.baseAlpha = dark ? 0.46 : 0.34;
    } else {
      p.vel.set((Math.random() - 0.5) * 6.0, 3.5 + Math.random() * 5.0, (Math.random() - 0.5) * 6.0);
      p.maxLife = 1.45 + Math.random() * 0.75;
      p.startRadius = scale * 0.58;
      p.endRadius = scale * 1.85;
      p.drag = 0.8;
      p.gravity = -0.8;
      if (dark) TMP_COLOR.setRGB(0.2, 0.22, 0.26, THREE.SRGBColorSpace);
      else TMP_COLOR.setRGB(0.76, 0.82, 0.88, THREE.SRGBColorSpace);
      p.baseAlpha = dark ? 0.54 : 0.36;
    }

    p.r = TMP_COLOR.r;
    p.g = TMP_COLOR.g;
    p.b = TMP_COLOR.b;
    p.sightProtect = 0.65;
  }

  spawnExplosion(pos: THREE.Vector3, scale = 1.0): void {
    // 1. Expanding white-gold shock flash corona (substitutes for mobile Bloom)
    const flash = this.acquireFireball();
    flash.pos.copy(pos);
    flash.vel.set(0, 1.5, 0);
    flash.life = 0;
    flash.maxLife = 0.22;
    flash.startRadius = 3.2 * scale;
    flash.endRadius = 19.5 * scale;
    flash.rot = Math.random() * Math.PI * 2;
    flash.rotSpeed = 0;
    flash.seed = Math.random() * 100;
    flash.mode = 0;

    // 2. Layered turbulent plasma flame cores
    const coreCount = this.scaledCount(3);
    for (let i = 0; i < coreCount; i++) {
      const f = this.acquireFireball();
      f.pos.set(
        pos.x + (Math.random() - 0.5) * 3.4 * scale,
        pos.y + (Math.random() - 0.5) * 2.8 * scale,
        pos.z + (Math.random() - 0.5) * 3.4 * scale
      );
      f.vel.set((Math.random() - 0.5) * 8, 4 + Math.random() * 6, (Math.random() - 0.5) * 8);
      f.life = 0;
      f.maxLife = 0.36 + Math.random() * 0.18;
      f.startRadius = (2.4 + i * 0.5) * scale;
      f.endRadius = (11.5 + i * 1.4) * scale;
      f.rot = Math.random() * Math.PI * 2;
      f.rotSpeed = (Math.random() - 0.5) * 2.4;
      f.seed = Math.random() * 100;
      f.mode = 1;
    }

    // 3. Billowing volumetric FBM smoke puffs with warm combustion ember
    const smokeCount = this.scaledCount(7);
    for (let i = 0; i < smokeCount; i++) {
      const s = this.acquireSmokePuff();
      s.pos.set(
        pos.x + (Math.random() - 0.5) * 6 * scale,
        pos.y + (Math.random() - 0.5) * 5 * scale,
        pos.z + (Math.random() - 0.5) * 6 * scale
      );
      s.vel.set((Math.random() - 0.5) * 20, 6 + Math.random() * 14, (Math.random() - 0.5) * 20);
      s.life = 0;
      s.maxLife = 1.25 + Math.random() * 0.65;
      s.startRadius = 1.3 * scale;
      s.endRadius = 4.6 * scale;
      s.drag = 1.5;
      s.gravity = -1.2;
      s.rot = Math.random() * Math.PI * 2;
      s.rotSpeed = (Math.random() - 0.5) * 1.4;
      s.seed = Math.random() * 100;
      if (i < 2) TMP_COLOR.setRGB(0.32, 0.22, 0.17, THREE.SRGBColorSpace);
      else TMP_COLOR.setRGB(0.18, 0.2, 0.24, THREE.SRGBColorSpace);
      s.r = TMP_COLOR.r;
      s.g = TMP_COLOR.g;
      s.b = TMP_COLOR.b;
      s.baseAlpha = 0.58;
      s.ember = 0.85;
      s.sightProtect = 0.85;
    }

    // 4. Irregular tumbling alloy shards (InstancedMesh, zero blocky sky rectangles)
    const debrisCount = this.scaledCount(10);
    for (let i = 0; i < debrisCount; i++) {
      const d = this.acquireDebris();
      d.pos.copy(pos);
      d.vel.set(
        (Math.random() - 0.5) * 72,
        (Math.random() - 0.25) * 58,
        (Math.random() - 0.5) * 72
      );
      d.rot.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      d.angVel.set(
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10,
        (Math.random() - 0.5) * 10
      );
      d.life = 0;
      d.maxLife = 1.15 + Math.random() * 0.65;
      d.scale = (0.75 + Math.random() * 0.65) * Math.min(1.6, scale);
      d.colorIdx = Math.floor(Math.random() * DEBRIS_COLORS.length);
    }
  }

  /**
   * Pacific sea-impact white water column + crown spray plumes.
   */
  spawnWaterSplash(pos: THREE.Vector3, scale = 1.0): void {
    // 1. Central tall surging white column
    const main = this.acquireWater();
    main.pos.set(pos.x, 0.15, pos.z);
    main.vel.set(0, 0, 0);
    main.life = 0;
    main.maxLife = 0.72 + scale * 0.36;
    main.startWidth = 1.45 * scale;
    main.endWidth = 4.9 * scale;
    main.maxHeight = 16.0 * scale;
    main.seed = Math.random() * 100;
    main.kind = 0;

    // 2. Crown spray plumes around column base
    const sidePlumes = scale >= 1.1 ? this.scaledCount(4) : this.scaledCount(2);
    for (let i = 0; i < sidePlumes; i++) {
      const ang = (i / Math.max(1, sidePlumes)) * Math.PI * 2 + Math.random() * 0.6;
      const spread = 1.4 * scale;
      const sp = this.acquireWater();
      sp.pos.set(pos.x + Math.cos(ang) * spread, 0.15, pos.z + Math.sin(ang) * spread);
      sp.vel.set(Math.cos(ang) * 4.5 * scale, 0, Math.sin(ang) * 4.5 * scale);
      sp.life = 0;
      sp.maxLife = 0.56 + scale * 0.25 + Math.random() * 0.14;
      sp.startWidth = 1.15 * scale;
      sp.endWidth = 3.8 * scale;
      sp.maxHeight = (8.5 + Math.random() * 4.8) * scale;
      sp.seed = Math.random() * 100;
      sp.kind = 0;
    }

    // 3. Soft expanding sea-spray mist ring for rocket/aircraft/player sea impacts
    if (scale >= 1.1) {
      const mistCount = this.scaledCount(2);
      for (let i = 0; i < mistCount; i++) {
        const m = this.acquireWater();
        m.pos.set(
          pos.x + (Math.random() - 0.5) * 4.2 * scale,
          1.2 + Math.random() * 1.4,
          pos.z + (Math.random() - 0.5) * 4.2 * scale
        );
        m.vel.set((Math.random() - 0.5) * 5.0, 2.2 + Math.random() * 2.0, (Math.random() - 0.5) * 5.0);
        m.life = 0;
        m.maxLife = 0.85 + scale * 0.22;
        m.startWidth = 2.4 * scale;
        m.endWidth = 7.4 * scale;
        m.maxHeight = 0;
        m.seed = Math.random() * 100;
        m.kind = 1;
      }
    }
  }

  /**
   * Low-altitude sea-skimming mist kicked up beneath aircraft wingtips (never blocks gunsight).
   */
  spawnSeaSkimMist(
    aircraftPos: THREE.Vector3,
    forward: THREE.Vector3,
    right: THREE.Vector3,
    speed: number,
    intensity01: number
  ): void {
    const inten = Math.max(0.15, Math.min(1, intensity01));
    for (let side = -1; side <= 1; side += 2) {
      const m = this.acquireWater();
      m.pos.set(
        aircraftPos.x + right.x * side * 3.4 - forward.x * 4.5,
        0.38,
        aircraftPos.z + right.z * side * 3.4 - forward.z * 4.5
      );
      m.vel.set(
        right.x * side * (4.2 + inten * 3.6) - forward.x * speed * 0.08,
        0.9 + inten * 1.1,
        right.z * side * (4.2 + inten * 3.6) - forward.z * speed * 0.08
      );
      m.life = 0;
      m.maxLife = 0.45 + inten * 0.24;
      m.startWidth = 0.9 + inten * 0.65;
      m.endWidth = 3.1 + inten * 1.9;
      m.maxHeight = 0;
      m.seed = Math.random() * 100;
      m.kind = 1;
    }
  }

  update(
    dt: number,
    cameraPos?: THREE.Vector3,
    isOpenWater?: (x: number, z: number) => boolean
  ): void {
    if (this.debrisSplashCooldown > 0) {
      this.debrisSplashCooldown = Math.max(0, this.debrisSplashCooldown - dt);
    }
    this.updateSmoke(dt, cameraPos);
    this.updateFireballs(dt);
    this.updateSparks(dt);
    this.updateDebris(dt, isOpenWater);
    this.updateWater(dt);
  }

  private updateSmoke(dt: number, cameraPos?: THREE.Vector3): void {
    const camX = cameraPos ? cameraPos.x : 0;
    const camY = cameraPos ? cameraPos.y : 0;
    const camZ = cameraPos ? cameraPos.z : 0;
    let activeCount = 0;

    for (let i = 0; i < MAX_SMOKE; i++) {
      const p = this.smokePool[i];
      if (!p.active) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.active = false;
        continue;
      }
      const damp = Math.exp(-p.drag * dt);
      p.vel.multiplyScalar(damp);
      p.vel.y -= p.gravity * dt;
      p.pos.addScaledVector(p.vel, dt);
      p.rot += p.rotSpeed * dt;

      const dx = p.pos.x - camX;
      const dy = p.pos.y - camY;
      const dz = p.pos.z - camZ;
      p.distSq = dx * dx + dy * dy + dz * dz;
      this.smokeActiveIndices[activeCount++] = i;
    }

    if (activeCount === 0) {
      this.smokeInstGeo.instanceCount = 0;
      this.smokeMesh.visible = false;
      return;
    }

    for (let i = 1; i < activeCount; i++) {
      const keyIdx = this.smokeActiveIndices[i];
      const keyDist = this.smokePool[keyIdx].distSq;
      let j = i - 1;
      while (j >= 0 && this.smokePool[this.smokeActiveIndices[j]].distSq < keyDist) {
        this.smokeActiveIndices[j + 1] = this.smokeActiveIndices[j];
        j--;
      }
      this.smokeActiveIndices[j + 1] = keyIdx;
    }

    const offArr = this.smokeOffsetAttr.array as Float32Array;
    const parArr = this.smokeParamsAttr.array as Float32Array;
    const styArr = this.smokeStyleAttr.array as Float32Array;
    const extArr = this.smokeExtraAttr.array as Float32Array;

    for (let slot = 0; slot < activeCount; slot++) {
      const p = this.smokePool[this.smokeActiveIndices[slot]];
      const age = Math.min(1, p.life / p.maxLife);
      const easeOut = 1 - (1 - age) * (1 - age);
      const radius = p.startRadius + (p.endRadius - p.startRadius) * easeOut;

      const o4 = slot * 4;
      offArr[o4] = p.pos.x;
      offArr[o4 + 1] = p.pos.y;
      offArr[o4 + 2] = p.pos.z;
      offArr[o4 + 3] = radius;

      parArr[o4] = age;
      parArr[o4 + 1] = p.rot;
      parArr[o4 + 2] = p.seed;
      parArr[o4 + 3] = 0;

      styArr[o4] = p.r;
      styArr[o4 + 1] = p.g;
      styArr[o4 + 2] = p.b;
      styArr[o4 + 3] = p.baseAlpha;

      const o2 = slot * 2;
      extArr[o2] = p.ember;
      extArr[o2 + 1] = p.sightProtect;
    }

    this.smokeInstGeo.instanceCount = activeCount;
    this.smokeMesh.visible = true;
    this.smokeOffsetAttr.needsUpdate = true;
    this.smokeParamsAttr.needsUpdate = true;
    this.smokeStyleAttr.needsUpdate = true;
    this.smokeExtraAttr.needsUpdate = true;
  }

  private updateFireballs(dt: number): void {
    const posArr = this.firePosRadAttr.array as Float32Array;
    const parArr = this.fireParamsAttr.array as Float32Array;
    let activeCount = 0;

    for (let i = 0; i < MAX_FIREBALLS; i++) {
      const f = this.firePool[i];
      if (!f.active) continue;
      f.life += dt;
      if (f.life >= f.maxLife) {
        f.active = false;
        continue;
      }
      f.pos.addScaledVector(f.vel, dt);
      f.rot += f.rotSpeed * dt;
      const age = Math.min(1, f.life / f.maxLife);
      const easeOut = 1 - (1 - age) * (1 - age);
      const radius = f.startRadius + (f.endRadius - f.startRadius) * easeOut;

      const o = activeCount * 4;
      posArr[o] = f.pos.x;
      posArr[o + 1] = f.pos.y;
      posArr[o + 2] = f.pos.z;
      posArr[o + 3] = radius;
      parArr[o] = age;
      parArr[o + 1] = f.rot;
      parArr[o + 2] = f.seed;
      parArr[o + 3] = f.mode;
      activeCount++;
    }

    this.fireInstGeo.instanceCount = activeCount;
    this.fireMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      this.firePosRadAttr.needsUpdate = true;
      this.fireParamsAttr.needsUpdate = true;
    }
  }

  private updateSparks(dt: number): void {
    const posArr = this.sparkPosLenAttr.array as Float32Array;
    const dirArr = this.sparkDirAgeAttr.array as Float32Array;
    let activeCount = 0;

    for (let i = 0; i < MAX_SPARKS; i++) {
      const s = this.sparkPool[i];
      if (!s.active) continue;
      s.life += dt;
      if (s.life >= s.maxLife) {
        s.active = false;
        continue;
      }
      s.vel.y -= s.gravity * dt;
      s.pos.addScaledVector(s.vel, dt);
      if (s.vel.lengthSq() > 0.01) {
        s.dir.copy(s.vel).normalize();
      }
      const age = Math.min(1, s.life / s.maxLife);
      const o = activeCount * 4;
      posArr[o] = s.pos.x;
      posArr[o + 1] = s.pos.y;
      posArr[o + 2] = s.pos.z;
      posArr[o + 3] = s.length * (1.0 - age * 0.35);
      dirArr[o] = s.dir.x;
      dirArr[o + 1] = s.dir.y;
      dirArr[o + 2] = s.dir.z;
      dirArr[o + 3] = age;
      activeCount++;
    }

    this.sparkInstGeo.instanceCount = activeCount;
    this.sparkMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      this.sparkPosLenAttr.needsUpdate = true;
      this.sparkDirAgeAttr.needsUpdate = true;
    }
  }

  private updateDebris(dt: number, isOpenWater?: (x: number, z: number) => boolean): void {
    let activeCount = 0;
    for (let i = 0; i < MAX_DEBRIS; i++) {
      const d = this.debrisPool[i];
      if (!d.active) continue;
      d.life += dt;
      if (d.life >= d.maxLife) {
        d.active = false;
        continue;
      }
      d.vel.y -= 38 * dt;
      d.pos.addScaledVector(d.vel, dt);
      d.rot.x += d.angVel.x * dt;
      d.rot.y += d.angVel.y * dt;
      d.rot.z += d.angVel.z * dt;

      if (d.pos.y <= 0.3) {
        d.active = false;
        if ((!isOpenWater || isOpenWater(d.pos.x, d.pos.z)) && this.debrisSplashCooldown <= 0) {
          this.debrisSplashCooldown = 0.08;
          this.tmpSplashPos.set(d.pos.x, 0.1, d.pos.z);
          this.spawnWaterSplash(this.tmpSplashPos, 0.34);
        }
        continue;
      }

      const age = Math.min(1, d.life / d.maxLife);
      const shrink = age > 0.7 ? 1.0 - (age - 0.7) / 0.3 : 1.0;
      const sc = d.scale * shrink;
      this.tmpQuat.setFromEuler(d.rot);
      this.tmpScale.setScalar(sc);
      this.tmpMatrix.compose(d.pos, this.tmpQuat, this.tmpScale);
      this.debrisMesh.setMatrixAt(activeCount, this.tmpMatrix);
      this.debrisMesh.setColorAt(activeCount, DEBRIS_COLORS[d.colorIdx]);
      activeCount++;
    }

    this.debrisMesh.count = activeCount;
    this.debrisMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      this.debrisMesh.instanceMatrix.needsUpdate = true;
      if (this.debrisMesh.instanceColor) {
        this.debrisMesh.instanceColor.needsUpdate = true;
      }
    }
  }

  private updateWater(dt: number): void {
    const posArr = this.waterPosWidthAttr.array as Float32Array;
    const parArr = this.waterParamsAttr.array as Float32Array;
    let activeCount = 0;

    for (let i = 0; i < MAX_WATER; i++) {
      const w = this.waterPool[i];
      if (!w.active) continue;
      w.life += dt;
      if (w.life >= w.maxLife) {
        w.active = false;
        continue;
      }
      w.pos.addScaledVector(w.vel, dt);
      const age = Math.min(1, w.life / w.maxLife);
      const easeOut = 1 - (1 - age) * (1 - age);
      const halfW = w.startWidth + (w.endWidth - w.startWidth) * easeOut;

      let h = 0;
      if (w.kind < 0.5) {
        // Rapid upward burst followed by gentle gravity collapse
        const rise = age < 0.28 ? Math.sin((age / 0.28) * Math.PI * 0.5) : 1.0 - Math.pow((age - 0.28) / 0.72, 1.5) * 0.42;
        h = w.maxHeight * Math.max(0.18, rise);
      }

      const o = activeCount * 4;
      posArr[o] = w.pos.x;
      posArr[o + 1] = w.pos.y;
      posArr[o + 2] = w.pos.z;
      posArr[o + 3] = halfW;
      parArr[o] = age;
      parArr[o + 1] = h;
      parArr[o + 2] = w.seed;
      parArr[o + 3] = w.kind;
      activeCount++;
    }

    this.waterInstGeo.instanceCount = activeCount;
    this.waterMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      this.waterPosWidthAttr.needsUpdate = true;
      this.waterParamsAttr.needsUpdate = true;
    }
  }

  reset(): void {
    for (let i = 0; i < MAX_SMOKE; i++) this.smokePool[i].active = false;
    for (let i = 0; i < MAX_FIREBALLS; i++) this.firePool[i].active = false;
    for (let i = 0; i < MAX_SPARKS; i++) this.sparkPool[i].active = false;
    for (let i = 0; i < MAX_DEBRIS; i++) this.debrisPool[i].active = false;
    for (let i = 0; i < MAX_WATER; i++) this.waterPool[i].active = false;

    this.debrisSplashCooldown = 0;
    this.smokeInstGeo.instanceCount = 0;
    this.fireInstGeo.instanceCount = 0;
    this.sparkInstGeo.instanceCount = 0;
    this.debrisMesh.count = 0;
    this.waterInstGeo.instanceCount = 0;

    this.smokeMesh.visible = false;
    this.fireMesh.visible = false;
    this.sparkMesh.visible = false;
    this.debrisMesh.visible = false;
    this.waterMesh.visible = false;
  }

  dispose(): void {
    this.scene.remove(this.smokeMesh);
    this.smokeInstGeo.dispose();
    this.smokeShaderMat.dispose();

    this.scene.remove(this.fireMesh);
    this.fireInstGeo.dispose();
    this.fireMat.dispose();

    this.scene.remove(this.sparkMesh);
    this.sparkInstGeo.dispose();
    this.sparkMat.dispose();

    this.scene.remove(this.debrisMesh);
    this.debrisGeo.dispose();
    this.debrisMat.dispose();

    this.scene.remove(this.waterMesh);
    this.waterInstGeo.dispose();
    this.waterMat.dispose();
  }
}
