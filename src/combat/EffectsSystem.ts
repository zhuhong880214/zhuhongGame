import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { ObjectPool, type Poolable } from '../core/ObjectPool';

interface Particle extends Poolable {
  active: boolean;
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  startScale: number;
  endScale: number;
  gravity: number;
}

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

const MAX_SMOKE = 260;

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
    vec3 camUp    = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);

    float cs = cos(aParams.y);
    float sn = sin(aParams.y);
    vec2 rotXY = vec2(
      position.x * cs - position.y * sn,
      position.x * sn + position.y * cs
    );

    vec3 centerWorld = aOffset.xyz;
    vec3 worldPos = centerWorld + (camRight * rotXY.x + camUp * rotXY.y) * aOffset.w;

    // Project real sun direction into billboard plane for volumetric self-shadowing
    vSun2D = normalize(vec2(dot(uSunDir, camRight), dot(uSunDir, camUp)) + vec2(0.001, 0.35));

    // Sightline & near-camera dissolve so damage smoke never blocks gunsight or lens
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

  void main() {
    float r2 = dot(vQuad, vQuad);
    if (r2 >= 1.0 || vAlphaScale <= 0.004) discard;

    // Swirling domain-warped FBM for wispy, silky smoke filaments
    vec2 p = vQuad * 1.9 + vec2(vSeed * 13.7, vSeed * 7.3);
    vec2 drift = vec2(vAge * 0.65, -vAge * 0.45);
    vec2 warp = vec2(
      fbm4(p + drift + vec2(0.0, 2.4)),
      fbm4(p - drift + vec2(5.2, 1.3))
    );
    float n = fbm4(p + (warp - 0.5) * 1.15 + drift * 0.7);

    // Evaporating filament erosion over lifetime (avoids hard spherical blob edges)
    float radial = pow(max(0.0, 1.0 - r2), 1.45);
    float rawD = radial * (0.36 + 0.90 * n);
    float fadeIn = smoothstep(0.0, 0.08, vAge);
    float erode = vAge * 0.40;
    float density = fadeIn
      * smoothstep(0.09 + erode, 0.66 + erode * 0.32, rawD)
      * (1.0 - smoothstep(0.70, 1.0, vAge));

    float alpha = clamp(density * vStyle.a * vAlphaScale, 0.0, 0.88);
    if (alpha <= 0.004) discard;

    // Pseudo-volumetric 3D billowing self-shadowing toward real sun
    float domeLit = clamp(0.5 + 0.5 * dot(vQuad, vSun2D) + (n - 0.48) * 0.55, 0.0, 1.0);
    vec3 shadowCol = vStyle.rgb * 0.48;
    vec3 litCol = vStyle.rgb * 1.38 + uSunColor * 0.10;
    vec3 col = mix(shadowCol, litCol, smoothstep(0.18, 0.86, domeLit));

    // Brief warm combustion ember glow right at exhaust exit on severe damage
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

const TMP_COLOR = new THREE.Color();

/**
 * Pooled lightweight particle system for hit sparks, explosions, debris,
 * and a single 1-Draw-Call instanced GLSL volumetric FBM billowing smoke shader
 * with near-camera & center-gunsight sightline protection.
 */
export class EffectsSystem {
  private readonly scene: THREE.Scene;
  private readonly sparks: ObjectPool<Particle>;
  private readonly explosions: ObjectPool<Particle>;
  private readonly debris: ObjectPool<Particle>;

  private readonly sparkGeo: THREE.BoxGeometry;
  private readonly explosionGeo: THREE.SphereGeometry;
  private readonly debrisGeo: THREE.BoxGeometry;

  private readonly sparkMat: THREE.MeshBasicMaterial;
  private readonly explosionMat: THREE.MeshBasicMaterial;
  private readonly debrisMat: THREE.MeshBasicMaterial;

  // Instanced GLSL volumetric FBM smoke (1 Draw Call for up to 260 puffs)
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

  constructor(scene: THREE.Scene, sunDirection?: THREE.Vector3) {
    this.scene = scene;

    this.sparkGeo = new THREE.BoxGeometry(0.45, 0.45, 1.6);
    this.explosionGeo = new THREE.SphereGeometry(1.0, 10, 8);
    this.debrisGeo = new THREE.BoxGeometry(0.9, 0.25, 1.4);

    this.sparkMat = new THREE.MeshBasicMaterial({ color: 0xffd166 });
    this.explosionMat = new THREE.MeshBasicMaterial({
      color: 0xff7b29,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    this.debrisMat = new THREE.MeshBasicMaterial({ color: 0x2f3b32 });

    this.sparks = this.makePool(BALANCE.EFFECTS.maxSparks, this.sparkGeo, this.sparkMat);
    this.explosions = this.makePool(BALANCE.EFFECTS.maxExplosions, this.explosionGeo, this.explosionMat);
    this.debris = this.makePool(BALANCE.EFFECTS.maxDebris, this.debrisGeo, this.debrisMat);

    // Preallocate smoke particle pool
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

    const basePlane = new THREE.PlaneGeometry(2, 2);
    this.smokeInstGeo = new THREE.InstancedBufferGeometry();
    this.smokeInstGeo.index = basePlane.index;
    this.smokeInstGeo.attributes.position = basePlane.attributes.position;
    this.smokeInstGeo.attributes.uv = basePlane.attributes.uv;
    this.smokeInstGeo.instanceCount = 0;
    basePlane.dispose();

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

    const sunDir = sunDirection ? sunDirection.clone().normalize() : new THREE.Vector3(0.32, 0.72, -0.62).normalize();
    const fogColor =
      scene.fog instanceof THREE.Fog
        ? scene.fog.color.clone()
        : new THREE.Color(BALANCE.WORLD.fogColor);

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
    this.scene.add(this.smokeMesh);
  }

  private makePool(count: number, geo: THREE.BufferGeometry, mat: THREE.Material): ObjectPool<Particle> {
    return new ObjectPool<Particle>(count, () => {
      const mesh = new THREE.Mesh(geo, mat.clone());
      mesh.visible = false;
      this.scene.add(mesh);
      return {
        active: false,
        mesh,
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 1,
        startScale: 1,
        endScale: 0,
        gravity: 0,
      };
    });
  }

  private acquireSmokePuff(): SmokePuff {
    for (let i = 0; i < MAX_SMOKE; i++) {
      const idx = (this.smokeCursor + i) % MAX_SMOKE;
      if (!this.smokePool[idx].active) {
        this.smokeCursor = (idx + 1) % MAX_SMOKE;
        this.smokePool[idx].active = true;
        return this.smokePool[idx];
      }
    }
    // Recycle oldest slot smoothly if saturated
    let oldest = 0;
    let oldestFrac = -1;
    for (let i = 0; i < MAX_SMOKE; i++) {
      const frac = this.smokePool[i].life / Math.max(0.001, this.smokePool[i].maxLife);
      if (frac > oldestFrac) {
        oldestFrac = frac;
        oldest = i;
      }
    }
    const p = this.smokePool[oldest];
    p.active = true;
    return p;
  }

  spawnHitSparks(pos: THREE.Vector3, count = 6): void {
    for (let i = 0; i < count; i++) {
      const p = this.sparks.acquire();
      if (!p) break;
      p.mesh.position.copy(pos);
      p.vel.set(
        (Math.random() - 0.5) * 65,
        (Math.random() - 0.5) * 65,
        (Math.random() - 0.5) * 65
      );
      p.life = 0;
      p.maxLife = 0.22 + Math.random() * 0.16;
      p.startScale = 1.2;
      p.endScale = 0.1;
      p.gravity = 18;
      p.mesh.scale.setScalar(p.startScale);
      p.mesh.visible = true;
    }
  }

  /**
   * Fine cowling-exhaust damage smoke ribbon tailored for the player aircraft:
   * flows sideways and downward with propwash so it stays completely below the gunsight.
   */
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

    // Oily blue-charcoal soot at high damage, softer misty grey at light damage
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

  /**
   * General volumetric smoke emitter for enemy fighters, rockets, flak bursts, and burning ships.
   */
  spawnSmoke(pos: THREE.Vector3, dark = true, scale = 2.0): void {
    const p = this.acquireSmokePuff();
    p.pos.copy(pos);
    p.life = 0;
    p.rot = Math.random() * Math.PI * 2;
    p.rotSpeed = (Math.random() - 0.5) * 1.6;
    p.seed = Math.random() * 100;
    p.ember = 0;

    if (scale < 2.6) {
      // Nimble aircraft / rocket trails: fine realistic wispy puffs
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
      // Ship fires / funnel stacks / flak puffs: billowing sunlit volume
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
    // Core fireball
    const core = this.explosions.acquire();
    if (core) {
      core.mesh.position.copy(pos);
      core.vel.set(0, 6, 0);
      core.life = 0;
      core.maxLife = 0.55;
      core.startScale = 2.6 * scale;
      core.endScale = 16.0 * scale;
      core.gravity = 0;
      const mat = core.mesh.material as THREE.MeshBasicMaterial;
      mat.color.setHex(0xff8c2b);
      mat.opacity = 0.92;
      core.mesh.scale.setScalar(core.startScale);
      core.mesh.visible = true;
    }

    // 7 billowing volumetric FBM smoke puffs with warm ember flash
    for (let i = 0; i < 7; i++) {
      const s = this.acquireSmokePuff();
      s.pos.set(
        pos.x + (Math.random() - 0.5) * 6 * scale,
        pos.y + (Math.random() - 0.5) * 5 * scale,
        pos.z + (Math.random() - 0.5) * 6 * scale
      );
      s.vel.set(
        (Math.random() - 0.5) * 20,
        6 + Math.random() * 14,
        (Math.random() - 0.5) * 20
      );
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

    // Falling debris chunks
    for (let i = 0; i < 10; i++) {
      const d = this.debris.acquire();
      if (!d) break;
      d.mesh.position.copy(pos);
      d.vel.set(
        (Math.random() - 0.5) * 75,
        (Math.random() - 0.25) * 60,
        (Math.random() - 0.5) * 75
      );
      d.life = 0;
      d.maxLife = 1.2 + Math.random() * 0.7;
      d.startScale = 1.4 * scale;
      d.endScale = 0.6 * scale;
      d.gravity = 38;
      d.mesh.rotation.set(Math.random() * 3, Math.random() * 3, Math.random() * 3);
      d.mesh.scale.setScalar(d.startScale);
      d.mesh.visible = true;
    }
  }

  update(dt: number, cameraPos?: THREE.Vector3): void {
    this.updatePool(this.sparks, dt, false, false);
    this.updatePool(this.explosions, dt, true, false);
    this.updatePool(this.debris, dt, false, true);
    this.updateSmoke(dt, cameraPos);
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

    // Back-to-front insertion sort on preallocated index array (zero GC)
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
    if (activeCount > 0) {
      this.smokeOffsetAttr.needsUpdate = true;
      this.smokeParamsAttr.needsUpdate = true;
      this.smokeStyleAttr.needsUpdate = true;
      this.smokeExtraAttr.needsUpdate = true;
    }
  }

  private updatePool(pool: ObjectPool<Particle>, dt: number, fade: boolean, spin: boolean): void {
    pool.forEachActive((p) => {
      p.life += dt;
      if (p.life >= p.maxLife) {
        p.mesh.visible = false;
        pool.release(p);
        return;
      }
      const t = p.life / p.maxLife;
      p.vel.y -= p.gravity * dt;
      p.mesh.position.addScaledVector(p.vel, dt);
      const scale = p.startScale + (p.endScale - p.startScale) * t;
      p.mesh.scale.setScalar(scale);

      if (spin) {
        p.mesh.rotation.x += dt * 5.2;
        p.mesh.rotation.y += dt * 4.1;
      }
      if (fade) {
        const mat = p.mesh.material as THREE.MeshBasicMaterial;
        mat.opacity = Math.max(0, (1 - t) * 0.85);
      }
    });
  }

  reset(): void {
    const hide = (p: Particle): void => {
      p.mesh.visible = false;
    };
    this.sparks.releaseAll(hide);
    this.explosions.releaseAll(hide);
    this.debris.releaseAll(hide);
    for (let i = 0; i < MAX_SMOKE; i++) {
      this.smokePool[i].active = false;
    }
    this.smokeInstGeo.instanceCount = 0;
  }

  dispose(): void {
    const cleanPool = (pool: ObjectPool<Particle>): void => {
      for (const p of pool.getAll()) {
        this.scene.remove(p.mesh);
        (p.mesh.material as THREE.Material).dispose();
      }
    };
    cleanPool(this.sparks);
    cleanPool(this.explosions);
    cleanPool(this.debris);

    this.scene.remove(this.smokeMesh);
    this.smokeInstGeo.dispose();
    this.smokeShaderMat.dispose();

    this.sparkGeo.dispose();
    this.explosionGeo.dispose();
    this.debrisGeo.dispose();
    this.sparkMat.dispose();
    this.explosionMat.dispose();
    this.debrisMat.dispose();
  }
}
