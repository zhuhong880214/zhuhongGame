import * as THREE from 'three';

export class Lighting {
  readonly hemiLight: THREE.HemisphereLight;
  readonly sunLight: THREE.DirectionalLight;

  constructor(scene: THREE.Scene) {
    // Bright sunlit Pacific daytime illumination (no heavy shadow map in Stage 1)
    this.hemiLight = new THREE.HemisphereLight(0xcbe6ff, 0x264c6b, 1.05);
    scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0xfff4df, 1.65);
    this.sunLight.position.set(1200, 1800, 900);
    scene.add(this.sunLight);
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.hemiLight);
    scene.remove(this.sunLight);
  }
}
