import * as THREE from 'three';
import { BALANCE } from '../config/balance';

export interface IslandLandmark {
  x: number;
  z: number;
  radius: number;
  height: number;
}

const ISLANDS: readonly IslandLandmark[] = [
  { x: 920, z: -1150, radius: 220, height: 118 },
  { x: -1320, z: -780, radius: 250, height: 138 },
  { x: 1420, z: 860, radius: 195, height: 96 },
  { x: -960, z: 1220, radius: 210, height: 108 },
];

const OCEAN_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  varying vec3 vWorldPos;

  void main() {
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    float dist = length(cameraPosition.xz - worldPos.xz);
    float swellFade = 1.0 - smoothstep(1400.0, 2600.0, dist);

    // Two gentle Nyquist-safe long-wavelength swells matching 150m grid step
    float w1 = sin(dot(worldPos.xz, vec2(0.011, 0.008)) + uTime * 0.85) * 0.58;
    float w2 = sin(dot(worldPos.xz, vec2(-0.014, 0.013)) + uTime * 1.1) * 0.42;
    worldPos.y += (w1 + w2) * swellFade;

    vWorldPos = worldPos.xyz;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const OCEAN_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uDeepColor;
  uniform vec3 uMidColor;
  uniform vec3 uSubsurfaceColor;
  uniform vec3 uSkyZenith;
  uniform vec3 uSkyHorizon;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;

  varying vec3 vWorldPos;

  // Lightweight texture-free 2D value noise to break up regular wave striping
  float hash21(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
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

  // Returns height in .x and analytical-like organic gradient in .yz
  float waveField(vec2 p, float t, float midFade, float detailFade) {
    // Soft domain warp bends straight wave fronts into natural Pacific swells
    vec2 warp = vec2(
      vnoise(p * 0.011 + vec2(t * 0.08, -t * 0.05)),
      vnoise(p * 0.013 + vec2(-t * 0.06, t * 0.09) + 17.3)
    ) - 0.5;
    vec2 wp = p + warp * 42.0;

    float h = 0.0;
    // Macro swells (irrational frequency ratios & rotated angles)
    h += sin(dot(wp, vec2(0.017, 0.011)) + t * 0.92) * 0.42;
    h += sin(dot(wp, vec2(-0.023, 0.029)) - t * 1.18) * 0.28;

    // Organic medium chop via rotated value-noise octaves
    if (midFade > 0.01) {
      vec2 mp1 = wp * 0.041 + vec2(t * 0.22, -t * 0.14);
      vec2 mp2 = vec2(wp.x * 0.78 - wp.y * 0.62, wp.x * 0.62 + wp.y * 0.78) * 0.073 + vec2(-t * 0.18, t * 0.24);
      h += (vnoise(mp1) - 0.5) * 0.78 * midFade;
      h += (vnoise(mp2) - 0.5) * 0.46 * midFade;
    }

    // Fine sparkling capillary ripples (near/mid only)
    if (detailFade > 0.01) {
      vec2 fp = wp * 0.165 + vec2(t * 0.34, t * 0.27);
      h += (vnoise(fp) - 0.5) * 0.24 * detailFade;
    }
    return h;
  }

  void main() {
    vec3 toCam = cameraPosition - vWorldPos;
    float dist = length(toCam);
    vec3 V = toCam / max(dist, 0.001);

    float detailFade = 1.0 - smoothstep(180.0, 1250.0, dist);
    float midFade = 1.0 - smoothstep(650.0, 2700.0, dist);

    vec2 p = vWorldPos.xz;
    float eps = 1.35 + dist * 0.0035;
    float h0 = waveField(p, uTime, midFade, detailFade);
    float hx = waveField(p + vec2(eps, 0.0), uTime, midFade, detailFade);
    float hz = waveField(p + vec2(0.0, eps), uTime, midFade, detailFade);

    float slopeScale = 3.1;
    vec3 N = normalize(vec3((h0 - hx) * slopeScale / eps, 1.0, (h0 - hz) * slopeScale / eps));
    float NdotV = max(dot(N, V), 0.001);

    // Rich saturated noon Pacific cobalt -> azure water body
    float viewDepth = clamp(pow(NdotV, 0.8), 0.0, 1.0);
    vec3 waterBase = mix(uMidColor, uDeepColor, viewDepth * 0.74);

    // Subtle turquoise subsurface glow on sunlit swells
    float crest = clamp(h0 + 0.12, 0.0, 1.0);
    float sss = crest * 0.20 + pow(max(dot(V, normalize(-uSunDir + N * 0.45)), 0.0), 3.0) * 0.14;
    waterBase += uSubsurfaceColor * sss;

    // Fresnel sky reflection balanced to keep ocean vividly blue
    float fresnel = 0.03 + 0.97 * pow(1.0 - NdotV, 4.0);
    vec3 skyRefl = mix(uSkyZenith, uSkyHorizon, pow(1.0 - NdotV, 1.5));
    vec3 color = mix(waterBase, skyRefl, fresnel * 0.58);

    // Organic dual-lobe noon sun glitter (broken by noise normal — no parallel bars)
    vec3 H = normalize(uSunDir + V);
    float NdotH = max(dot(N, H), 0.0);
    float broadSheen = pow(NdotH, 38.0) * 0.20;
    float crispGlitter = pow(NdotH, 165.0) * 0.95 * (0.4 + 0.6 * midFade);
    color += uSunColor * (broadSheen + crispGlitter);

    // Soft patchy seafoam wisps on highest near wave peaks
    float foam = smoothstep(0.46, 0.76, h0) * detailFade * 0.18;
    color = mix(color, vec3(0.88, 0.95, 1.0), foam);

    // Atmospheric horizon blend (pushed slightly deeper so sea stays saturated longer)
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    color = mix(color, uFogColor, fogFactor);

    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Ocean {
  readonly mesh: THREE.Mesh;
  readonly islandsGroup: THREE.Group;
  private readonly oceanMaterial: THREE.ShaderMaterial;
  private readonly tileSize: number;

  constructor(scene: THREE.Scene, sunDirection: THREE.Vector3, sunColor: THREE.Color) {
    const segments = 60;
    this.tileSize = BALANCE.WORLD.oceanSize / segments;

    const geo = new THREE.PlaneGeometry(
      BALANCE.WORLD.oceanSize,
      BALANCE.WORLD.oceanSize,
      segments,
      segments
    );
    geo.rotateX(-Math.PI / 2);

    const fogColor =
      scene.fog instanceof THREE.Fog
        ? scene.fog.color.clone()
        : new THREE.Color(BALANCE.WORLD.fogColor);

    this.oceanMaterial = new THREE.ShaderMaterial({
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: sunDirection.clone().normalize() },
        uSunColor: { value: sunColor.clone() },
        uDeepColor: { value: new THREE.Color(0x052f66) },
        uMidColor: { value: new THREE.Color(0x0a5ea3) },
        uSubsurfaceColor: { value: new THREE.Color(0x1692c2) },
        uSkyZenith: { value: new THREE.Color(0x1e6ed1) },
        uSkyHorizon: { value: new THREE.Color(0x88c9f5) },
        uFogColor: { value: fogColor },
        uFogNear: { value: 1450.0 },
        uFogFar: { value: 4150.0 },
      },
      fog: false,
      lights: false,
      toneMapped: true,
    });

    this.mesh = new THREE.Mesh(geo, this.oceanMaterial);
    this.mesh.position.y = 0;
    scene.add(this.mesh);

    // 4 low-poly Pacific volcanic island landmarks inside the 3000m arena (kept unchanged for A2)
    this.islandsGroup = new THREE.Group();
    const sandMat = new THREE.MeshStandardMaterial({ color: 0xcab892, roughness: 0.92 });
    const greenMat = new THREE.MeshStandardMaterial({ color: 0x3b6e44, roughness: 0.88 });
    const rockMat = new THREE.MeshStandardMaterial({ color: 0x5c6158, roughness: 0.92 });

    for (const isl of ISLANDS) {
      const group = new THREE.Group();
      group.position.set(isl.x, 0, isl.z);

      const beach = new THREE.Mesh(
        new THREE.CylinderGeometry(isl.radius * 0.85, isl.radius, 7, 14),
        sandMat
      );
      beach.position.y = 2.5;
      group.add(beach);

      const foliage = new THREE.Mesh(
        new THREE.ConeGeometry(isl.radius * 0.8, isl.height, 11),
        greenMat
      );
      foliage.position.y = isl.height * 0.5 + 3;
      group.add(foliage);

      const peak = new THREE.Mesh(
        new THREE.ConeGeometry(isl.radius * 0.34, isl.height * 0.55, 8),
        rockMat
      );
      peak.position.set(isl.radius * 0.08, isl.height * 0.72, -isl.radius * 0.06);
      group.add(peak);

      this.islandsGroup.add(group);
    }
    scene.add(this.islandsGroup);
  }

  get elapsedTime(): number {
    return this.oceanMaterial.uniforms.uTime.value as number;
  }

  update(dt: number, playerPos: THREE.Vector3): void {
    // Advance animated GLSL waves
    (this.oceanMaterial.uniforms.uTime.value as number) += dt;

    // Snap ocean plane in exact 150m vertex increments for zero vertex popping
    const snapX = Math.floor(playerPos.x / this.tileSize) * this.tileSize;
    const snapZ = Math.floor(playerPos.z / this.tileSize) * this.tileSize;
    this.mesh.position.x = snapX;
    this.mesh.position.z = snapZ;
  }

  checkIslandCollision(pos: THREE.Vector3, entityRadius: number): IslandLandmark | null {
    for (let i = 0; i < ISLANDS.length; i++) {
      const isl = ISLANDS[i];
      if (pos.y > isl.height + entityRadius) continue;
      const dx = pos.x - isl.x;
      const dz = pos.z - isl.z;
      const hRatio = Math.max(0, 1 - Math.max(0, pos.y) / isl.height);
      const effectiveRadius = isl.radius * (0.28 + 0.72 * hRatio) + entityRadius;
      if (dx * dx + dz * dz <= effectiveRadius * effectiveRadius) {
        return isl;
      }
    }
    return null;
  }

  getIslands(): readonly IslandLandmark[] {
    return ISLANDS;
  }

  dispose(scene: THREE.Scene): void {
    scene.remove(this.mesh);
    this.mesh.geometry.dispose();
    this.oceanMaterial.dispose();

    scene.remove(this.islandsGroup);
    const disposed = new Set<THREE.BufferGeometry | THREE.Material>();
    this.islandsGroup.traverse((child) => {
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
  }
}
