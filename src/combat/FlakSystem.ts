import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { ObjectPool, type Poolable } from '../core/ObjectPool';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import type { Ship } from '../ships/Ship';
import type { EffectsSystem } from './EffectsSystem';

interface FlakBurst extends Poolable {
  active: boolean;
  pos: THREE.Vector3;
  timer: number;
  warnSec: number;
  seed: number;
}

const MAX_ACTIVE_FLAK = 8;
const ENGAGE_RANGE = 1480;

const FLAK_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aFlakPosRad; // xyz world center, w billboard radius
  attribute vec4 aFlakParams; // x progress 0..1, y seed

  varying vec2 vQuad;
  varying float vProgress;
  varying float vSeed;

  void main() {
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 wp = aFlakPosRad.xyz + (camRight * position.x + camUp * position.y) * aFlakPosRad.w;

    vQuad = position.xy;
    vProgress = aFlakParams.x;
    vSeed = aFlakParams.y;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

const FLAK_FRAGMENT_SHADER = /* glsl */ `
  varying vec2 vQuad;
  varying float vProgress;
  varying float vSeed;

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

  void main() {
    float r = length(vQuad);
    if (r >= 1.0) discard;

    // 1. Contracting anti-aliased warning ring (amber -> coral-red)
    float ringR = mix(0.86, 0.42, vProgress);
    float ringDist = abs(r - ringR);
    float ringAlpha = (1.0 - smoothstep(0.035, 0.115, ringDist)) * (0.28 + vProgress * 0.56);
    vec3 ringCol = vProgress > 0.65 ? vec3(1.0, 0.37, 0.30) : vec3(1.0, 0.70, 0.40);

    // 2. Expanding FBM-eroded dark flak-smoke telegraph puff
    float n = vnoise(vQuad * 3.1 + vec2(vSeed * 9.1, vSeed * 4.3)) * 0.65
            + vnoise(vQuad * 6.4 + 2.7) * 0.35;
    float coreR = mix(0.24, 0.58, vProgress);
    float coreEdge = smoothstep(coreR, coreR * 0.18, r + (n - 0.5) * 0.18);
    float coreAlpha = coreEdge * (0.14 + vProgress * 0.32);
    vec3 coreCol = vec3(0.23, 0.17, 0.14);

    float outA = clamp(coreAlpha + ringAlpha * (1.0 - coreAlpha * 0.35), 0.0, 0.90);
    if (outA <= 0.01) discard;
    vec3 col = mix(coreCol, ringCol, clamp(ringAlpha / max(outA, 0.001), 0.0, 1.0));
    gl_FragColor = vec4(col, outA);
  }
`;

/**
 * Ship-triggered Flak anti-aircraft burst system (V3 §8.3 & §14):
 * Rendered as 1 single GPU-instanced billboard Draw Call (0 when idle).
 */
export class FlakSystem {
  private readonly scene: THREE.Scene;
  private readonly pool: ObjectPool<FlakBurst>;
  private readonly instGeo: THREE.InstancedBufferGeometry;
  private readonly flakMat: THREE.ShaderMaterial;
  private readonly flakMesh: THREE.Mesh;
  private readonly posRadAttr: THREE.InstancedBufferAttribute;
  private readonly paramsAttr: THREE.InstancedBufferAttribute;
  private spawnTimer = 1.6;

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.pool = new ObjectPool<FlakBurst>(MAX_ACTIVE_FLAK, () => ({
      active: false,
      pos: new THREE.Vector3(),
      timer: 0,
      warnSec: BALANCE.FLAK.warningSec,
      seed: 0,
    }));

    const basePlane = new THREE.PlaneGeometry(2, 2);
    this.instGeo = new THREE.InstancedBufferGeometry();
    this.instGeo.index = basePlane.index;
    this.instGeo.attributes.position = basePlane.attributes.position;
    this.instGeo.attributes.uv = basePlane.attributes.uv;
    this.instGeo.instanceCount = 0;
    basePlane.dispose();

    this.posRadAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_ACTIVE_FLAK * 4), 4);
    this.paramsAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_ACTIVE_FLAK * 4), 4);
    this.posRadAttr.setUsage(THREE.DynamicDrawUsage);
    this.paramsAttr.setUsage(THREE.DynamicDrawUsage);
    this.instGeo.setAttribute('aFlakPosRad', this.posRadAttr);
    this.instGeo.setAttribute('aFlakParams', this.paramsAttr);

    this.flakMat = new THREE.ShaderMaterial({
      vertexShader: FLAK_VERTEX_SHADER,
      fragmentShader: FLAK_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      fog: false,
      lights: false,
    });

    this.flakMesh = new THREE.Mesh(this.instGeo, this.flakMat);
    this.flakMesh.frustumCulled = false;
    this.flakMesh.renderOrder = 3;
    this.flakMesh.visible = false;
    this.scene.add(this.flakMesh);
  }

  reset(): void {
    this.spawnTimer = 1.6;
    this.pool.releaseAll(() => {});
    this.instGeo.instanceCount = 0;
    this.flakMesh.visible = false;
  }

  update(
    dt: number,
    player: PlayerAircraft,
    ships: readonly Ship[],
    effects: EffectsSystem,
    events: EventBus,
    ridgeFlakActive = false
  ): void {
    const cfg = BALANCE.FLAK;

    let threateningShips = 0;
    if (player.alive) {
      for (let i = 0; i < ships.length; i++) {
        const s = ships[i];
        if (s.alive && s.position.distanceTo(player.flight.position) <= ENGAGE_RANGE) {
          threateningShips++;
        }
      }
      if (ridgeFlakActive) {
        threateningShips += 2;
      }
    }

    if (threateningShips > 0) {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) {
        const range = cfg.intervalMaxSec - cfg.intervalMinSec;
        const baseInterval = cfg.intervalMinSec + Math.random() * range;
        this.spawnTimer = Math.max(1.2, baseInterval - Math.min(0.5, (threateningShips - 1) * 0.16));
        this.spawnAhead(player);
      }
    }

    const radiusSq = cfg.blastRadius * cfg.blastRadius;
    const baseRadius = cfg.blastRadius * 0.72;
    const posArr = this.posRadAttr.array as Float32Array;
    const parArr = this.paramsAttr.array as Float32Array;
    let activeCount = 0;

    this.pool.forEachActive((burst) => {
      burst.timer += dt;
      const t = Math.min(1, burst.timer / burst.warnSec);

      if (burst.timer >= burst.warnSec) {
        this.pool.release(burst);
        effects.spawnExplosion(burst.pos, 0.9);
        effects.spawnSmoke(burst.pos, true, 2.6);

        if (player.alive && player.flight.position.distanceToSquared(burst.pos) <= radiusSq) {
          const applied = player.applyDamage(cfg.damage, false);
          if (applied) {
            events.emit('playerDamaged', {
              damage: cfg.damage,
              remainingHp: player.hp,
              reason: 'flak',
            });
            if (!player.alive) {
              effects.spawnExplosion(player.flight.position, 1.5);
              events.emit('sortieEnd', { victory: false, reason: 'hp' });
            }
          }
        }
        return;
      }

      const o = activeCount * 4;
      posArr[o] = burst.pos.x;
      posArr[o + 1] = burst.pos.y;
      posArr[o + 2] = burst.pos.z;
      posArr[o + 3] = baseRadius;
      parArr[o] = t;
      parArr[o + 1] = burst.seed;
      parArr[o + 2] = 0;
      parArr[o + 3] = 0;
      activeCount++;
    });

    this.instGeo.instanceCount = activeCount;
    this.flakMesh.visible = activeCount > 0;
    if (activeCount > 0) {
      this.posRadAttr.needsUpdate = true;
      this.paramsAttr.needsUpdate = true;
    }
  }

  private spawnAhead(player: PlayerAircraft): void {
    const b = this.pool.acquire();
    if (!b) return;

    const leadSec = 0.65 + Math.random() * 0.45;
    b.pos.copy(player.flight.position).addScaledVector(player.flight.velocity, leadSec);
    const offsetAngle = Math.random() * Math.PI * 2;
    const offsetDist = 26 + Math.random() * 32;
    b.pos.x += Math.cos(offsetAngle) * offsetDist;
    b.pos.y += (Math.random() - 0.5) * 28;
    b.pos.z += Math.sin(offsetAngle) * offsetDist;
    b.pos.y = Math.max(22, Math.min(BALANCE.PLAYER.maxAltitude - 20, b.pos.y));

    b.timer = 0;
    b.warnSec = BALANCE.FLAK.warningSec;
    b.seed = Math.random() * 100;
  }

  get activeCount(): number {
    return this.pool.activeCount;
  }

  dispose(): void {
    this.scene.remove(this.flakMesh);
    this.instGeo.dispose();
    this.flakMat.dispose();
  }
}
