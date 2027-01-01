import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { EventBus } from '../core/EventBus';
import { ObjectPool, type Poolable } from '../core/ObjectPool';
import type { EnemyAircraft } from '../aircraft/EnemyAircraft';
import type { PlayerAircraft } from '../aircraft/PlayerAircraft';
import type { Ship } from '../ships/Ship';
import { DamageSystem } from './DamageSystem';
import type { EffectsSystem } from './EffectsSystem';
import { computeLeadPoint } from './LeadCalculator';
import { MachineGun } from './MachineGun';
import type { ProjectileFaction, ProjectileItem } from './Projectile';
import { RocketLauncher } from './Rocket';

const UP_AXIS = new THREE.Vector3(0, 1, 0);
const ROCKET_SPEED = 240; // m/s relative to shooter (strictly unguided)
const MAX_TRACERS = BALANCE.WEAPONS.MACHINE_GUN.poolSize + 80;
const MAX_ROCKETS = 16;

interface ActiveRocket extends Poolable {
  active: boolean;
  faction: 'player' | 'ally';
  damage: number;
  pos: THREE.Vector3;
  prevPos: THREE.Vector3;
  vel: THREE.Vector3;
  quat: THREE.Quaternion;
  life: number;
  maxLife: number;
  smokeTimer: number;
}

const TRACER_VERTEX_SHADER = /* glsl */ `
  attribute vec4 aTracerPosLen; // xyz world head pos, w beam length
  attribute vec4 aTracerDirTeam; // xyz normalized flight dir, w 0=player / 0.25=ally / 1=enemy

  varying vec2 vUv;
  varying float vTeam;

  void main() {
    vec3 dir = normalize(aTracerDirTeam.xyz);
    vec3 toCam = cameraPosition - aTracerPosLen.xyz;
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

    float halfWidth = 0.22 + camDist * 0.00042;
    // Head sits near front (position.x = +1), trailing backward along -dir
    float along = (position.x * 0.5 - 0.5) * aTracerPosLen.w;
    vec3 wp = aTracerPosLen.xyz + dir * along + side * (position.y * halfWidth);

    vUv = vec2(position.x * 0.5 + 0.5, position.y);
    vTeam = aTracerDirTeam.w;
    gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
  }
`;

const TRACER_FRAGMENT_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying float vTeam;

  void main() {
    float across = max(0.0, 1.0 - abs(vUv.y));
    float core = pow(across, 3.0);
    float sheath = pow(across, 1.15);
    float along = smoothstep(0.0, 0.78, vUv.x) * (1.0 - smoothstep(0.92, 1.0, vUv.x));

    vec3 sheathCol = vTeam < 0.12
      ? vec3(1.0, 0.78, 0.16)
      : (vTeam < 0.5 ? vec3(0.38, 0.90, 1.0) : vec3(1.0, 0.20, 0.14));
    vec3 hotCore = vTeam < 0.5 && vTeam >= 0.12 ? vec3(0.96, 1.0, 0.98) : vec3(1.0, 0.99, 0.90);
    vec3 col = mix(sheathCol * sheath * 1.15, hotCore * 1.55, smoothstep(0.18, 0.85, core));
    float alpha = clamp((sheath * 0.78 + core * 0.65) * along, 0.0, 1.0);
    if (alpha <= 0.01) discard;

    gl_FragColor = vec4(col * alpha, alpha);
  }
`;

/**
 * Coordinates player/allied machine guns, unguided rockets (3 shared InstancedMeshes),
 * single-Draw-Call GPU-instanced high-contrast tracers, sea splashes,
 * ship/aircraft damage detection, and ballistic lead target lock.
 */
export class WeaponSystem {
  readonly machineGun = new MachineGun();
  readonly rocketLauncher = new RocketLauncher();
  readonly damage = new DamageSystem();
  readonly leadWorldPoint = new THREE.Vector3();

  lockedEnemy: EnemyAircraft | null = null;
  hasValidLead = false;

  private readonly scene: THREE.Scene;
  private readonly pool: ObjectPool<ProjectileItem>;
  private readonly rocketPool: ObjectPool<ActiveRocket>;

  // 1-Draw-Call instanced tracer beam renderer
  private readonly tracerGeo: THREE.InstancedBufferGeometry;
  private readonly tracerMat: THREE.ShaderMaterial;
  private readonly tracerMesh: THREE.Mesh;
  private readonly tracerPosLenAttr: THREE.InstancedBufferAttribute;
  private readonly tracerDirTeamAttr: THREE.InstancedBufferAttribute;

  // 3 shared InstancedMeshes for all active player & allied rockets (max +3 DC regardless of count)
  private readonly rocketBodyGeo: THREE.CylinderGeometry;
  private readonly rocketBodyMat: THREE.MeshStandardMaterial;
  private readonly rocketNoseGeo: THREE.ConeGeometry;
  private readonly rocketNoseMat: THREE.MeshBasicMaterial;
  private readonly rocketFlameGeo: THREE.ConeGeometry;
  private readonly rocketFlameMat: THREE.MeshBasicMaterial;
  private readonly rocketBodyInst: THREE.InstancedMesh;
  private readonly rocketNoseInst: THREE.InstancedMesh;
  private readonly rocketFlameInst: THREE.InstancedMesh;

  private bulletSplashCooldown = 0;

  private readonly tmpOrigin = new THREE.Vector3();
  private readonly tmpDir = new THREE.Vector3();
  private readonly tmpVelDir = new THREE.Vector3();
  private readonly tmpToEnemy = new THREE.Vector3();
  private readonly tmpRocketMatrix = new THREE.Matrix4();
  private readonly tmpRocketScale = new THREE.Vector3(1, 1, 1);

  constructor(scene: THREE.Scene) {
    this.scene = scene;

    this.pool = new ObjectPool<ProjectileItem>(MAX_TRACERS, () => ({
      active: false,
      faction: 'player',
      pos: new THREE.Vector3(),
      prevPos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      dir: new THREE.Vector3(0, 0, -1),
      damage: 0,
      life: 0,
      maxLife: 1,
    }));

    const basePlane = new THREE.PlaneGeometry(2, 2);
    this.tracerGeo = new THREE.InstancedBufferGeometry();
    this.tracerGeo.index = basePlane.index;
    this.tracerGeo.attributes.position = basePlane.attributes.position;
    this.tracerGeo.attributes.uv = basePlane.attributes.uv;
    this.tracerGeo.instanceCount = 0;
    basePlane.dispose();

    this.tracerPosLenAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TRACERS * 4), 4);
    this.tracerDirTeamAttr = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TRACERS * 4), 4);
    this.tracerPosLenAttr.setUsage(THREE.DynamicDrawUsage);
    this.tracerDirTeamAttr.setUsage(THREE.DynamicDrawUsage);
    this.tracerGeo.setAttribute('aTracerPosLen', this.tracerPosLenAttr);
    this.tracerGeo.setAttribute('aTracerDirTeam', this.tracerDirTeamAttr);

    this.tracerMat = new THREE.ShaderMaterial({
      vertexShader: TRACER_VERTEX_SHADER,
      fragmentShader: TRACER_FRAGMENT_SHADER,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      depthTest: true,
      side: THREE.DoubleSide,
      toneMapped: false,
      fog: false,
      lights: false,
    });
    this.tracerMesh = new THREE.Mesh(this.tracerGeo, this.tracerMat);
    this.tracerMesh.frustumCulled = false;
    this.tracerMesh.renderOrder = 5;
    this.tracerMesh.visible = false;
    this.scene.add(this.tracerMesh);

    this.rocketBodyGeo = new THREE.CylinderGeometry(0.28, 0.34, 4.2, 8);
    this.rocketBodyMat = new THREE.MeshStandardMaterial({ color: 0xe2e8f0, roughness: 0.4, metalness: 0.5 });
    this.rocketNoseGeo = new THREE.ConeGeometry(0.3, 1.3, 8);
    this.rocketNoseGeo.translate(0, 2.65, 0);
    this.rocketNoseMat = new THREE.MeshBasicMaterial({ color: 0xf25f5c });
    this.rocketFlameGeo = new THREE.ConeGeometry(0.5, 2.8, 7);
    this.rocketFlameGeo.rotateX(Math.PI);
    this.rocketFlameGeo.translate(0, -3.2, 0);
    this.rocketFlameMat = new THREE.MeshBasicMaterial({ color: 0xffb347, transparent: true, opacity: 0.92 });

    this.rocketBodyInst = new THREE.InstancedMesh(this.rocketBodyGeo, this.rocketBodyMat, MAX_ROCKETS);
    this.rocketNoseInst = new THREE.InstancedMesh(this.rocketNoseGeo, this.rocketNoseMat, MAX_ROCKETS);
    this.rocketFlameInst = new THREE.InstancedMesh(this.rocketFlameGeo, this.rocketFlameMat, MAX_ROCKETS);
    for (const inst of [this.rocketBodyInst, this.rocketNoseInst, this.rocketFlameInst]) {
      inst.count = 0;
      inst.frustumCulled = false;
      inst.visible = false;
      inst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      this.scene.add(inst);
    }

    this.rocketPool = new ObjectPool<ActiveRocket>(MAX_ROCKETS, () => ({
      active: false,
      faction: 'player',
      damage: BALANCE.WEAPONS.ROCKET.damage,
      pos: new THREE.Vector3(),
      prevPos: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      quat: new THREE.Quaternion(),
      life: 0,
      maxLife: 1,
      smokeTimer: 0,
    }));
  }

  get activeProjectileCount(): number {
    return this.pool.activeCount + this.rocketPool.activeCount;
  }

  fireEnemyBullet(origin: THREE.Vector3, dir: THREE.Vector3, shooterVel: THREE.Vector3): void {
    const cfg = BALANCE.ENEMIES.FIGHTER;
    this.spawnProjectile(
      'enemy',
      origin,
      dir,
      shooterVel,
      cfg.bulletSpeed,
      cfg.bulletDamage,
      cfg.bulletRange / cfg.bulletSpeed
    );
  }

  fireAllyBullet(origin: THREE.Vector3, dir: THREE.Vector3, shooterVel: THREE.Vector3, damage: number): void {
    const speed = BALANCE.SUPPORT.bulletSpeed;
    this.spawnProjectile(
      'ally',
      origin,
      dir,
      shooterVel,
      speed,
      damage,
      BALANCE.WEAPONS.MACHINE_GUN.range / speed
    );
  }

  fireAllyRocket(origin: THREE.Vector3, dir: THREE.Vector3, shooterVel: THREE.Vector3, damageScale: number): void {
    this.spawnRocket('ally', origin, dir, shooterVel, BALANCE.WEAPONS.ROCKET.damage * damageScale);
  }

  fireShipAA(origin: THREE.Vector3, dir: THREE.Vector3, zeroVel: THREE.Vector3): void {
    this.spawnProjectile('enemy', origin, dir, zeroVel, 290, 6, 1100 / 290);
  }

  update(
    dt: number,
    gunTriggerHeld: boolean,
    rocketTriggerHeld: boolean,
    emergencyGlide: boolean,
    player: PlayerAircraft,
    enemies: readonly EnemyAircraft[],
    ships: readonly Ship[],
    effects: EffectsSystem,
    events: EventBus,
    isOpenWater?: (x: number, z: number) => boolean,
    /** Time-to-overheat multiplier from the selected aircraft preset (1.0 = baseline). */
    overheatTimeMul = 1.0
  ): void {
    const gunCfg = BALANCE.WEAPONS.MACHINE_GUN;
    const rocketCfg = BALANCE.WEAPONS.ROCKET;
    if (this.bulletSplashCooldown > 0) {
      this.bulletSplashCooldown = Math.max(0, this.bulletSplashCooldown - dt);
    }

    // Player machine gun (fire rate halved during 0-fuel emergency glide per V3 §6.2)
    if (player.alive) {
      const effectiveDt = emergencyGlide ? dt * 0.5 : dt;
      const heatBefore = this.machineGun.heat;
      const muzzleIdx = this.machineGun.update(effectiveDt, gunTriggerHeld);
      if (overheatTimeMul > 0 && overheatTimeMul !== 1) {
        // Rescale only the heat build-up delta: time-to-overheat becomes baseline * mul,
        // while cadence, passive cooling, forced cooldown and damage stay untouched.
        const delta = this.machineGun.heat - heatBefore;
        if (delta > 0) {
          const scaled = Math.min(1, heatBefore + delta / overheatTimeMul);
          this.machineGun.heat = scaled;
          this.machineGun.overheated = scaled >= 1;
        }
      }
      if (muzzleIdx >= 0) {
        player.getMuzzleWorldPosition(muzzleIdx, this.tmpOrigin);
        this.tmpDir.copy(player.flight.forward);
        this.tmpDir.x += (Math.random() - 0.5) * gunCfg.spreadRad * 2;
        this.tmpDir.y += (Math.random() - 0.5) * gunCfg.spreadRad * 2;
        this.tmpDir.z += (Math.random() - 0.5) * gunCfg.spreadRad * 2;
        this.tmpDir.normalize();

        this.spawnProjectile(
          'player',
          this.tmpOrigin,
          this.tmpDir,
          player.flight.velocity,
          gunCfg.projectileSpeed,
          gunCfg.damage,
          gunCfg.range / gunCfg.projectileSpeed
        );
        this.damage.shotsFired++;
        player.triggerMuzzleFlash(muzzleIdx);
      }

      // Player unguided rocket launch
      const wingIdx = this.rocketLauncher.update(dt, rocketTriggerHeld);
      if (wingIdx >= 0) {
        player.getMuzzleWorldPosition(wingIdx, this.tmpOrigin);
        this.tmpOrigin.y -= 0.7;
        this.spawnRocket('player', this.tmpOrigin, player.flight.forward, player.flight.velocity, rocketCfg.damage);
        this.damage.shotsFired++;
      }
    }

    // Update tracer bullets, check hits & pack active instances into 1 Draw Call
    const posLenArr = this.tracerPosLenAttr.array as Float32Array;
    const dirTeamArr = this.tracerDirTeamAttr.array as Float32Array;
    let tracerCount = 0;

    this.pool.forEachActive((proj) => {
      proj.prevPos.copy(proj.pos);
      proj.pos.addScaledVector(proj.vel, dt);
      proj.life += dt;

      if (proj.pos.y <= 0.35) {
        if ((!isOpenWater || isOpenWater(proj.pos.x, proj.pos.z)) && this.bulletSplashCooldown <= 0) {
          this.bulletSplashCooldown = 0.055;
          effects.spawnWaterSplash(proj.pos, proj.faction === 'enemy' ? 0.35 : 0.45);
        }
        this.pool.release(proj);
        return;
      }

      if (proj.life >= proj.maxLife) {
        this.pool.release(proj);
        return;
      }

      if (this.damage.checkProjectileHit(proj, player, enemies, ships, effects, events)) {
        this.pool.release(proj);
        return;
      }

      const o = tracerCount * 4;
      posLenArr[o] = proj.pos.x;
      posLenArr[o + 1] = proj.pos.y;
      posLenArr[o + 2] = proj.pos.z;
      posLenArr[o + 3] = proj.faction === 'player' ? 10.5 : proj.faction === 'ally' ? 9.6 : 8.2;
      dirTeamArr[o] = proj.dir.x;
      dirTeamArr[o + 1] = proj.dir.y;
      dirTeamArr[o + 2] = proj.dir.z;
      dirTeamArr[o + 3] = proj.faction === 'player' ? 0 : proj.faction === 'ally' ? 0.25 : 1;
      tracerCount++;
    });

    this.tracerGeo.instanceCount = tracerCount;
    this.tracerMesh.visible = tracerCount > 0;
    if (tracerCount > 0) {
      this.tracerPosLenAttr.needsUpdate = true;
      this.tracerDirTeamAttr.needsUpdate = true;
    }

    // Update unguided rockets (NO homing/auto-tracking) & pack into 3 shared InstancedMeshes
    let rocketCount = 0;
    this.rocketPool.forEachActive((rk) => {
      rk.prevPos.copy(rk.pos);
      rk.pos.addScaledVector(rk.vel, dt);
      rk.life += dt;

      rk.smokeTimer -= dt;
      if (rk.smokeTimer <= 0) {
        rk.smokeTimer = 0.045;
        effects.spawnSmoke(rk.pos, false, 1.45);
      }

      let directHit = false;
      for (let i = 0; i < enemies.length; i++) {
        const e = enemies[i];
        if (!e.alive) continue;
        if (e.position.distanceToSquared(rk.pos) <= 13 * 13) {
          directHit = true;
          break;
        }
      }

      if (!directHit) {
        for (let i = 0; i < ships.length; i++) {
          const s = ships[i];
          if (!s.alive) continue;
          if (s.containsPoint(rk.pos, 5)) {
            directHit = true;
            break;
          }
        }
      }

      const seaImpact = !directHit && rk.pos.y <= 1.5;
      const impact = directHit || seaImpact || rk.life >= rk.maxLife;

      if (impact) {
        if (seaImpact && (!isOpenWater || isOpenWater(rk.pos.x, rk.pos.z))) {
          effects.spawnWaterSplash(rk.pos, 1.75);
        }
        this.damage.applyRocketBlast(
          rk.pos,
          rk.damage,
          rocketCfg.blastRadius,
          enemies,
          ships,
          effects,
          events,
          rk.faction === 'ally'
        );
        this.rocketPool.release(rk);
        return;
      }

      if (rocketCount < MAX_ROCKETS) {
        this.tmpRocketMatrix.compose(rk.pos, rk.quat, this.tmpRocketScale);
        this.rocketBodyInst.setMatrixAt(rocketCount, this.tmpRocketMatrix);
        this.rocketNoseInst.setMatrixAt(rocketCount, this.tmpRocketMatrix);
        this.rocketFlameInst.setMatrixAt(rocketCount, this.tmpRocketMatrix);
        rocketCount++;
      }
    });

    for (const inst of [this.rocketBodyInst, this.rocketNoseInst, this.rocketFlameInst]) {
      inst.count = rocketCount;
      inst.visible = rocketCount > 0;
      if (rocketCount > 0) {
        inst.instanceMatrix.needsUpdate = true;
      }
    }

    this.updateLeadTarget(player, enemies);
  }

  private spawnRocket(
    faction: 'player' | 'ally',
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    shooterVel: THREE.Vector3,
    damage: number
  ): void {
    const rk = this.rocketPool.acquire();
    if (!rk) return;
    rk.faction = faction;
    rk.damage = damage;
    rk.pos.copy(origin);
    rk.prevPos.copy(origin);
    rk.vel.copy(shooterVel).addScaledVector(dir, ROCKET_SPEED);
    rk.life = 0;
    rk.maxLife = BALANCE.WEAPONS.ROCKET.range / ROCKET_SPEED;
    rk.smokeTimer = 0;

    this.tmpVelDir.copy(rk.vel).normalize();
    rk.quat.setFromUnitVectors(UP_AXIS, this.tmpVelDir);
  }

  private spawnProjectile(
    faction: ProjectileFaction,
    origin: THREE.Vector3,
    dir: THREE.Vector3,
    shooterVel: THREE.Vector3,
    speed: number,
    damage: number,
    maxLife: number
  ): void {
    const p = this.pool.acquire();
    if (!p) return;

    p.faction = faction;
    p.pos.copy(origin);
    p.prevPos.copy(origin);
    p.vel.copy(shooterVel).addScaledVector(dir, speed);
    if (p.vel.lengthSq() > 0.001) {
      p.dir.copy(p.vel).normalize();
    } else {
      p.dir.copy(dir).normalize();
    }
    p.damage = damage;
    p.life = 0;
    p.maxLife = maxLife;
  }

  private updateLeadTarget(player: PlayerAircraft, enemies: readonly EnemyAircraft[]): void {
    this.lockedEnemy = null;
    this.hasValidLead = false;
    if (!player.alive) return;

    const gunCfg = BALANCE.WEAPONS.MACHINE_GUN;
    const minCos = Math.cos((55 * Math.PI) / 180);
    let bestScore = Infinity;
    let bestEnemy: EnemyAircraft | null = null;

    for (let i = 0; i < enemies.length; i++) {
      const e = enemies[i];
      if (!e.alive) continue;
      this.tmpToEnemy.subVectors(e.position, player.flight.position);
      const dist = this.tmpToEnemy.length();
      if (dist > gunCfg.range || dist < 5) continue;

      this.tmpToEnemy.multiplyScalar(1 / dist);
      const alignment = player.flight.forward.dot(this.tmpToEnemy);
      if (alignment < minCos) continue;

      const score = dist * (1.35 - alignment);
      if (score < bestScore) {
        bestScore = score;
        bestEnemy = e;
      }
    }

    if (!bestEnemy) return;
    this.lockedEnemy = bestEnemy;
    this.hasValidLead = computeLeadPoint(
      player.flight.position,
      player.flight.velocity,
      bestEnemy.position,
      bestEnemy.velocity,
      gunCfg.projectileSpeed,
      gunCfg.range,
      this.leadWorldPoint
    );
  }

  reset(): void {
    this.machineGun.reset();
    this.rocketLauncher.reset();
    this.damage.resetStats();
    this.lockedEnemy = null;
    this.hasValidLead = false;
    this.bulletSplashCooldown = 0;
    this.pool.releaseAll(() => {});
    this.tracerGeo.instanceCount = 0;
    this.tracerMesh.visible = false;
    this.rocketPool.releaseAll(() => {});
    for (const inst of [this.rocketBodyInst, this.rocketNoseInst, this.rocketFlameInst]) {
      inst.count = 0;
      inst.visible = false;
    }
  }

  dispose(): void {
    this.scene.remove(this.tracerMesh);
    this.tracerGeo.dispose();
    this.tracerMat.dispose();

    for (const inst of [this.rocketBodyInst, this.rocketNoseInst, this.rocketFlameInst]) {
      this.scene.remove(inst);
      inst.dispose();
    }
    this.rocketBodyGeo.dispose();
    this.rocketBodyMat.dispose();
    this.rocketNoseGeo.dispose();
    this.rocketNoseMat.dispose();
    this.rocketFlameGeo.dispose();
    this.rocketFlameMat.dispose();
  }
}
