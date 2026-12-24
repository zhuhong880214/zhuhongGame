import * as THREE from 'three';
import { BALANCE } from '../config/balance';

export class Sky {
  readonly dome: THREE.Mesh;
  readonly cloudGroup: THREE.Group;
  private readonly fog: THREE.Fog;

  constructor(scene: THREE.Scene) {
    // Atmospheric fog to blend ocean horizon & cull distant contrast
    this.fog = new THREE.Fog(
      BALANCE.WORLD.fogColor,
      BALANCE.WORLD.fogNear,
      BALANCE.WORLD.fogFar
    );
    scene.fog = this.fog;
    scene.background = new THREE.Color(BALANCE.WORLD.fogColor);

    // Lightweight vertex-colored gradient sky dome
    const domeGeo = new THREE.SphereGeometry(4800, 24, 16);
    const posAttr = domeGeo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(posAttr.count * 3);
    const zenith = new THREE.Color(0x286cb0);
    const midSky = new THREE.Color(0x6fb1e0);
    const horizon = new THREE.Color(0xdbeaf4);
    const seaTint = new THREE.Color(0x2d688f);
    const tmp = new THREE.Color();

    for (let i = 0; i < posAttr.count; i++) {
      const y = posAttr.getY(i) / 4800;
      if (y >= 0) {
        const t = Math.pow(y, 0.58);
        if (t < 0.45) {
          tmp.copy(horizon).lerp(midSky, t / 0.45);
        } else {
          tmp.copy(midSky).lerp(zenith, (t - 0.45) / 0.55);
        }
      } else {
        tmp.copy(horizon).lerp(seaTint, Math.min(1, -y * 4));
      }
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    domeGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const domeMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
    });
    this.dome = new THREE.Mesh(domeGeo, domeMat);
    scene.add(this.dome);

    // 24 low-poly cloud clusters for parallax & speed perception
    this.cloudGroup = new THREE.Group();
    const puffGeo = new THREE.IcosahedronGeometry(1, 1);
    const cloudMat = new THREE.MeshLambertMaterial({
      color: 0xf4f8fc,
      emissive: 0x6b8aa6,
      emissiveIntensity: 0.28,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
    });

    // Deterministic pseudo-random cloud ring across the Pacific arena
    let seed = 1942;
    const rand = (): number => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 4294967296;
    };

    for (let i = 0; i < 24; i++) {
      const cluster = new THREE.Group();
      const angle = (i / 24) * Math.PI * 2 + (rand() - 0.5) * 0.25;
      const dist = 650 + rand() * 2100;
      const alt = 340 + rand() * 190;
      cluster.position.set(Math.cos(angle) * dist, alt, Math.sin(angle) * dist);

      const puffCount = 3 + Math.floor(rand() * 3);
      for (let p = 0; p < puffCount; p++) {
        const puff = new THREE.Mesh(puffGeo, cloudMat);
        const s = 38 + rand() * 44;
        puff.scale.set(s * 1.65, s * 0.58, s * 1.2);
        puff.position.set((p - puffCount / 2) * 52, (rand() - 0.5) * 18, (rand() - 0.5) * 34);
        cluster.add(puff);
      }
      this.cloudGroup.add(cluster);
    }
    scene.add(this.cloudGroup);
  }

  update(playerPos: THREE.Vector3): void {
    this.dome.position.set(playerPos.x, 0, playerPos.z);
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.dome);
    this.dome.geometry.dispose();
    (this.dome.material as THREE.Material).dispose();

    scene.remove(this.cloudGroup);
    const disposed = new Set<THREE.BufferGeometry | THREE.Material>();
    this.cloudGroup.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.geometry && !disposed.has(mesh.geometry)) {
        mesh.geometry.dispose();
        disposed.add(mesh.geometry);
      }
      if (mesh.material && !Array.isArray(mesh.material) && !disposed.has(mesh.material)) {
        mesh.material.dispose();
        disposed.add(mesh.material);
      }
    });
    scene.fog = null;
  }
}
