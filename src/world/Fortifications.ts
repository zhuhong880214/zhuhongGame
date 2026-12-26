import * as THREE from 'three';

export type Vec3 = [number, number, number];
export type RGB = readonly [number, number, number];
export type PointXf = (x: number, y: number, z: number) => Vec3;

export interface GroundCollider {
  x: number;
  baseY: number;
  z: number;
  radius: number;
  height: number;
}

export function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

export function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function sub3(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function norm3(a: Vec3): Vec3 {
  const len = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / len, a[1] / len, a[2] / len];
}

export function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Shared procedural mesh builder producing outward-wound CCW BufferGeometry
 * matching the custom ISLAND_VERTEX_SHADER / ISLAND_FRAGMENT_SHADER attributes.
 */
export class GeomBuilder {
  private readonly hasUv: boolean;
  readonly pos: number[] = [];
  readonly norm: number[] = [];
  readonly col: number[] = [];
  readonly kind: number[] = [];
  readonly uv: number[] = [];
  readonly idx: number[] = [];

  constructor(hasUv = false) {
    this.hasUv = hasUv;
  }

  get vertexCount(): number {
    return this.pos.length / 3;
  }

  vert(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    rgb: RGB,
    k = 0,
    u = 0,
    v = 0
  ): number {
    this.pos.push(x, y, z);
    this.norm.push(nx, ny, nz);
    this.col.push(rgb[0], rgb[1], rgb[2]);
    this.kind.push(k);
    if (this.hasUv) {
      this.uv.push(u, v);
    }
    return this.pos.length / 3 - 1;
  }

  tri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  outTri(a: number, b: number, c: number, cx: number, cy: number, cz: number): void {
    const p = this.pos;
    const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2];
    const bx = p[b * 3], by = p[b * 3 + 1], bz = p[b * 3 + 2];
    const dx = p[c * 3], dy = p[c * 3 + 1], dz = p[c * 3 + 2];
    const n = cross3([bx - ax, by - ay, bz - az], [dx - ax, dy - ay, dz - az]);
    const mid: Vec3 = [(ax + bx + dx) / 3 - cx, (ay + by + dy) / 3 - cy, (az + bz + dz) / 3 - cz];
    if (dot3(n, mid) < 0) {
      this.idx.push(a, c, b);
    } else {
      this.idx.push(a, b, c);
    }
  }

  addQuad(
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    p3: Vec3,
    rgb: RGB,
    k = 0,
    u0 = 0,
    v0 = 0,
    u1 = 1,
    v1 = 1
  ): void {
    const n = norm3(cross3(sub3(p1, p0), sub3(p2, p0)));
    const a = this.vert(p0[0], p0[1], p0[2], n[0], n[1], n[2], rgb, k, u0, v0);
    const b = this.vert(p1[0], p1[1], p1[2], n[0], n[1], n[2], rgb, k, u1, v0);
    const c = this.vert(p2[0], p2[1], p2[2], n[0], n[1], n[2], rgb, k, u1, v1);
    const d = this.vert(p3[0], p3[1], p3[2], n[0], n[1], n[2], rgb, k, u0, v1);
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  addQuadUv(
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    p3: Vec3,
    rgb: RGB,
    uv0: readonly [number, number],
    uv1: readonly [number, number],
    uv2: readonly [number, number],
    uv3: readonly [number, number],
    k = 0
  ): void {
    const n = norm3(cross3(sub3(p1, p0), sub3(p2, p0)));
    const a = this.vert(p0[0], p0[1], p0[2], n[0], n[1], n[2], rgb, k, uv0[0], uv0[1]);
    const b = this.vert(p1[0], p1[1], p1[2], n[0], n[1], n[2], rgb, k, uv1[0], uv1[1]);
    const c = this.vert(p2[0], p2[1], p2[2], n[0], n[1], n[2], rgb, k, uv2[0], uv2[1]);
    const d = this.vert(p3[0], p3[1], p3[2], n[0], n[1], n[2], rgb, k, uv3[0], uv3[1]);
    this.tri(a, b, c);
    this.tri(a, c, d);
  }

  addOutQuad(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, cx: number, cy: number, cz: number, rgb: RGB, k = 0): void {
    let n = norm3(cross3(sub3(p1, p0), sub3(p2, p0)));
    const mid: Vec3 = [
      (p0[0] + p1[0] + p2[0] + p3[0]) * 0.25 - cx,
      (p0[1] + p1[1] + p2[1] + p3[1]) * 0.25 - cy,
      (p0[2] + p1[2] + p2[2] + p3[2]) * 0.25 - cz,
    ];
    if (dot3(n, mid) < 0) {
      n = [-n[0], -n[1], -n[2]];
      const a = this.vert(p0[0], p0[1], p0[2], n[0], n[1], n[2], rgb, k, 0, 0);
      const d = this.vert(p3[0], p3[1], p3[2], n[0], n[1], n[2], rgb, k, 0, 1);
      const c = this.vert(p2[0], p2[1], p2[2], n[0], n[1], n[2], rgb, k, 1, 1);
      const b = this.vert(p1[0], p1[1], p1[2], n[0], n[1], n[2], rgb, k, 1, 0);
      this.tri(a, d, c);
      this.tri(a, c, b);
    } else {
      const a = this.vert(p0[0], p0[1], p0[2], n[0], n[1], n[2], rgb, k, 0, 0);
      const b = this.vert(p1[0], p1[1], p1[2], n[0], n[1], n[2], rgb, k, 1, 0);
      const c = this.vert(p2[0], p2[1], p2[2], n[0], n[1], n[2], rgb, k, 1, 1);
      const d = this.vert(p3[0], p3[1], p3[2], n[0], n[1], n[2], rgb, k, 0, 1);
      this.tri(a, b, c);
      this.tri(a, c, d);
    }
  }

  addBoxXf(
    xf: PointXf,
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    rgb: RGB,
    k = 0
  ): void {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
    const pts: Vec3[] = [
      xf(cx - hx, cy - hy, cz - hz),
      xf(cx + hx, cy - hy, cz - hz),
      xf(cx + hx, cy + hy, cz - hz),
      xf(cx - hx, cy + hy, cz - hz),
      xf(cx - hx, cy - hy, cz + hz),
      xf(cx + hx, cy - hy, cz + hz),
      xf(cx + hx, cy + hy, cz + hz),
      xf(cx - hx, cy + hy, cz + hz),
    ];
    const center = xf(cx, cy, cz);
    const faces: readonly [number, number, number, number][] = [
      [4, 5, 6, 7],
      [1, 0, 3, 2],
      [5, 1, 2, 6],
      [0, 4, 7, 3],
      [7, 6, 2, 3],
      [0, 1, 5, 4],
    ];
    for (const f of faces) {
      this.addOutQuad(pts[f[0]], pts[f[1]], pts[f[2]], pts[f[3]], center[0], center[1], center[2], rgb, k);
    }
  }

  addCylY(
    xf: PointXf,
    cx: number,
    cy: number,
    cz: number,
    rBot: number,
    rTop: number,
    h: number,
    segs: number,
    rgb: RGB,
    capTop = true,
    capBot = false,
    k = 0
  ): void {
    const bRing: number[] = [];
    const tRing: number[] = [];
    const nc = xf(cx, cy, cz);
    const center = xf(cx, cy + h * 0.5, cz);
    const upPt = xf(cx, cy + 1, cz);
    const upN = norm3(sub3(upPt, nc));

    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const pb = xf(cx + ca * rBot, cy, cz + sa * rBot);
      const pt = xf(cx + ca * rTop, cy + h, cz + sa * rTop);
      const n0 = xf(cx + ca * Math.max(0.1, rBot), cy, cz + sa * Math.max(0.1, rBot));
      const radDir = sub3(n0, nc);
      const rn = norm3([
        radDir[0] + upN[0] * 0.12 * (rBot - rTop),
        radDir[1] + upN[1] * 0.12 * (rBot - rTop),
        radDir[2] + upN[2] * 0.12 * (rBot - rTop),
      ]);
      bRing.push(this.vert(pb[0], pb[1], pb[2], rn[0], rn[1], rn[2], rgb, k));
      tRing.push(this.vert(pt[0], pt[1], pt[2], rn[0], rn[1], rn[2], rgb, k));
    }

    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      this.outTri(bRing[i], bRing[j], tRing[j], center[0], center[1], center[2]);
      this.outTri(bRing[i], tRing[j], tRing[i], center[0], center[1], center[2]);
    }
    if (capTop) {
      const tc = xf(cx, cy + h, cz);
      const ci = this.vert(tc[0], tc[1], tc[2], upN[0], upN[1], upN[2], rgb, k);
      const refPt = xf(cx, cy + h - 1, cz);
      for (let i = 0; i < segs; i++) {
        this.outTri(ci, tRing[i], tRing[(i + 1) % segs], refPt[0], refPt[1], refPt[2]);
      }
    }
    if (capBot) {
      const bc = xf(cx, cy, cz);
      const ci = this.vert(bc[0], bc[1], bc[2], -upN[0], -upN[1], -upN[2], rgb, k);
      const refPt = xf(cx, cy + 1, cz);
      for (let i = 0; i < segs; i++) {
        this.outTri(ci, bRing[(i + 1) % segs], bRing[i], refPt[0], refPt[1], refPt[2]);
      }
    }
  }

  toBufferGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geo.setAttribute('aColor', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setAttribute('aKind', new THREE.Float32BufferAttribute(this.kind, 1));
    if (this.hasUv) {
      geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    }
    if (this.vertexCount <= 65535) {
      geo.setIndex(new THREE.Uint16BufferAttribute(this.idx, 1));
    } else {
      geo.setIndex(new THREE.Uint32BufferAttribute(this.idx, 1));
    }
    geo.computeBoundingSphere();
    return geo;
  }
}

export function makeTransform(
  ox: number,
  oy: number,
  oz: number,
  yaw = 0,
  roll = 0,
  pitch = 0,
  scale = 1
): PointXf {
  const cy = Math.cos(yaw), sy = Math.sin(yaw);
  const cr = Math.cos(roll), sr = Math.sin(roll);
  const cp = Math.cos(pitch), sp = Math.sin(pitch);
  return (x: number, y: number, z: number): Vec3 => {
    const lx = x * scale, ly = y * scale, lz = z * scale;
    const x1 = lx * cr - ly * sr;
    const y1 = lx * sr + ly * cr;
    const z1 = lz;
    const x2 = x1;
    const y2 = y1 * cp - z1 * sp;
    const z2 = y1 * sp + z1 * cp;
    return [ox + x2 * cy + z2 * sy, oy + y2, oz - x2 * sy + z2 * cy];
  };
}

// ==================== 6 Reusable Procedural Fortification / Structure Builders ====================

/** 1a) Quonset Barrel-Vault Steel Hangar */
export function addHangar(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const concrete: RGB = [0.64, 0.63, 0.60];
  const steel: RGB = [0.46, 0.50, 0.48];
  const roofDark: RGB = [0.32, 0.36, 0.35];
  const door: RGB = [0.09, 0.11, 0.13];

  gb.addBoxXf(xf, 0, 0.4, 0, 28, 0.8, 38, concrete);
  gb.addBoxXf(xf, -11.5, 5.2, 0, 3.0, 9.6, 36, steel);
  gb.addBoxXf(xf, 11.5, 5.2, 0, 3.0, 9.6, 36, steel);

  const segs = 7, hw = 13.4, rH = 6.2;
  const vaultCtr = xf(0, 9.4, 0);
  const frontCtr = xf(0, 9.4, 18);
  const backCtr = xf(0, 9.4, -18);
  const fnFront = norm3(sub3(frontCtr, vaultCtr));
  const fnBack: Vec3 = [-fnFront[0], -fnFront[1], -fnFront[2]];

  for (let i = 0; i < segs; i++) {
    const a0 = Math.PI * (i / segs);
    const a1 = Math.PI * ((i + 1) / segs);
    const x0 = Math.cos(a0) * hw, y0 = 9.4 + Math.sin(a0) * rH;
    const x1 = Math.cos(a1) * hw, y1 = 9.4 + Math.sin(a1) * rH;
    const col = i % 2 === 0 ? steel : roofDark;
    gb.addOutQuad(
      xf(x0, y0, -18),
      xf(x1, y1, -18),
      xf(x1, y1, 18),
      xf(x0, y0, 18),
      vaultCtr[0],
      vaultCtr[1],
      vaultCtr[2],
      col
    );

    const p0f = xf(x0, y0, 18), p1f = xf(x1, y1, 18);
    const v0f = gb.vert(p0f[0], p0f[1], p0f[2], fnFront[0], fnFront[1], fnFront[2], roofDark);
    const v1f = gb.vert(p1f[0], p1f[1], p1f[2], fnFront[0], fnFront[1], fnFront[2], roofDark);
    const vcf = gb.vert(frontCtr[0], frontCtr[1], frontCtr[2], fnFront[0], fnFront[1], fnFront[2], roofDark);
    gb.outTri(vcf, v0f, v1f, vaultCtr[0], vaultCtr[1], vaultCtr[2]);

    const p0b = xf(x0, y0, -18), p1b = xf(x1, y1, -18);
    const v0b = gb.vert(p0b[0], p0b[1], p0b[2], fnBack[0], fnBack[1], fnBack[2], roofDark);
    const v1b = gb.vert(p1b[0], p1b[1], p1b[2], fnBack[0], fnBack[1], fnBack[2], roofDark);
    const vcb = gb.vert(backCtr[0], backCtr[1], backCtr[2], fnBack[0], fnBack[1], fnBack[2], roofDark);
    gb.outTri(vcb, v1b, v0b, vaultCtr[0], vaultCtr[1], vaultCtr[2]);
  }
  gb.addBoxXf(xf, 0, 5.0, 17.8, 19.6, 8.6, 0.8, door);
  gb.addBoxXf(xf, 0, 5.0, -17.8, 19.6, 8.6, 0.8, door);
  gb.addBoxXf(xf, 0, 15.65, 0, 4.5, 0.25, 14, [0.92, 0.90, 0.82]);
}

/** 1b) Control Tower (Red-White checkered cab) */
export function addControlTower(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const white: RGB = [0.90, 0.89, 0.86];
  const red: RGB = [0.76, 0.19, 0.16];
  const glass: RGB = [0.16, 0.34, 0.50];
  const steel: RGB = [0.28, 0.31, 0.34];

  gb.addBoxXf(xf, 0, 4.5, 0, 12, 9, 12, white);
  gb.addBoxXf(xf, 0, 11.5, 0, 8.5, 6, 8.5, red);
  gb.addBoxXf(xf, 0, 16.5, 0, 8.0, 4.5, 8.0, white);
  gb.addBoxXf(xf, 0, 19.8, 0, 10.6, 2.2, 10.6, white);
  gb.addBoxXf(xf, 0, 22.8, 0, 9.6, 3.8, 9.6, glass);
  gb.addBoxXf(xf, 0, 25.3, 0, 11.2, 1.3, 11.2, red);
  gb.addCylY(xf, 0, 25.9, 0, 0.35, 0.15, 9.5, 6, steel, true);
  gb.addBoxXf(xf, 0, 32.0, 0, 5.2, 0.25, 0.25, white);
}

/** 1c) Parked Low-Poly Navy Fighter silhouette */
export function addParkedFighter(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const navy: RGB = [0.16, 0.30, 0.48];
  const wing: RGB = [0.20, 0.36, 0.55];
  const star: RGB = [0.94, 0.96, 0.98];
  const glass: RGB = [0.46, 0.72, 0.90];

  gb.addBoxXf(xf, 0, 1.6, 0, 1.6, 1.5, 8.8, navy);
  gb.addBoxXf(xf, 0, 1.5, -0.6, 11.6, 0.35, 2.2, wing);
  gb.addBoxXf(xf, -3.5, 1.72, -0.6, 1.15, 0.1, 1.15, star);
  gb.addBoxXf(xf, 3.5, 1.72, -0.6, 1.15, 0.1, 1.15, star);
  gb.addBoxXf(xf, 0, 1.8, 3.8, 3.8, 0.25, 1.0, wing);
  gb.addBoxXf(xf, 0, 2.8, 3.7, 0.32, 2.0, 1.2, navy);
  gb.addBoxXf(xf, 0, 2.55, 0.2, 1.0, 0.85, 2.2, glass);
}

/** 2) Ring AA Battery Revetment (Static pit + optional separate/merged gun head) */
export function addAABatteryBase(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const conc: RGB = [0.64, 0.62, 0.56];
  const bag: RGB = [0.58, 0.52, 0.40];
  const pit: RGB = [0.36, 0.35, 0.33];
  const ammo: RGB = [0.48, 0.42, 0.28];

  gb.addCylY(xf, 0, -0.8, 0, 13.8, 12.8, 1.8, 12, conc, true);
  const N = 12, rIn = 8.4, rOut = 11.8, hWall = 3.8;
  const centerOut = xf(0, 2.2, 0);
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2;
    const a1 = ((i + 1) / N) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const col = i % 2 === 0 ? bag : conc;
    const midA = (a0 + a1) * 0.5;
    const innerRef = xf(Math.cos(midA) * rIn * 0.5, 2.2, Math.sin(midA) * rIn * 0.5);
    const outerRef = xf(Math.cos(midA) * rOut * 1.6, 2.2, Math.sin(midA) * rOut * 1.6);
    const topBelow = xf(Math.cos(midA) * (rIn + rOut) * 0.5, 1.0, Math.sin(midA) * (rIn + rOut) * 0.5);

    gb.addOutQuad(
      xf(c0 * rOut, 0.8, s0 * rOut),
      xf(c1 * rOut, 0.8, s1 * rOut),
      xf(c1 * rOut * 0.92, hWall, s1 * rOut * 0.92),
      xf(c0 * rOut * 0.92, hWall, s0 * rOut * 0.92),
      innerRef[0],
      innerRef[1],
      innerRef[2],
      col
    );
    gb.addOutQuad(
      xf(c0 * rIn * 1.04, hWall, s0 * rIn * 1.04),
      xf(c1 * rIn * 1.04, hWall, s1 * rIn * 1.04),
      xf(c1 * rIn, 0.8, s1 * rIn),
      xf(c0 * rIn, 0.8, s0 * rIn),
      outerRef[0],
      outerRef[1],
      outerRef[2],
      pit
    );
    gb.addOutQuad(
      xf(c0 * rOut * 0.92, hWall, s0 * rOut * 0.92),
      xf(c1 * rOut * 0.92, hWall, s1 * rOut * 0.92),
      xf(c1 * rIn * 1.04, hWall, s1 * rIn * 1.04),
      xf(c0 * rIn * 1.04, hWall, s0 * rIn * 1.04),
      topBelow[0],
      topBelow[1],
      topBelow[2],
      bag
    );
  }
  gb.addCylY(xf, 0, 1.0, 0, 3.2, 2.6, 1.8, 10, pit, true);
  gb.addBoxXf(xf, 5.4, 1.8, 0, 2.4, 1.8, 4.2, ammo);
  gb.addBoxXf(xf, -5.4, 1.8, 0, 2.4, 1.8, 4.2, ammo);
  void centerOut;
}

export function addAAGunHead(gb: GeomBuilder, ox = 0, oy = 0, oz = 0, yaw = 0, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const steel: RGB = [0.22, 0.25, 0.26];
  const shield: RGB = [0.34, 0.36, 0.32];
  gb.addBoxXf(xf, 0, 1.2, 0, 4.4, 2.2, 3.2, shield);
  gb.addBoxXf(xf, -1.0, 3.0, -3.0, 0.55, 0.55, 7.6, steel, 0);
  gb.addBoxXf(xf, 1.0, 3.0, -3.0, 0.55, 0.55, 7.6, steel, 0);
}

/** 3) Reinforced Concrete Pillbox Bunker / Command Post */
export function addBunker(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const conc: RGB = [0.62, 0.61, 0.57];
  const dark: RGB = [0.06, 0.06, 0.07];
  const moss: RGB = [0.26, 0.36, 0.20];

  gb.addCylY(xf, 0, -1.5, 0, 13.5, 11.4, 5.0, 8, conc, false);
  gb.addCylY(xf, 0, 3.5, 0, 11.6, 9.8, 2.4, 8, conc, true);
  gb.addBoxXf(xf, 0, 3.6, 10.6, 10.2, 1.2, 1.4, dark);
  gb.addBoxXf(xf, 0, 4.5, 11.2, 11.6, 0.9, 2.2, conc);
  gb.addBoxXf(xf, 0, 6.2, 0, 13.2, 1.4, 12.6, moss);
  gb.addBoxXf(xf, 0, 2.0, -10.8, 3.2, 3.6, 1.4, dark);
}

/** 4a) Early-Warning Radar Tower static steel truss base */
export function addRadarTowerBase(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const conc: RGB = [0.58, 0.57, 0.54];
  const steel: RGB = [0.34, 0.38, 0.42];
  const shack: RGB = [0.72, 0.72, 0.66];

  gb.addBoxXf(xf, 0, -1.2, 0, 18, 3.8, 18, conc);
  gb.addBoxXf(xf, -5.0, 2.5, 4.2, 5.8, 3.8, 4.8, shack);
  const legs: readonly [number, number][] = [
    [-5.2, -5.2],
    [5.2, -5.2],
    [5.2, 5.2],
    [-5.2, 5.2],
  ];
  for (const [lx, lz] of legs) {
    gb.addBoxXf(xf, lx * 0.72, 12.5, lz * 0.72, 1.1, 24.5, 1.1, steel);
  }
  for (const hy of [7.5, 14.5, 21.5]) {
    const s = mix(10.8, 6.2, hy / 24);
    gb.addBoxXf(xf, 0, hy, s * 0.5, s, 0.8, 0.8, steel);
    gb.addBoxXf(xf, 0, hy, -s * 0.5, s, 0.8, 0.8, steel);
    gb.addBoxXf(xf, s * 0.5, hy, 0, 0.8, 0.8, s, steel);
    gb.addBoxXf(xf, -s * 0.5, hy, 0, 0.8, 0.8, s, steel);
  }
  gb.addCylY(xf, 0, 23.8, 0, 4.2, 4.2, 2.2, 8, conc, true);
}

/** 4b) Rotating SCR-270 parabolic grid dish mesh */
export function buildRadarDishGeometry(scale = 1): THREE.BufferGeometry {
  const gb = new GeomBuilder(false);
  const xf = makeTransform(0, 0, 0, 0, 0, 0, scale);
  const steel: RGB = [0.80, 0.83, 0.86];
  const red: RGB = [0.82, 0.22, 0.16];
  const dark: RGB = [0.22, 0.26, 0.30];

  gb.addCylY(xf, 0, 0, 0, 1.4, 1.2, 4.6, 8, dark, true);
  for (let i = -3; i <= 3; i++) {
    const x = i * 2.2;
    const z = i * i * 0.26;
    gb.addBoxXf(xf, x, 5.2, z, 0.45, 7.6, 0.45, steel);
  }
  for (let j = -2; j <= 2; j++) {
    const y = 5.2 + j * 1.5;
    gb.addBoxXf(xf, 0, y, 0.8, 14.0, 0.38, 0.38, j === 0 ? red : steel);
  }
  gb.addBoxXf(xf, 0, 5.2, 5.2, 0.65, 0.65, 5.4, dark);
  gb.addBoxXf(xf, 0, 5.2, 8.0, 1.8, 1.4, 0.8, red);
  return gb.toBufferGeometry();
}

/** 5) White Cylindrical Oil Storage Tank (High-value Pearl Harbor defense target) */
export function addOilTank(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const white: RGB = [0.95, 0.94, 0.91];
  const red: RGB = [0.78, 0.20, 0.16];
  const roof: RGB = [0.84, 0.85, 0.82];
  const dark: RGB = [0.26, 0.28, 0.30];

  gb.addCylY(xf, 0, -0.8, 0, 17.6, 17.2, 1.4, 16, [0.58, 0.56, 0.52], true);
  gb.addCylY(xf, 0, 0.6, 0, 16.0, 16.0, 12.2, 18, white, false);
  gb.addCylY(xf, 0, 12.8, 0, 16.06, 16.06, 2.2, 18, red, false);
  gb.addCylY(xf, 0, 15.0, 0, 16.0, 16.0, 3.0, 18, white, false);
  gb.addCylY(xf, 0, 18.0, 0, 16.3, 0.6, 3.4, 18, roof, true);
  gb.addCylY(xf, 0, 20.8, 0, 1.8, 1.8, 1.4, 8, dark, true);
  gb.addBoxXf(xf, 16.3, 9.2, 0, 0.9, 17.2, 1.6, dark);
}

/** 6) Half-Sunk Tilted Rusted Shipwreck (Low-altitude flight hazard) */
export function addShipwreck(
  gb: GeomBuilder,
  ox: number,
  oy: number,
  oz: number,
  yaw: number,
  scale = 1,
  listRoll = 0.42
): void {
  const xf = makeTransform(ox, oy, oz, yaw, listRoll, 0.14, scale);
  const rust: RGB = [0.34, 0.21, 0.14];
  const charred: RGB = [0.16, 0.14, 0.13];
  const deck: RGB = [0.28, 0.24, 0.20];
  const mast: RGB = [0.42, 0.28, 0.18];

  gb.addBoxXf(xf, 0, -1.0, 0, 16.5, 9.2, 74, rust);
  gb.addBoxXf(xf, 0, 3.8, 0, 15.2, 0.9, 72, deck);
  gb.addBoxXf(xf, 0, -0.4, -41, 10.5, 8.2, 12, charred);
  gb.addBoxXf(xf, 0, 0.2, -49, 4.8, 7.2, 7, rust);
  gb.addBoxXf(xf, 0, 8.6, 4, 11.2, 8.8, 14, rust);
  gb.addBoxXf(xf, 0, 14.0, 5, 7.4, 3.2, 8.5, charred);
  gb.addCylY(xf, 0, 11.5, -10, 2.8, 2.3, 12, 8, charred, true);
  gb.addCylY(xf, 0, 12.2, 12, 0.9, 0.45, 22, 6, mast, true);
  gb.addBoxXf(xf, 0, 26.0, 12, 9.5, 0.6, 0.6, rust);
}

/** Moored Battleship Row Grey Hull (Ford Island context prop) */
export function addMooredShip(
  gb: GeomBuilder,
  ox: number,
  oy: number,
  oz: number,
  yaw: number,
  len = 104,
  beam = 16
): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, 1);
  const hull: RGB = [0.34, 0.38, 0.42];
  const deck: RGB = [0.46, 0.40, 0.30];
  const superC: RGB = [0.42, 0.45, 0.48];
  const dark: RGB = [0.16, 0.19, 0.22];

  gb.addBoxXf(xf, 0, 1.8, 0, beam, 6.2, len, hull);
  gb.addBoxXf(xf, 0, 5.1, 0, beam * 0.94, 0.6, len * 0.95, deck);
  gb.addBoxXf(xf, 0, 2.0, -len * 0.54, beam * 0.55, 5.8, len * 0.14, hull);
  gb.addBoxXf(xf, 0, 9.0, 4, beam * 0.62, 7.6, len * 0.24, superC);
  gb.addBoxXf(xf, 0, 14.5, -2, beam * 0.38, 4.2, len * 0.12, dark);
  gb.addCylY(xf, 0, 12.5, 11, beam * 0.16, beam * 0.14, 7.5, 8, dark, true);
  gb.addBoxXf(xf, 0, 6.6, -len * 0.30, beam * 0.48, 2.8, 8.5, superC);
  gb.addBoxXf(xf, 0, 6.6, len * 0.32, beam * 0.48, 2.8, 8.5, superC);
}

export function addPier(
  gb: GeomBuilder,
  ox: number,
  oy: number,
  oz: number,
  yaw: number,
  w: number,
  l: number
): void {
  const xf = makeTransform(ox, oy, oz, yaw);
  gb.addBoxXf(xf, 0, 1.6, 0, w, 2.6, l, [0.58, 0.56, 0.52]);
}

/** Procedural 256×512 paved asphalt runway texture (piano keys, 04/22, dashed centerline) */
export function createRunwayTexture(): THREE.CanvasTexture {
  const W = 256;
  const H = 512;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#474c52';
  ctx.fillRect(0, 0, W, H);
  for (let y = 0; y < H; y += 32) {
    ctx.fillStyle = y % 64 === 0 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(0, y, W, 32);
    ctx.fillStyle = 'rgba(20,24,28,0.25)';
    ctx.fillRect(0, y, W, 1.5);
  }
  ctx.fillStyle = '#e5e7eb';
  ctx.fillRect(18, 8, 5, H - 16);
  ctx.fillRect(W - 23, 8, 5, H - 16);
  for (let i = 0; i < 6; i++) {
    const px = 38 + i * 32;
    ctx.fillRect(px, 22, 18, 34);
    ctx.fillRect(px, H - 56, 18, 34);
  }
  ctx.fillStyle = '#f8fafc';
  for (let y = 96; y < H - 96; y += 38) {
    ctx.fillRect(W * 0.5 - 4, y, 8, 22);
  }
  ctx.font = 'bold 34px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('04', W * 0.5, 92);
  ctx.save();
  ctx.translate(W * 0.5, H - 80);
  ctx.rotate(Math.PI);
  ctx.fillText('22', 0, 12);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
