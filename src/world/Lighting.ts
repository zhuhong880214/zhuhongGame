import * as THREE from 'three';

/**
 * Noon Pacific lighting pipeline (Visual Batch A1):
 * - High front-right sun balanced for ACESFilmicToneMapping (no blown-out whites).
 * - Hemisphere sky/ocean bounce light for crisp shadow-side readability.
 * - One-time procedural PMREM environment map for metallic wings & canopy glass.
 */
export class Lighting {
  readonly hemiLight: THREE.HemisphereLight;
  readonly sunLight: THREE.DirectionalLight;
  readonly sunDirection = new THREE.Vector3(720, 1650, -1400).normalize();
  readonly sunColor = new THREE.Color(0xfff5e4);
  private readonly envRT: ReturnType<THREE.PMREMGenerator['fromScene']>;

  constructor(scene: THREE.Scene, renderer: THREE.WebGLRenderer) {
    // Clear Pacific sky fill + rich deep-ocean bounce (tuned for r188 HemisphereLight specular)
    this.hemiLight = new THREE.HemisphereLight(0x7ec4ff, 0x164a72, 0.58);
    scene.add(this.hemiLight);

    // High ~46° noon sun placed front-right of the initial -Z flight path
    this.sunLight = new THREE.DirectionalLight(this.sunColor, 2.1);
    this.sunLight.position.copy(this.sunDirection).multiplyScalar(2200);
    scene.add(this.sunLight);

    // Bake lightweight procedural sky environment once at startup (near-zero runtime cost)
    this.envRT = this.buildProceduralEnvironment(renderer);
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = 0.65;
  }

  private buildProceduralEnvironment(renderer: THREE.WebGLRenderer): ReturnType<THREE.PMREMGenerator['fromScene']> {
    const pmrem = new THREE.PMREMGenerator(renderer);

    const envScene = new THREE.Scene();
    const disposables: Array<{ dispose: () => void }> = [];

    // Saturated noon Pacific gradient sky dome
    const domeGeo = new THREE.SphereGeometry(40, 24, 16);
    const posAttr = domeGeo.attributes.position as THREE.BufferAttribute;
    const colors = new Float32Array(posAttr.count * 3);
    const zenith = new THREE.Color(0x1b66c2);
    const midSky = new THREE.Color(0x54a6e8);
    const horizon = new THREE.Color(0xc8e8ff);
    const sea = new THREE.Color(0x0c3d6e);
    const tmp = new THREE.Color();

    for (let i = 0; i < posAttr.count; i++) {
      const y = posAttr.getY(i) / 40;
      if (y >= 0.45) {
        tmp.copy(midSky).lerp(zenith, Math.min(1, (y - 0.45) / 0.55));
      } else if (y >= 0) {
        tmp.copy(horizon).lerp(midSky, Math.pow(y / 0.45, 0.75));
      } else {
        tmp.copy(horizon).lerp(sea, Math.min(1, -y * 3.5));
      }
      colors[i * 3] = tmp.r;
      colors[i * 3 + 1] = tmp.g;
      colors[i * 3 + 2] = tmp.b;
    }

    domeGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    const domeMat = new THREE.MeshBasicMaterial({
      vertexColors: true,
      side: THREE.BackSide,
    });
    const dome = new THREE.Mesh(domeGeo, domeMat);
    envScene.add(dome);
    disposables.push(domeGeo, domeMat);

    // Bright HDR sun disc for crisp metallic & canopy specular glints
    const sunGeo = new THREE.CircleGeometry(4.2, 16);
    const sunMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(5.2, 4.8, 4.0),
    });
    const sunDisc = new THREE.Mesh(sunGeo, sunMat);
    sunDisc.position.copy(this.sunDirection).multiplyScalar(32);
    sunDisc.lookAt(0, 0, 0);
    envScene.add(sunDisc);
    disposables.push(sunGeo, sunMat);

    // Soft sky highlight cloud cards in upper hemisphere for banking reflections
    const cloudGeo = new THREE.PlaneGeometry(18, 7);
    const cloudMat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(1.35, 1.42, 1.5),
      side: THREE.DoubleSide,
    });
    const cardPositions: readonly [number, number, number][] = [
      [-16, 18, -14],
      [18, 22, 8],
      [-4, 24, 18],
    ];
    for (const [cx, cy, cz] of cardPositions) {
      const card = new THREE.Mesh(cloudGeo, cloudMat);
      card.position.set(cx, cy, cz);
      card.lookAt(0, 0, 0);
      envScene.add(card);
    }
    disposables.push(cloudGeo, cloudMat);

    const rt = pmrem.fromScene(envScene, 0.035);
    for (const item of disposables) item.dispose();
    pmrem.dispose();
    return rt;
  }

  dispose(scene: THREE.Scene): void {
    scene.environment = null;
    this.envRT.dispose();
    scene.remove(this.hemiLight);
    scene.remove(this.sunLight);
  }
}
