import * as THREE from 'three';

export type Vec3 = [number, number, number];
export type RGB = readonly [number, number, number];
export type PointXf = (x: number, y: number, z: number) => Vec3;
export type HullStation = readonly [z: number, halfBeamBot: number, halfBeamTop: number, yBot: number, yBoot: number, yDeck: number];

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
 * aKind: 0=terrain/rock, 1=palm frond, 2=canopy, 3=concrete/architecture, 4=naval steel/glass/dome.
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

  get triCount(): number {
    return this.idx.length / 3;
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
    k = 3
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
    k = 3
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
        radDir[0] + upN[0] * 0.14 * (rBot - rTop),
        radDir[1] + upN[1] * 0.14 * (rBot - rTop),
        radDir[2] + upN[2] * 0.14 * (rBot - rTop),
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

  /** Arbitrary-axis tapered cylinder/strut for barrels, X-braces, tripod masts, cranes & pipelines */
  addRodXf(
    xf: PointXf,
    x0: number,
    y0: number,
    z0: number,
    x1: number,
    y1: number,
    z1: number,
    r0: number,
    r1: number,
    segs: number,
    rgb: RGB,
    k = 3,
    capEnds = true
  ): void {
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz);
    if (len < 0.001) return;
    const axis: Vec3 = [dx / len, dy / len, dz / len];
    const ref: Vec3 = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = norm3(cross3(axis, ref));
    const v = cross3(axis, u);

    const pStart = xf(x0, y0, z0);
    const pEnd = xf(x1, y1, z1);
    const mid = xf((x0 + x1) * 0.5, (y0 + y1) * 0.5, (z0 + z1) * 0.5);
    const axisW = norm3(sub3(pEnd, pStart));

    const ring0: number[] = [];
    const ring1: number[] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i / segs) * Math.PI * 2;
      const ca = Math.cos(a), sa = Math.sin(a);
      const rx = u[0] * ca + v[0] * sa;
      const ry = u[1] * ca + v[1] * sa;
      const rz = u[2] * ca + v[2] * sa;
      const p0 = xf(x0 + rx * r0, y0 + ry * r0, z0 + rz * r0);
      const p1 = xf(x1 + rx * r1, y1 + ry * r1, z1 + rz * r1);
      const n0 = norm3(sub3(p0, pStart));
      ring0.push(this.vert(p0[0], p0[1], p0[2], n0[0], n0[1], n0[2], rgb, k));
      ring1.push(this.vert(p1[0], p1[1], p1[2], n0[0], n0[1], n0[2], rgb, k));
    }

    for (let i = 0; i < segs; i++) {
      const j = (i + 1) % segs;
      this.outTri(ring0[i], ring0[j], ring1[j], mid[0], mid[1], mid[2]);
      this.outTri(ring0[i], ring1[j], ring1[i], mid[0], mid[1], mid[2]);
    }
    if (capEnds && r0 > 0.01) {
      const c0 = this.vert(pStart[0], pStart[1], pStart[2], -axisW[0], -axisW[1], -axisW[2], rgb, k);
      for (let i = 0; i < segs; i++) {
        this.outTri(c0, ring0[(i + 1) % segs], ring0[i], pEnd[0], pEnd[1], pEnd[2]);
      }
    }
    if (capEnds && r1 > 0.01) {
      const c1 = this.vert(pEnd[0], pEnd[1], pEnd[2], axisW[0], axisW[1], axisW[2], rgb, k);
      for (let i = 0; i < segs; i++) {
        this.outTri(c1, ring1[i], ring1[(i + 1) % segs], pStart[0], pStart[1], pStart[2]);
      }
    }
  }

  /** Multi-station lofted ship hull with anti-fouling red boot-topping stripe & teak/steel deck */
  addLoftedHullXf(
    xf: PointXf,
    stations: readonly HullStation[],
    hullRgb: RGB,
    bootRgb: RGB,
    deckRgb: RGB,
    k = 4
  ): void {
    for (let i = 0; i < stations.length - 1; i++) {
      const [z0, b0, t0, yb0, ym0, yd0] = stations[i];
      const [z1, b1, t1, yb1, ym1, yd1] = stations[i + 1];
      const midIn = xf(0, (yb0 + yd0 + yb1 + yd1) * 0.25, (z0 + z1) * 0.5);
      const deckRef = xf(0, Math.min(yd0, yd1) - 2.0, (z0 + z1) * 0.5);

      const m0 = mix(b0, t0, 0.42);
      const m1 = mix(b1, t1, 0.42);

      // Port (-X) boot-topping & freeboard
      this.addOutQuad(xf(-b0, yb0, z0), xf(-b1, yb1, z1), xf(-m1, ym1, z1), xf(-m0, ym0, z0), midIn[0], midIn[1], midIn[2], bootRgb, k);
      this.addOutQuad(xf(-m0, ym0, z0), xf(-m1, ym1, z1), xf(-t1, yd1, z1), xf(-t0, yd0, z0), midIn[0], midIn[1], midIn[2], hullRgb, k);
      // Starboard (+X) boot-topping & freeboard
      this.addOutQuad(xf(b0, yb0, z0), xf(m0, ym0, z0), xf(m1, ym1, z1), xf(b1, yb1, z1), midIn[0], midIn[1], midIn[2], bootRgb, k);
      this.addOutQuad(xf(m0, ym0, z0), xf(t0, yd0, z0), xf(t1, yd1, z1), xf(m1, ym1, z1), midIn[0], midIn[1], midIn[2], hullRgb, k);
      // Deck
      if (t0 > 0.05 || t1 > 0.05) {
        this.addOutQuad(xf(-t0, yd0, z0), xf(-t1, yd1, z1), xf(t1, yd1, z1), xf(t0, yd0, z0), deckRef[0], deckRef[1], deckRef[2], deckRgb, k);
      }
    }
    // Bow cap (if nonzero width)
    const bow = stations[0];
    if (bow[2] > 0.25) {
      const ref = xf(0, (bow[3] + bow[5]) * 0.5, bow[0] + 4.0);
      this.addOutQuad(xf(-bow[1], bow[3], bow[0]), xf(bow[1], bow[3], bow[0]), xf(bow[2], bow[5], bow[0]), xf(-bow[2], bow[5], bow[0]), ref[0], ref[1], ref[2], hullRgb, k);
    }
    // Stern cap
    const st = stations[stations.length - 1];
    if (st[2] > 0.25) {
      const ref = xf(0, (st[3] + st[5]) * 0.5, st[0] - 4.0);
      this.addOutQuad(xf(-st[1], st[3], st[0]), xf(-st[2], st[5], st[0]), xf(st[2], st[5], st[0]), xf(st[1], st[3], st[0]), ref[0], ref[1], ref[2], hullRgb, k);
    }
  }

  /** Gable-roofed military building with foundation plinth, overhanging eaves, pediments & window bands */
  addGableBuildingXf(
    xf: PointXf,
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    wallH: number,
    roofH: number,
    sz: number,
    wallRgb: RGB,
    roofRgb: RGB,
    trimRgb: RGB,
    winRgb: RGB
  ): void {
    const hw = sx * 0.5, hl = sz * 0.5;
    const oh = 0.8; // roof overhang
    const plinthH = 0.7;
    const center = xf(cx, cy + wallH * 0.5, cz);

    // Concrete plinth & walls
    this.addBoxXf(xf, cx, cy + plinthH * 0.5 - 0.35, cz, sx + 0.6, plinthH + 0.7, sz + 0.6, trimRgb, 3);
    this.addBoxXf(xf, cx, cy + plinthH + wallH * 0.5, cz, sx, wallH, sz, wallRgb, 3);

    // Window strip bands along both long sides
    const tiers = wallH >= 6.5 ? [0.36, 0.72] : [0.54];
    for (const ty of tiers) {
      const wy = cy + plinthH + wallH * ty;
      this.addBoxXf(xf, cx - hw - 0.08, wy, cz, 0.2, 1.05, sz * 0.82, winRgb, 4);
      this.addBoxXf(xf, cx + hw + 0.08, wy, cz, 0.2, 1.05, sz * 0.82, winRgb, 4);
    }

    // Pitched overhanging roof + ridge cap
    const eaveY = cy + plinthH + wallH;
    const ridgeY = eaveY + roofH;
    this.addOutQuad(
      xf(cx - hw - oh, eaveY - 0.15, cz - hl - oh),
      xf(cx - hw - oh, eaveY - 0.15, cz + hl + oh),
      xf(cx, ridgeY, cz + hl + oh),
      xf(cx, ridgeY, cz - hl - oh),
      center[0], center[1], center[2], roofRgb, 3
    );
    this.addOutQuad(
      xf(cx, ridgeY, cz - hl - oh),
      xf(cx, ridgeY, cz + hl + oh),
      xf(cx + hw + oh, eaveY - 0.15, cz + hl + oh),
      xf(cx + hw + oh, eaveY - 0.15, cz - hl - oh),
      center[0], center[1], center[2], roofRgb, 3
    );
    this.addBoxXf(xf, cx, ridgeY + 0.12, cz, 0.55, 0.35, sz + oh * 2, trimRgb, 3);

    // Triangular gable end pediments
    const addGableEnd = (gz: number): void => {
      const gRef = xf(cx, eaveY + roofH * 0.2, gz + (gz > cz ? -2.0 : 2.0));
      const pL = xf(cx - hw, eaveY, gz);
      const pR = xf(cx + hw, eaveY, gz);
      const pT = xf(cx, ridgeY - 0.08, gz);
      const n = norm3(cross3(sub3(pR, pL), sub3(pT, pL)));
      const a = this.vert(pL[0], pL[1], pL[2], n[0], n[1], n[2], wallRgb, 3);
      const b = this.vert(pR[0], pR[1], pR[2], n[0], n[1], n[2], wallRgb, 3);
      const c = this.vert(pT[0], pT[1], pT[2], n[0], n[1], n[2], wallRgb, 3);
      this.outTri(a, b, c, gRef[0], gRef[1], gRef[2]);
    };
    addGableEnd(cz - hl);
    addGableEnd(cz + hl);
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

// ==================== 1. Airfield Buildings & Fortifications ====================

/** 1a) High-Detail Barrel-Vault Hangar: ribs, monitor skylight, vents, open bay doors & side annex */
export function addHangar(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const concrete: RGB = [0.64, 0.63, 0.59];
  const steel: RGB = [0.46, 0.50, 0.48];
  const roofDark: RGB = [0.31, 0.35, 0.34];
  const ribCol: RGB = [0.24, 0.27, 0.28];
  const doorCol: RGB = [0.38, 0.42, 0.41];
  const bayDark: RGB = [0.06, 0.08, 0.10];
  const stripeRed: RGB = [0.78, 0.20, 0.16];
  const stripeWhite: RGB = [0.92, 0.90, 0.85];
  const skylight: RGB = [0.56, 0.72, 0.82];

  // Apron plinth & thick side walls
  gb.addBoxXf(xf, 0, 0.3, 0, 31, 1.0, 40, concrete, 3);
  gb.addBoxXf(xf, -12.0, 5.2, 0, 2.8, 9.6, 36.4, steel, 3);
  gb.addBoxXf(xf, 12.0, 5.2, 0, 2.8, 9.6, 36.4, steel, 3);

  // Hazard corner stripes (red/white)
  for (const sx of [-13.48, 13.48]) {
    for (const sz of [-17.4, 17.4]) {
      gb.addBoxXf(xf, sx, 2.2, sz, 0.25, 2.2, 2.0, stripeRed, 3);
      gb.addBoxXf(xf, sx, 4.4, sz, 0.25, 2.2, 2.0, stripeWhite, 3);
    }
  }

  // Side lean-to machine shop annex with dark window strip
  gb.addBoxXf(xf, 15.6, 3.0, 2.0, 5.0, 5.2, 22.0, concrete, 3);
  gb.addBoxXf(xf, 15.8, 5.85, 2.0, 5.5, 0.45, 22.8, roofDark, 3);
  gb.addBoxXf(xf, 18.16, 3.6, 2.0, 0.2, 1.35, 16.0, bayDark, 4);

  // 11-segment barrel-vault corrugated steel roof
  const segs = 11, hw = 13.4, rH = 6.2;
  const vaultCtr = xf(0, 9.4, 0);
  const frontCtr = xf(0, 9.4, 18.2);
  const backCtr = xf(0, 9.4, -18.2);
  const fnFront = norm3(sub3(frontCtr, vaultCtr));
  const fnBack: Vec3 = [-fnFront[0], -fnFront[1], -fnFront[2]];

  for (let i = 0; i < segs; i++) {
    const a0 = Math.PI * (i / segs);
    const a1 = Math.PI * ((i + 1) / segs);
    const x0 = Math.cos(a0) * hw, y0 = 9.4 + Math.sin(a0) * rH;
    const x1 = Math.cos(a1) * hw, y1 = 9.4 + Math.sin(a1) * rH;
    const col = i % 2 === 0 ? steel : roofDark;
    gb.addOutQuad(xf(x0, y0, -18.2), xf(x1, y1, -18.2), xf(x1, y1, 18.2), xf(x0, y0, 18.2), vaultCtr[0], vaultCtr[1], vaultCtr[2], col, 3);

    const p0f = xf(x0, y0, 18.2), p1f = xf(x1, y1, 18.2);
    const v0f = gb.vert(p0f[0], p0f[1], p0f[2], fnFront[0], fnFront[1], fnFront[2], roofDark, 3);
    const v1f = gb.vert(p1f[0], p1f[1], p1f[2], fnFront[0], fnFront[1], fnFront[2], roofDark, 3);
    const vcf = gb.vert(frontCtr[0], frontCtr[1], frontCtr[2], fnFront[0], fnFront[1], fnFront[2], roofDark, 3);
    gb.outTri(vcf, v0f, v1f, vaultCtr[0], vaultCtr[1], vaultCtr[2]);

    const p0b = xf(x0, y0, -18.2), p1b = xf(x1, y1, -18.2);
    const v0b = gb.vert(p0b[0], p0b[1], p0b[2], fnBack[0], fnBack[1], fnBack[2], roofDark, 3);
    const v1b = gb.vert(p1b[0], p1b[1], p1b[2], fnBack[0], fnBack[1], fnBack[2], roofDark, 3);
    const vcb = gb.vert(backCtr[0], backCtr[1], backCtr[2], fnBack[0], fnBack[1], fnBack[2], roofDark, 3);
    gb.outTri(vcb, v1b, v0b, vaultCtr[0], vaultCtr[1], vaultCtr[2]);
  }

  // 4 raised exterior steel arch ribs
  for (const rz of [-13.5, -4.5, 4.5, 13.5]) {
    for (let i = 0; i < 6; i++) {
      const a0 = Math.PI * (i / 6), a1 = Math.PI * ((i + 1) / 6);
      gb.addRodXf(
        xf,
        Math.cos(a0) * (hw + 0.35), 9.4 + Math.sin(a0) * (rH + 0.35), rz,
        Math.cos(a1) * (hw + 0.35), 9.4 + Math.sin(a1) * (rH + 0.35), rz,
        0.42, 0.42, 4, ribCol, 3, false
      );
    }
  }

  // Ridge monitor skylight + 3 cylindrical roof ventilators + white marker bar
  gb.addBoxXf(xf, 0, 15.9, 0, 4.8, 1.35, 22.0, ribCol, 3);
  gb.addBoxXf(xf, -2.46, 15.9, 0, 0.16, 0.78, 20.5, skylight, 4);
  gb.addBoxXf(xf, 2.46, 15.9, 0, 0.16, 0.78, 20.5, skylight, 4);
  gb.addBoxXf(xf, 0, 16.65, 0, 5.4, 0.28, 22.6, stripeWhite, 3);
  for (const vz of [-14.0, 0, 14.0]) {
    gb.addCylY(xf, 0, 15.4, vz, 1.0, 0.9, 1.8, 8, ribCol, true, false, 4);
  }

  // Front & rear recessed dark bays + overhead lintels + partially open multi-leaf sliding doors
  for (const sgn of [-1, 1]) {
    const fz = sgn * 17.5;
    gb.addBoxXf(xf, 0, 5.0, fz, 20.8, 8.8, 1.2, bayDark, 3);
    gb.addBoxXf(xf, 0, 9.65, sgn * 18.2, 23.0, 1.1, 1.6, ribCol, 3);
    gb.addBoxXf(xf, -8.2, 5.0, sgn * 18.35, 5.2, 8.6, 0.5, doorCol, 3);
    gb.addBoxXf(xf, 8.2, 5.0, sgn * 18.35, 5.2, 8.6, 0.5, doorCol, 3);
    gb.addBoxXf(xf, -5.8, 5.0, sgn * 18.55, 1.2, 8.6, 0.35, ribCol, 3);
    gb.addBoxXf(xf, 5.8, 5.0, sgn * 18.55, 1.2, 8.6, 0.35, ribCol, 3);
  }
}

/** 1b) High-Detail Checkered Control Tower with cantilevered catwalk, glass cab & beacon */
export function addControlTower(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const white: RGB = [0.90, 0.89, 0.85];
  const red: RGB = [0.76, 0.19, 0.15];
  const glass: RGB = [0.14, 0.32, 0.48];
  const steel: RGB = [0.25, 0.29, 0.33];
  const conc: RGB = [0.60, 0.59, 0.56];
  const beacon: RGB = [0.96, 0.88, 0.48];

  // Concrete operations base + entrance awning + window bands
  gb.addBoxXf(xf, 0, 0.5, 0, 14.5, 1.6, 14.5, conc, 3);
  gb.addBoxXf(xf, 0, 5.0, 0, 12.2, 8.2, 12.2, white, 3);
  gb.addBoxXf(xf, 0, 3.6, 7.2, 5.4, 0.4, 2.4, steel, 3);
  gb.addBoxXf(xf, 0, 6.2, 6.18, 9.2, 1.4, 0.22, glass, 4);
  gb.addBoxXf(xf, 0, 6.2, -6.18, 9.2, 1.4, 0.22, glass, 4);
  gb.addBoxXf(xf, 6.18, 6.2, 0, 0.22, 1.4, 9.2, glass, 4);
  gb.addBoxXf(xf, -6.18, 6.2, 0, 0.22, 1.4, 9.2, glass, 4);

  // Red-white checkered shaft + corner steel ribs
  gb.addBoxXf(xf, 0, 11.8, 0, 8.6, 5.6, 8.6, red, 3);
  gb.addBoxXf(xf, 0, 16.8, 0, 8.2, 4.4, 8.2, white, 3);
  for (const sx of [-4.15, 4.15]) {
    for (const sz of [-4.15, 4.15]) {
      gb.addBoxXf(xf, sx, 14.0, sz, 0.65, 10.2, 0.65, steel, 3);
    }
  }

  // Cantilevered octagonal catwalk balcony + safety parapet
  gb.addCylY(xf, 0, 19.0, 0, 6.2, 6.8, 1.6, 8, white, true, true, 3);
  gb.addCylY(xf, 0, 20.6, 0, 6.8, 6.8, 1.15, 8, steel, false, false, 3);

  // Specular dark glass observation cab + corner mullions
  gb.addCylY(xf, 0, 20.7, 0, 4.9, 5.3, 4.2, 8, glass, true, false, 4);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    gb.addRodXf(xf, Math.cos(a) * 4.95, 20.6, Math.sin(a) * 4.95, Math.cos(a) * 5.35, 25.0, Math.sin(a) * 5.35, 0.22, 0.22, 4, steel, 3, false);
  }

  // Pyramidal red-white roof cap + rotating beacon + lattice mast & cross-dipole
  gb.addCylY(xf, 0, 24.9, 0, 6.2, 3.2, 1.4, 8, red, true, true, 3);
  gb.addCylY(xf, 0, 26.3, 0, 3.2, 1.0, 1.0, 8, white, true, false, 3);
  gb.addCylY(xf, 0, 27.3, 0, 0.85, 0.85, 1.3, 8, beacon, true, false, 4);
  gb.addRodXf(xf, 0, 28.4, 0, 0, 36.8, 0, 0.34, 0.14, 6, steel, 4, true);
  gb.addBoxXf(xf, 0, 33.4, 0, 5.4, 0.24, 0.24, white, 4);
  gb.addBoxXf(xf, 0, 33.4, 0, 0.24, 0.24, 4.2, white, 4);
}

/** 1d) Two-story WWII Naval Barracks / Operations HQ (gable-roofed) */
export function addBarracks(
  gb: GeomBuilder,
  ox: number,
  oy: number,
  oz: number,
  yaw: number,
  len = 34,
  wid = 11.5,
  scale = 1
): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  gb.addGableBuildingXf(
    xf,
    0, 0, 0,
    wid, 6.8, 3.2, len,
    [0.83, 0.80, 0.72], // cream stucco
    [0.36, 0.24, 0.20], // terracotta-slate roof
    [0.54, 0.52, 0.48], // concrete trim
    [0.14, 0.24, 0.34]  // dark window bands
  );
  gb.addCylY(xf, 0, 10.6, -len * 0.25, 0.65, 0.65, 1.2, 6, [0.30, 0.32, 0.34], true, false, 3);
  gb.addCylY(xf, 0, 10.6, len * 0.25, 0.65, 0.65, 1.2, 6, [0.30, 0.32, 0.34], true, false, 3);
}

/** 1e) Olive-drab Supply / Munitions Warehouse with loading dock */
export function addWarehouse(
  gb: GeomBuilder,
  ox: number,
  oy: number,
  oz: number,
  yaw: number,
  len = 28,
  wid = 14,
  scale = 1
): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  gb.addGableBuildingXf(
    xf,
    0, 0, 0,
    wid, 5.4, 2.8, len,
    [0.44, 0.46, 0.38], // olive-drab corrugated siding
    [0.29, 0.32, 0.30], // dark galvanized roof
    [0.56, 0.55, 0.50], // concrete base
    [0.11, 0.14, 0.16]  // clerestory strip
  );
  // Concrete loading bay apron & rolled doors
  gb.addBoxXf(xf, -wid * 0.5 - 1.3, 0.65, 0, 2.6, 1.4, len * 0.72, [0.58, 0.57, 0.53], 3);
  gb.addBoxXf(xf, -wid * 0.5 - 0.12, 2.6, -len * 0.22, 0.25, 3.2, 4.4, [0.22, 0.24, 0.22], 3);
  gb.addBoxXf(xf, -wid * 0.5 - 0.12, 2.6, len * 0.22, 0.25, 3.2, 4.4, [0.22, 0.24, 0.22], 3);
}

/** 1f) U-Shaped Sandbag/Earthwork Aircraft Dispersal Revetment + fuel drums/crates */
export function addFighterRevetment(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const berm: RGB = [0.56, 0.49, 0.36];
  const darkSand: RGB = [0.46, 0.40, 0.30];
  const drum: RGB = [0.28, 0.36, 0.24];
  const crate: RGB = [0.52, 0.43, 0.28];

  // Back wall (-Z) and side blast walls (-X / +X) leaving front (+Z) open for taxi
  gb.addBoxXf(xf, 0, 1.35, -7.8, 17.6, 2.7, 2.2, berm, 0);
  gb.addBoxXf(xf, -8.2, 1.25, -1.2, 2.2, 2.5, 13.6, darkSand, 0);
  gb.addBoxXf(xf, 8.2, 1.25, -1.2, 2.2, 2.5, 13.6, darkSand, 0);
  // Sandbag cap trims
  gb.addBoxXf(xf, 0, 2.8, -7.8, 16.8, 0.45, 1.5, [0.64, 0.58, 0.44], 3);
  // Fuel drums & ammo crate cluster tucked inside corner
  gb.addCylY(xf, 5.9, 0.0, -5.2, 0.55, 0.55, 1.45, 6, drum, true, false, 4);
  gb.addCylY(xf, 4.7, 0.0, -5.4, 0.55, 0.55, 1.45, 6, drum, true, false, 4);
  gb.addBoxXf(xf, -5.6, 0.65, -5.4, 1.8, 1.3, 1.4, crate, 3);
}

/** 1c) High-Detail Parked Navy Fighter: radial cowling, 3-blade prop, dihedral wings, roundels, taildragger gear */
export function addParkedFighter(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, -0.09, scale); // taildragger nose-up stance
  const navy: RGB = [0.16, 0.30, 0.48];
  const wing: RGB = [0.20, 0.36, 0.55];
  const star: RGB = [0.95, 0.96, 0.98];
  const glass: RGB = [0.38, 0.68, 0.88];
  const cowling: RGB = [0.18, 0.24, 0.32];
  const prop: RGB = [0.12, 0.13, 0.15];
  const yellow: RGB = [0.90, 0.76, 0.22];

  // Radial engine cowling + tapered fuselage (nose at -Z)
  gb.addRodXf(xf, 0, 1.95, -4.4, 0, 1.95, -2.5, 0.92, 0.98, 8, cowling, 4, true);
  gb.addBoxXf(xf, 0, 1.9, -0.4, 1.68, 1.65, 4.4, navy, 4);
  gb.addRodXf(xf, 0, 1.95, 1.6, 0, 1.88, 4.7, 0.82, 0.32, 6, navy, 4, true);

  // 3-blade propeller + spinner
  gb.addCylY(xf, 0, 1.95, -4.5, 0.25, 0.08, 0.3, 6, prop, true, false, 4);
  for (let b = 0; b < 3; b++) {
    const a = (b / 3) * Math.PI * 2 + 0.4;
    gb.addRodXf(xf, 0, 1.95, -4.52, Math.cos(a) * 1.55, 1.95 + Math.sin(a) * 1.55, -4.52, 0.11, 0.07, 4, prop, 4, true);
    gb.addRodXf(xf, Math.cos(a) * 1.32, 1.95 + Math.sin(a) * 1.32, -4.52, Math.cos(a) * 1.55, 1.95 + Math.sin(a) * 1.55, -4.52, 0.09, 0.08, 4, yellow, 4, false);
  }

  // Main wings with slight dihedral + US white star roundel plates
  gb.addOutQuad(xf(-0.7, 1.55, -1.7), xf(-5.9, 1.95, -1.3), xf(-5.9, 1.95, 0.55), xf(-0.7, 1.55, 0.95), 0, 0.8, -0.4, wing, 4);
  gb.addOutQuad(xf(-0.7, 1.4, -1.7), xf(-0.7, 1.4, 0.95), xf(-5.9, 1.8, 0.55), xf(-5.9, 1.8, -1.3), 0, 3.0, -0.4, [0.48, 0.56, 0.64], 4);
  gb.addOutQuad(xf(0.7, 1.55, -1.7), xf(0.7, 1.55, 0.95), xf(5.9, 1.95, 0.55), xf(5.9, 1.95, -1.3), 0, 0.8, -0.4, wing, 4);
  gb.addOutQuad(xf(0.7, 1.4, -1.7), xf(5.9, 1.8, -1.3), xf(5.9, 1.8, 0.55), xf(0.7, 1.4, 0.95), 0, 3.0, -0.4, [0.48, 0.56, 0.64], 4);
  gb.addBoxXf(xf, -3.7, 1.88, -0.45, 1.25, 0.14, 1.25, star, 4);
  gb.addBoxXf(xf, 3.7, 1.88, -0.45, 1.25, 0.14, 1.25, star, 4);

  // Tailplane & vertical fin
  gb.addBoxXf(xf, 0, 2.05, 4.15, 4.0, 0.22, 1.15, wing, 4);
  gb.addBoxXf(xf, 0, 2.95, 4.05, 0.26, 1.95, 1.25, navy, 4);

  // Bubble glass canopy + fuselage specular
  gb.addRodXf(xf, 0, 2.75, -0.8, 0, 2.65, 1.35, 0.52, 0.36, 6, glass, 4, true);

  // Main landing gear struts & rubber wheels
  for (const sx of [-1.65, 1.65]) {
    gb.addRodXf(xf, sx, 1.55, -1.25, sx, 0.15, -1.55, 0.12, 0.10, 4, prop, 4, false);
    gb.addRodXf(xf, sx - 0.16, 0.15, -1.55, sx + 0.16, 0.15, -1.55, 0.42, 0.42, 6, prop, 4, true);
  }
}

/** 2) Ring AA Battery Revetment (12-sided sandbag wall with rear entry gap + turntable) */
export function addAABatteryBase(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const conc: RGB = [0.64, 0.62, 0.56];
  const bag: RGB = [0.58, 0.52, 0.40];
  const pit: RGB = [0.34, 0.34, 0.32];
  const ammo: RGB = [0.42, 0.40, 0.26];

  gb.addCylY(xf, 0, -0.8, 0, 14.0, 13.0, 1.8, 12, conc, true, false, 3);
  const N = 12, rIn = 8.4, rOut = 11.8, hWall = 3.9;
  for (let i = 0; i < N; i++) {
    if (i === 6) continue; // rear crew entry gap
    const a0 = (i / N) * Math.PI * 2;
    const a1 = ((i + 1) / N) * Math.PI * 2;
    const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
    const col = i % 2 === 0 ? bag : conc;
    const midA = (a0 + a1) * 0.5;
    const innerRef = xf(Math.cos(midA) * rIn * 0.5, 2.2, Math.sin(midA) * rIn * 0.5);
    const outerRef = xf(Math.cos(midA) * rOut * 1.6, 2.2, Math.sin(midA) * rOut * 1.6);
    const topBelow = xf(Math.cos(midA) * (rIn + rOut) * 0.5, 1.0, Math.sin(midA) * (rIn + rOut) * 0.5);

    gb.addOutQuad(xf(c0 * rOut, 0.8, s0 * rOut), xf(c1 * rOut, 0.8, s1 * rOut), xf(c1 * rOut * 0.92, hWall, s1 * rOut * 0.92), xf(c0 * rOut * 0.92, hWall, s0 * rOut * 0.92), innerRef[0], innerRef[1], innerRef[2], col, 3);
    gb.addOutQuad(xf(c0 * rIn * 1.04, hWall, s0 * rIn * 1.04), xf(c1 * rIn * 1.04, hWall, s1 * rIn * 1.04), xf(c1 * rIn, 0.8, s1 * rIn), xf(c0 * rIn, 0.8, s0 * rIn), outerRef[0], outerRef[1], outerRef[2], pit, 3);
    gb.addOutQuad(xf(c0 * rOut * 0.92, hWall, s0 * rOut * 0.92), xf(c1 * rOut * 0.92, hWall, s1 * rOut * 0.92), xf(c1 * rIn * 1.04, hWall, s1 * rIn * 1.04), xf(c0 * rIn * 1.04, hWall, s0 * rIn * 1.04), topBelow[0], topBelow[1], topBelow[2], bag, 3);
  }
  gb.addCylY(xf, 0, 1.0, 0, 3.8, 3.2, 1.6, 12, pit, true, false, 4);
  // Stacked ammo lockers & ready-use shells
  gb.addBoxXf(xf, 5.4, 1.8, 0.6, 2.4, 1.6, 4.4, ammo, 3);
  gb.addBoxXf(xf, -5.4, 1.8, -0.6, 2.4, 1.6, 4.4, ammo, 3);
  gb.addBoxXf(xf, 5.0, 3.0, 0.6, 1.8, 1.0, 2.4, [0.50, 0.44, 0.30], 3);
}

/** 2b) Detailed Twin AA Gun Mount: faceted shield, elevated tapered barrels & director seats */
export function addAAGunHead(gb: GeomBuilder, ox = 0, oy = 0, oz = 0, yaw = 0, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const steel: RGB = [0.22, 0.25, 0.27];
  const shield: RGB = [0.35, 0.38, 0.34];
  const brass: RGB = [0.48, 0.42, 0.30];

  // Pedestal ring + faceted turret shield + director side seats
  gb.addCylY(xf, 0, -0.2, 0, 2.3, 1.9, 1.4, 8, steel, true, false, 4);
  gb.addBoxXf(xf, 0, 1.4, 0.2, 4.4, 2.1, 2.8, shield, 4);
  gb.addBoxXf(xf, 0, 2.6, -0.7, 3.8, 0.6, 1.6, shield, 4);
  gb.addBoxXf(xf, -2.55, 1.25, 0.4, 0.9, 0.9, 1.4, brass, 4);
  gb.addBoxXf(xf, 2.55, 1.25, 0.4, 0.9, 0.9, 1.4, brass, 4);

  // Twin elevated tapered barrels with flash cones
  for (const bx of [-0.95, 0.95]) {
    gb.addRodXf(xf, bx, 2.15, -0.6, bx, 5.4, -7.2, 0.34, 0.19, 6, steel, 4, true);
    gb.addRodXf(xf, bx, 5.25, -6.9, bx, 5.65, -7.7, 0.24, 0.34, 6, steel, 4, true);
  }
}

/** 3) Reinforced Concrete Pillbox Bunker with beveled visor, observation cupola & chicane entrance */
export function addBunker(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const conc: RGB = [0.62, 0.61, 0.57];
  const concDk: RGB = [0.50, 0.49, 0.45];
  const dark: RGB = [0.06, 0.06, 0.07];
  const moss: RGB = [0.24, 0.36, 0.19];
  const steel: RGB = [0.24, 0.27, 0.29];

  // Battered octagonal concrete main shell
  gb.addCylY(xf, 0, -1.5, 0, 14.0, 11.4, 5.0, 8, conc, false, false, 3);
  gb.addCylY(xf, 0, 3.5, 0, 11.8, 10.0, 2.6, 8, concDk, true, false, 3);
  // Front & flank embrasure slits + overhanging beveled blast visor
  gb.addBoxXf(xf, 0, 3.7, 10.7, 10.4, 1.25, 1.4, dark, 3);
  gb.addBoxXf(xf, 0, 4.7, 11.5, 12.2, 0.85, 2.8, conc, 3);
  gb.addBoxXf(xf, 9.6, 3.6, 3.2, 1.4, 1.0, 5.0, dark, 3);
  gb.addBoxXf(xf, -9.6, 3.6, 3.2, 1.4, 1.0, 5.0, dark, 3);
  // Wing blast walls + rear chicane entrance
  gb.addBoxXf(xf, -6.4, 1.6, 12.0, 2.2, 3.8, 4.2, concDk, 3);
  gb.addBoxXf(xf, 6.4, 1.6, 12.0, 2.2, 3.8, 4.2, concDk, 3);
  gb.addBoxXf(xf, 0, 2.0, -11.0, 3.6, 3.8, 1.6, dark, 3);
  gb.addBoxXf(xf, 0, 2.2, -13.6, 6.2, 4.2, 1.6, concDk, 3);
  // Rooftop armored cupola, periscope & turf camo
  gb.addBoxXf(xf, 0, 6.3, 0, 12.8, 1.1, 12.0, moss, 0);
  gb.addCylY(xf, 0, 6.7, 1.6, 3.1, 2.6, 2.2, 8, steel, true, false, 4);
  gb.addRodXf(xf, 0, 8.8, 1.6, 0, 10.4, 1.6, 0.25, 0.22, 6, steel, 4, true);
}

/** 4a) True X-Braced Steel Lattice Early-Warning Radar Tower Base */
export function addRadarTowerBase(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const conc: RGB = [0.58, 0.57, 0.54];
  const steel: RGB = [0.34, 0.38, 0.42];
  const shack: RGB = [0.74, 0.73, 0.67];
  const dark: RGB = [0.18, 0.21, 0.24];

  // Foundation slab, blast wall & generator shack w/ exhaust stack
  gb.addBoxXf(xf, 0, -1.2, 0, 19, 3.8, 19, conc, 3);
  gb.addBoxXf(xf, -5.0, 2.6, 4.6, 6.2, 3.8, 5.2, shack, 3);
  gb.addBoxXf(xf, -5.0, 4.65, 4.6, 6.8, 0.45, 5.8, steel, 3);
  gb.addCylY(xf, -7.2, 4.6, 3.2, 0.38, 0.32, 3.8, 6, dark, true, false, 4);

  const levels = [0.6, 7.0, 13.4, 19.6, 24.4];
  const halfAt = (i: number): number => mix(5.8, 2.75, i / (levels.length - 1));

  // 4 tapered corner legs
  const signs: readonly [number, number][] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const bH = halfAt(0), tH = halfAt(levels.length - 1);
  for (const [sx, sz] of signs) {
    gb.addRodXf(xf, sx * bH, levels[0], sz * bH, sx * tH, levels[levels.length - 1], sz * tH, 0.46, 0.32, 6, steel, 4, true);
  }

  // Horizontal girts & diagonal X-cross-braces on all 4 faces
  for (let i = 0; i < levels.length - 1; i++) {
    const y0 = levels[i], y1 = levels[i + 1];
    const h0 = halfAt(i), h1 = halfAt(i + 1);
    for (let f = 0; f < 4; f++) {
      const [ax, az] = signs[f];
      const [bx, bz] = signs[(f + 1) % 4];
      // Horizontal girt at top of bay
      gb.addRodXf(xf, ax * h1, y1, az * h1, bx * h1, y1, bz * h1, 0.24, 0.24, 4, steel, 4, false);
      // X-diagonals
      gb.addRodXf(xf, ax * h0, y0, az * h0, bx * h1, y1, bz * h1, 0.17, 0.17, 4, dark, 4, false);
      gb.addRodXf(xf, bx * h0, y0, bz * h0, ax * h1, y1, az * h1, 0.17, 0.17, 4, dark, 4, false);
    }
  }
  gb.addCylY(xf, 0, 23.8, 0, 4.3, 4.3, 2.2, 8, conc, true, true, 3);
}

/** 4b) Detailed Rotating SCR-270 Dipole Bedspring Array Dish */
export function buildRadarDishGeometry(scale = 1): THREE.BufferGeometry {
  const gb = new GeomBuilder(false);
  const xf = makeTransform(0, 0, 0, 0, 0, 0, scale);
  const steel: RGB = [0.80, 0.84, 0.88];
  const red: RGB = [0.82, 0.22, 0.16];
  const dark: RGB = [0.22, 0.26, 0.30];

  gb.addCylY(xf, 0, 0, 0, 1.5, 1.25, 4.6, 8, dark, true, false, 4);
  gb.addBoxXf(xf, 0, 4.9, -0.8, 12.6, 0.65, 0.85, dark, 4);
  // 7×4 curved parabolic truss grid
  for (let i = -3; i <= 3; i++) {
    const x = i * 2.2;
    const z = i * i * 0.28;
    gb.addBoxXf(xf, x, 5.2, z, 0.42, 7.8, 0.42, steel, 4);
    // Forward red-tipped dipole elements
    gb.addRodXf(xf, x, 5.2, z + 0.2, x, 5.2, z + 1.8, 0.14, 0.14, 4, red, 4, true);
  }
  for (let j = -1.5; j <= 1.5; j += 1) {
    const y = 5.2 + j * 2.1;
    gb.addBoxXf(xf, 0, y, 0.85, 14.2, 0.36, 0.36, Math.abs(j) < 0.6 ? red : steel, 4);
  }
  // Feed boom & emitter horn
  gb.addRodXf(xf, 0, 5.2, 0.4, 0, 5.2, 8.2, 0.32, 0.26, 6, dark, 4, true);
  gb.addBoxXf(xf, 0, 5.2, 8.2, 2.1, 1.4, 0.9, red, 4);
  return gb.toBufferGeometry();
}

/** 5a) White Cylindrical Oil Storage Tank: steel hoops, wraparound stair, conical roof & breather */
export function addOilTank(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const white: RGB = [0.94, 0.93, 0.90];
  const red: RGB = [0.78, 0.20, 0.16];
  const roof: RGB = [0.82, 0.84, 0.82];
  const dark: RGB = [0.24, 0.27, 0.30];

  // Concrete foundation pad
  gb.addCylY(xf, 0, -0.8, 0, 17.8, 17.3, 1.4, 14, [0.58, 0.56, 0.52], true, false, 3);
  // 16-seg shell with warning stripe & raised dark steel hoop bands
  gb.addCylY(xf, 0, 0.6, 0, 16.0, 16.0, 12.2, 16, white, false, false, 4);
  gb.addCylY(xf, 0, 12.8, 0, 16.08, 16.08, 2.2, 16, red, false, false, 4);
  gb.addCylY(xf, 0, 15.0, 0, 16.0, 16.0, 3.0, 16, white, false, false, 4);
  for (const hy of [4.8, 8.8, 17.65]) {
    gb.addCylY(xf, 0, hy, 0, 16.22, 16.22, 0.42, 16, dark, false, false, 4);
  }
  // Conical metallic roof + top safety curb + central breather turret + hatch
  gb.addCylY(xf, 0, 18.0, 0, 16.4, 0.6, 3.6, 16, roof, true, false, 4);
  gb.addCylY(xf, 0, 18.0, 0, 16.45, 16.45, 0.75, 16, dark, false, false, 4);
  gb.addCylY(xf, 0, 21.0, 0, 2.0, 1.8, 1.7, 6, dark, true, false, 4);
  gb.addBoxXf(xf, 8.5, 19.6, 0, 2.0, 0.7, 2.0, dark, 4);

  // Multi-flight exterior wraparound stairway
  const steps = 5;
  for (let i = 0; i < steps; i++) {
    const a0 = -0.35 + (i / steps) * 1.15;
    const a1 = -0.35 + ((i + 1) / steps) * 1.15;
    const y0 = 0.8 + (i / steps) * 17.2;
    const y1 = 0.8 + ((i + 1) / steps) * 17.2;
    gb.addRodXf(xf, Math.cos(a0) * 16.75, y0, Math.sin(a0) * 16.75, Math.cos(a1) * 16.75, y1, Math.sin(a1) * 16.75, 0.52, 0.52, 4, dark, 4, false);
  }
}

/** 5b) Rectangular Concrete Blast Containment Bund Wall around oil tanks */
export function addTankBundWall(
  gb: GeomBuilder,
  ox: number,
  oy: number,
  oz: number,
  yaw: number,
  halfW: number,
  halfL: number,
  h = 2.6
): void {
  const xf = makeTransform(ox, oy, oz, yaw);
  const conc: RGB = [0.56, 0.55, 0.51];
  const t = 1.6;
  gb.addBoxXf(xf, 0, h * 0.5 - 0.3, -halfL, halfW * 2 + t, h + 0.6, t, conc, 3);
  gb.addBoxXf(xf, 0, h * 0.5 - 0.3, halfL, halfW * 2 + t, h + 0.6, t, conc, 3);
  gb.addBoxXf(xf, -halfW, h * 0.5 - 0.3, 0, t, h + 0.6, halfL * 2 - t, conc, 3);
  gb.addBoxXf(xf, halfW, h * 0.5 - 0.3, 0, t, h + 0.6, halfL * 2 - t, conc, 3);
}

/** 5c) Elevated Silver Fuel Pipeline on Concrete Pipe-Supports */
export function addPipelineSegment(
  gb: GeomBuilder,
  x0: number,
  y0: number,
  z0: number,
  x1: number,
  y1: number,
  z1: number,
  radius = 0.72
): void {
  const xf = makeTransform(0, 0, 0, 0);
  const pipe: RGB = [0.76, 0.80, 0.84];
  const conc: RGB = [0.54, 0.53, 0.49];
  gb.addRodXf(xf, x0, y0, z0, x1, y1, z1, radius, radius, 6, pipe, 4, true);
  const len = Math.hypot(x1 - x0, z1 - z0);
  const nSup = Math.max(1, Math.floor(len / 32));
  for (let i = 1; i <= nSup; i++) {
    const t = i / (nSup + 1);
    const px = mix(x0, x1, t);
    const py = mix(y0, y1, t);
    const pz = mix(z0, z1, t);
    gb.addBoxXf(xf, px, py * 0.5 - 0.5, pz, 1.8, Math.max(1.2, py + 0.8), 1.8, conc, 3);
  }
}

// ==================== 2. Piers, Cranes & Naval Fleet ====================

/** Concrete/timber pier deck with raised curbs, vertical pilings into water & mooring bollards */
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
  const deck: RGB = [0.58, 0.56, 0.52];
  const curb: RGB = [0.46, 0.45, 0.41];
  const piling: RGB = [0.28, 0.24, 0.19];
  const bollard: RGB = [0.18, 0.20, 0.22];

  gb.addBoxXf(xf, 0, 2.2, 0, w, 1.4, l, deck, 3);
  gb.addBoxXf(xf, -w * 0.5 + 0.6, 3.15, 0, 1.2, 0.7, l, curb, 3);
  gb.addBoxXf(xf, w * 0.5 - 0.6, 3.15, 0, 1.2, 0.7, l, curb, 3);

  const nRows = Math.max(3, Math.floor(l / 22));
  for (let i = 0; i <= nRows; i++) {
    const z = mix(-l * 0.46, l * 0.46, i / nRows);
    gb.addCylY(xf, -w * 0.42, -3.5, z, 0.75, 0.75, 5.2, 5, piling, false, false, 3);
    gb.addCylY(xf, w * 0.42, -3.5, z, 0.75, 0.75, 5.2, 5, piling, false, false, 3);
    if (i % 2 === 0) {
      gb.addCylY(xf, -w * 0.44, 3.4, z, 0.55, 0.45, 1.1, 6, bollard, true, false, 4);
      gb.addCylY(xf, w * 0.44, 3.4, z, 0.55, 0.45, 1.1, 6, bollard, true, false, 4);
    }
  }
}

/** WWII Navy Yard Hammerhead / Portal Lattice Crane */
export function addDockCrane(gb: GeomBuilder, ox: number, oy: number, oz: number, yaw: number, scale = 1): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, scale);
  const steel: RGB = [0.34, 0.37, 0.40];
  const cab: RGB = [0.58, 0.54, 0.42];
  const dark: RGB = [0.18, 0.20, 0.22];

  // 4-leg portal base straddling pier deck
  const legs: readonly [number, number][] = [[-4.2, -4.2], [4.2, -4.2], [4.2, 4.2], [-4.2, 4.2]];
  for (const [lx, lz] of legs) {
    gb.addRodXf(xf, lx, 0, lz, lx * 0.48, 12.0, lz * 0.48, 0.55, 0.42, 4, steel, 4, true);
  }
  gb.addBoxXf(xf, 0, 12.0, 0, 6.4, 1.2, 6.4, dark, 4);
  // Revolving machinery house
  gb.addBoxXf(xf, 0, 15.0, -1.2, 5.2, 4.8, 7.6, cab, 3);
  gb.addBoxXf(xf, 0, 15.2, 2.8, 3.8, 3.6, 1.2, [0.18, 0.34, 0.48], 4);
  // Hammerhead horizontal jib, rear counterweight & A-frame tie-rods
  gb.addBoxXf(xf, 0, 19.6, 4.5, 2.6, 1.6, 30.0, steel, 4);
  gb.addBoxXf(xf, 0, 18.8, -9.8, 5.2, 3.0, 4.4, dark, 4);
  gb.addRodXf(xf, 0, 17.2, -2.5, 0, 26.8, -1.0, 0.42, 0.32, 4, steel, 4, true);
  gb.addRodXf(xf, 0, 26.6, -1.0, 0, 20.4, 17.5, 0.22, 0.22, 4, dark, 4, false);
  gb.addRodXf(xf, 0, 26.6, -1.0, 0, 20.4, -9.5, 0.22, 0.22, 4, dark, 4, false);
  // Hook trolley & hanging cable
  gb.addBoxXf(xf, 0, 18.3, 13.5, 2.2, 1.2, 2.4, dark, 4);
  gb.addRodXf(xf, 0, 17.8, 13.5, 0, 8.2, 13.5, 0.14, 0.14, 4, dark, 4, false);
  gb.addBoxXf(xf, 0, 7.8, 13.5, 1.1, 1.2, 1.1, dark, 4);
}

/** 6) Half-Sunk Tilted Rusted Shipwreck: jagged midships blast breach, canted triple turret, tripod mast */
export function addShipwreck(
  gb: GeomBuilder,
  ox: number,
  oy: number,
  oz: number,
  yaw: number,
  scale = 1,
  listRoll = 0.42
): void {
  const xf = makeTransform(ox, oy, oz, yaw, listRoll, 0.12, scale);
  const rust: RGB = [0.36, 0.21, 0.14];
  const redOx: RGB = [0.46, 0.16, 0.12];
  const charred: RGB = [0.15, 0.13, 0.12];
  const deck: RGB = [0.27, 0.23, 0.19];
  const mast: RGB = [0.42, 0.27, 0.18];

  // Bow half (-Z) lofted hull
  const bowHalf: HullStation[] = [
    [-48, 0.1, 1.0, -3.6, -0.4, 5.2],
    [-38, 3.8, 5.8, -3.8, -0.2, 4.9],
    [-24, 7.6, 8.6, -3.8, -0.1, 4.6],
    [-6, 8.4, 9.0, -3.8, -0.1, 4.4],
  ];
  gb.addLoftedHullXf(xf, bowHalf, rust, redOx, deck, 4);

  // Stern half (+Z) slightly twisted / flooded lower
  const sternHalf: HullStation[] = [
    [6, 8.2, 8.8, -4.4, -0.6, 3.6],
    [24, 7.4, 8.1, -4.4, -0.6, 3.6],
    [38, 4.6, 5.8, -4.2, -0.5, 3.8],
    [45, 2.2, 3.0, -3.8, -0.4, 3.8],
  ];
  gb.addLoftedHullXf(xf, sternHalf, rust, redOx, deck, 4);

  // Exposed jagged midships blast breach steel deck ribs
  for (let i = -2; i <= 2; i++) {
    const rz = i * 2.4;
    gb.addBoxXf(xf, (i % 2 === 0 ? -2.2 : 2.0), 1.6 + (i % 2) * 0.5, rz, 7.2, 0.7, 1.4, charred, 4);
  }
  gb.addBoxXf(xf, 0, -1.8, 0, 12.0, 2.4, 14.0, charred, 4);

  // Flooded canted triple main gun turret with 3 protruding barrels
  gb.addBoxXf(xf, 0, 6.2, -23, 6.8, 3.0, 7.6, rust, 4);
  for (const bx of [-1.6, 0, 1.6]) {
    gb.addRodXf(xf, bx, 6.6, -26.2, bx, 8.8, -36.5, 0.42, 0.28, 5, charred, 4, true);
  }

  // Crushed superstructure bridge, listing scorched funnel & collapsed tripod mast
  gb.addBoxXf(xf, 0, 8.4, 11, 10.6, 7.4, 12.5, rust, 4);
  gb.addBoxXf(xf, 0, 13.6, 12, 6.8, 3.4, 7.8, charred, 4);
  gb.addRodXf(xf, 0, 10.2, 19.5, 0, 21.5, 23.0, 2.5, 2.0, 8, charred, 4, true);

  // Tilted tripod mast & bent yardarms
  gb.addRodXf(xf, 0, 13.5, 11, 0, 32.0, 7.5, 0.75, 0.36, 6, mast, 4, true);
  gb.addRodXf(xf, -3.2, 11.8, 15.0, 0, 26.8, 9.0, 0.42, 0.28, 4, rust, 4, false);
  gb.addRodXf(xf, 3.2, 11.8, 15.0, 0, 26.8, 9.0, 0.42, 0.28, 4, rust, 4, false);
  gb.addRodXf(xf, -5.8, 25.0, 9.4, 5.4, 27.6, 8.8, 0.26, 0.22, 4, rust, 4, true);
}

/** High-Detail Moored USN Battleship (clipper bow, 4 triple turrets / 12 barrels, tripod masts, seaplane crane) */
export function addMooredBattleship(
  gb: GeomBuilder,
  ox: number,
  oy: number,
  oz: number,
  yaw: number,
  len = 114,
  beam = 17
): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, 1);
  const s = len / 114;
  const hb = beam * 0.5;
  const hull: RGB = [0.34, 0.39, 0.44];
  const boot: RGB = [0.48, 0.16, 0.14];
  const deck: RGB = [0.54, 0.46, 0.34]; // teak wood deck
  const superC: RGB = [0.44, 0.48, 0.51];
  const dark: RGB = [0.16, 0.19, 0.22];
  const gunCol: RGB = [0.22, 0.25, 0.28];

  const stations: HullStation[] = [
    [-57 * s, 0.15, 0.9, -1.6, 0.6, 6.2],
    [-46 * s, hb * 0.48, hb * 0.64, -1.8, 0.5, 5.8],
    [-28 * s, hb * 0.92, hb * 0.98, -1.8, 0.5, 5.4],
    [0, hb * 1.0, hb * 1.04, -1.8, 0.5, 5.2], // torpedo bulge midships
    [28 * s, hb * 0.90, hb * 0.96, -1.8, 0.5, 5.0],
    [47 * s, hb * 0.56, hb * 0.72, -1.8, 0.5, 4.9],
    [57 * s, hb * 0.24, hb * 0.38, -1.6, 0.5, 4.8],
  ];
  gb.addLoftedHullXf(xf, stations, hull, boot, deck, 4);

  // Forecastle breakwater & anchor chains
  gb.addBoxXf(xf, -hb * 0.35, 6.0, -39 * s, hb * 0.7, 0.9, 0.9, superC, 4);
  gb.addBoxXf(xf, hb * 0.35, 6.0, -39 * s, hb * 0.7, 0.9, 0.9, superC, 4);

  // 4 superfiring triple main gun turrets (12 elevated barrels!)
  const addTurret = (tz: number, ty: number, dirZ: number): void => {
    gb.addCylY(xf, 0, ty - 1.6, tz, hb * 0.44, hb * 0.44, 1.8, 8, superC, true, false, 4); // barbette
    gb.addBoxXf(xf, 0, ty + 1.0, tz, hb * 0.86, 2.3, 6.4 * s, superC, 4);
    for (const bx of [-1.45, 0, 1.45]) {
      gb.addRodXf(xf, bx, ty + 1.25, tz + dirZ * 2.8 * s, bx, ty + 2.55, tz + dirZ * 12.6 * s, 0.34, 0.22, 5, gunCol, 4, true);
    }
  };
  addTurret(-32 * s, 5.6, -1); // Turret 1
  addTurret(-20 * s, 7.6, -1); // Turret 2 (superfiring)
  addTurret(21 * s, 7.4, 1);   // Turret 3 (superfiring)
  addTurret(33 * s, 5.4, 1);   // Turret 4

  // Midships citadel deckhouse & 6 secondary 5-inch side mounts
  gb.addBoxXf(xf, 0, 6.8, 0, beam * 0.68, 3.2, 26 * s, superC, 4);
  for (const sx of [-1, 1]) {
    for (const sz of [-8 * s, 0, 8 * s]) {
      gb.addBoxXf(xf, sx * (hb * 0.72), 8.2, sz, 2.2, 1.8, 2.4, gunCol, 4);
      gb.addRodXf(xf, sx * (hb * 0.82), 8.4, sz, sx * (hb * 1.18), 9.2, sz, 0.20, 0.14, 4, gunCol, 4, true);
    }
  }

  // Tiered armored forward bridge, conning tower & dark bridge windows
  gb.addBoxXf(xf, 0, 10.6, -7 * s, beam * 0.56, 4.4, 11 * s, superC, 4);
  gb.addBoxXf(xf, 0, 13.8, -8 * s, beam * 0.44, 2.4, 7.5 * s, superC, 4);
  gb.addBoxXf(xf, 0, 14.2, -11.9 * s, beam * 0.40, 0.9, 0.4, dark, 4);

  // Iconic USN raked funnel with black soot cap
  gb.addRodXf(xf, 0, 8.2, 4.5 * s, 0, 19.2, 6.2 * s, 2.4, 2.0, 8, hull, 4, true);
  gb.addRodXf(xf, 0, 18.0, 6.0 * s, 0, 19.8, 6.3 * s, 2.1, 2.05, 8, dark, 4, true);

  // Fore & Aft USN Tripod Masts with spotting tops (crow's nests) & cross-yardarms
  const addTripod = (mz: number, baseH: number, topH: number, rY: number): void => {
    gb.addRodXf(xf, 0, baseH, mz, 0, topH, mz, 0.55, 0.30, 6, superC, 4, true);
    gb.addRodXf(xf, -2.6, baseH - 1.5, mz + 3.2 * s, 0, topH - 2.5, mz, 0.32, 0.22, 4, superC, 4, false);
    gb.addRodXf(xf, 2.6, baseH - 1.5, mz + 3.2 * s, 0, topH - 2.5, mz, 0.32, 0.22, 4, superC, 4, false);
    gb.addCylY(xf, 0, topH - 3.6, mz, 1.9, 2.1, 1.6, 8, dark, true, true, 4);
    gb.addRodXf(xf, -rY, topH - 1.5, mz, rY, topH - 1.5, mz, 0.18, 0.18, 4, superC, 4, true);
  };
  addTripod(-8 * s, 14.2, 26.8, 5.2);
  addTripod(12 * s, 8.2, 22.8, 4.4);

  // Aft seaplane catapult crane
  gb.addRodXf(xf, 0, 5.2, 48 * s, 0, 13.5, 43 * s, 0.36, 0.22, 4, dark, 4, true);
  gb.addBoxXf(xf, -3.5, 5.4, 49 * s, 1.2, 0.5, 6.2 * s, dark, 4);
}

/** Backwards-compatible alias */
export function addMooredShip(
  gb: GeomBuilder,
  ox: number,
  oy: number,
  oz: number,
  yaw: number,
  len = 114,
  beam = 17
): void {
  addMooredBattleship(gb, ox, oy, oz, yaw, len, beam);
}

/** High-Detail Moored USN Destroyer (sleek forecastle hull, 3 5-inch turrets, 2 funnels, torpedo tubes) */
export function addMooredDestroyer(
  gb: GeomBuilder,
  ox: number,
  oy: number,
  oz: number,
  yaw: number,
  len = 84,
  beam = 10
): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, 1);
  const s = len / 84;
  const hb = beam * 0.5;
  const hull: RGB = [0.38, 0.43, 0.48];
  const boot: RGB = [0.48, 0.16, 0.14];
  const deck: RGB = [0.30, 0.35, 0.39];
  const superC: RGB = [0.46, 0.50, 0.54];
  const dark: RGB = [0.16, 0.19, 0.22];

  const stations: HullStation[] = [
    [-42 * s, 0.12, 0.55, -1.4, 0.4, 5.6],
    [-31 * s, hb * 0.52, hb * 0.68, -1.5, 0.4, 5.0],
    [-16 * s, hb * 0.94, hb * 1.0, -1.5, 0.4, 4.4],
    [4 * s, hb * 0.98, hb * 1.0, -1.5, 0.4, 3.6],
    [28 * s, hb * 0.78, hb * 0.86, -1.5, 0.4, 3.5],
    [42 * s, hb * 0.36, hb * 0.48, -1.4, 0.4, 3.4],
  ];
  gb.addLoftedHullXf(xf, stations, hull, boot, deck, 4);

  // 3 5-inch single gun houses with elevated barrels
  const addGun = (gz: number, gy: number, dirZ: number): void => {
    gb.addBoxXf(xf, 0, gy + 0.9, gz, 2.8, 1.8, 3.4, superC, 4);
    gb.addRodXf(xf, 0, gy + 1.0, gz + dirZ * 1.4, 0, gy + 1.8, gz + dirZ * 6.8, 0.20, 0.14, 4, dark, 4, true);
  };
  addGun(-24 * s, 4.6, -1);
  addGun(-16 * s, 6.4, -1);
  addGun(24 * s, 3.5, 1);

  // Forward bridge, tripod mast & yardarm
  gb.addBoxXf(xf, 0, 6.8, -11 * s, beam * 0.62, 4.6, 8.2 * s, superC, 4);
  gb.addBoxXf(xf, 0, 8.8, -15.2 * s, beam * 0.54, 0.75, 0.35, dark, 4);
  gb.addRodXf(xf, 0, 9.0, -9 * s, 0, 19.5, -9 * s, 0.34, 0.18, 5, superC, 4, true);
  gb.addRodXf(xf, -3.6, 15.8, -9 * s, 3.6, 15.8, -9 * s, 0.14, 0.14, 4, superC, 4, true);

  // Twin raked funnels with soot caps + midships torpedo tube bank
  for (const fz of [-1 * s, 11 * s]) {
    gb.addRodXf(xf, 0, 3.6, fz, 0, 11.8, fz + 1.2 * s, 1.5, 1.25, 6, hull, 4, true);
    gb.addRodXf(xf, 0, 10.6, fz + 1.0 * s, 0, 12.2, fz + 1.3 * s, 1.32, 1.28, 6, dark, 4, true);
  }
  gb.addBoxXf(xf, 0, 4.4, 5 * s, 4.4, 1.4, 3.2, dark, 4);
}

/** High-Detail Moored Fleet Oiler / Tanker (catwalk, silver pipe-bridge, tank hatches, refueling derricks) */
export function addMooredOiler(
  gb: GeomBuilder,
  ox: number,
  oy: number,
  oz: number,
  yaw: number,
  len = 86,
  beam = 13
): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, 1);
  const s = len / 86;
  const hb = beam * 0.5;
  const hull: RGB = [0.28, 0.33, 0.38];
  const boot: RGB = [0.48, 0.16, 0.14];
  const deck: RGB = [0.36, 0.32, 0.28];
  const superC: RGB = [0.76, 0.77, 0.74];
  const pipeCol: RGB = [0.78, 0.82, 0.86];
  const dark: RGB = [0.16, 0.19, 0.22];

  const stations: HullStation[] = [
    [-43 * s, 0.2, 0.9, -1.6, 0.4, 5.2],
    [-33 * s, hb * 0.68, hb * 0.80, -1.6, 0.4, 4.6],
    [-16 * s, hb * 1.0, hb * 1.0, -1.6, 0.4, 3.8],
    [18 * s, hb * 1.0, hb * 1.0, -1.6, 0.4, 3.8],
    [34 * s, hb * 0.76, hb * 0.86, -1.6, 0.4, 4.4],
    [43 * s, hb * 0.38, hb * 0.52, -1.5, 0.4, 4.4],
  ];
  gb.addLoftedHullXf(xf, stations, hull, boot, deck, 4);

  // Forward bridge island & aft engine house + funnel
  gb.addBoxXf(xf, 0, 7.6, -16 * s, beam * 0.78, 7.6, 8.2 * s, superC, 3);
  gb.addBoxXf(xf, 0, 10.6, -20.2 * s, beam * 0.68, 1.0, 0.35, dark, 4);
  gb.addBoxXf(xf, 0, 6.8, 28 * s, beam * 0.74, 6.2, 13 * s, superC, 3);
  gb.addRodXf(xf, 0, 9.8, 30 * s, 0, 16.5, 31.2 * s, 1.9, 1.65, 6, [0.36, 0.39, 0.42], 4, true);
  gb.addRodXf(xf, 0, 15.6, 31.0 * s, 0, 16.9, 31.3 * s, 1.72, 1.68, 6, dark, 4, true);

  // Elevated longitudinal catwalk + silver cargo pipe-bridge + tank hatches
  gb.addBoxXf(xf, 0, 5.8, 6 * s, 2.2, 0.5, 38 * s, pipeCol, 4);
  gb.addRodXf(xf, -1.6, 4.5, -12 * s, -1.6, 4.5, 22 * s, 0.42, 0.42, 5, pipeCol, 4, false);
  gb.addRodXf(xf, 1.6, 4.5, -12 * s, 1.6, 4.5, 22 * s, 0.42, 0.42, 5, pipeCol, 4, false);
  for (const hz of [-4 * s, 6 * s, 16 * s]) {
    gb.addCylY(xf, -3.5, 3.8, hz, 1.1, 1.1, 0.85, 6, dark, true, false, 4);
    gb.addCylY(xf, 3.5, 3.8, hz, 1.1, 1.1, 0.85, 6, dark, true, false, 4);
  }
  // Twin refueling derrick booms
  gb.addRodXf(xf, -2.5, 3.8, 2 * s, -2.5, 13.8, 2 * s, 0.30, 0.22, 4, dark, 4, true);
  gb.addRodXf(xf, 2.5, 3.8, 2 * s, 2.5, 13.8, 2 * s, 0.30, 0.22, 4, dark, 4, true);
  gb.addRodXf(xf, -2.5, 12.6, 2 * s, -8.5, 8.2, -3 * s, 0.18, 0.14, 4, dark, 4, false);
  gb.addRodXf(xf, 2.5, 12.6, 2 * s, 8.5, 8.2, -3 * s, 0.18, 0.14, 4, dark, 4, false);
}

/** High-Detail Moored Liberty Cargo Freighter (4 cargo hatches, 2 kingpost masts, 4 derricks, midships bridge, aft AA tub) */
export function addMooredCargoShip(
  gb: GeomBuilder,
  ox: number,
  oy: number,
  oz: number,
  yaw: number,
  length = 92,
  beam = 13.5
): void {
  const xf = makeTransform(ox, oy, oz, yaw, 0, 0, 1);
  const s = length / 92;
  const hb = beam * 0.5;
  const hull: RGB = [0.34, 0.38, 0.40];
  const boot: RGB = [0.58, 0.17, 0.14];
  const deck: RGB = [0.27, 0.30, 0.32];
  const superW: RGB = [0.82, 0.84, 0.84];
  const superG: RGB = [0.46, 0.50, 0.54];
  const winDark: RGB = [0.10, 0.18, 0.26];
  const hatchCol: RGB = [0.45, 0.38, 0.25];
  const dark: RGB = [0.16, 0.19, 0.22];

  const stations: HullStation[] = [
    [-46 * s, 0.18, 0.85, -1.6, 0.4, 5.8],
    [-35 * s, hb * 0.64, hb * 0.78, -1.6, 0.4, 5.0],
    [-16 * s, hb * 0.98, hb * 1.0, -1.6, 0.4, 4.1],
    [16 * s, hb * 0.98, hb * 1.0, -1.6, 0.4, 4.1],
    [35 * s, hb * 0.74, hb * 0.85, -1.6, 0.4, 4.3],
    [46 * s, hb * 0.34, hb * 0.46, -1.5, 0.4, 4.5],
  ];
  gb.addLoftedHullXf(xf, stations, hull, boot, deck, 4);

  // Raised forecastle bulkhead & aft circular AA gun tub + light barrel
  gb.addBoxXf(xf, 0, 5.2, -37 * s, beam * 0.56, 1.4, 11 * s, hull, 4);
  gb.addCylY(xf, 0, 4.4, 39 * s, 3.1 * s, 3.1 * s, 1.3, 8, superG, true, false, 4);
  gb.addRodXf(xf, 0, 5.6, 39 * s, 0, 7.6, 43.8 * s, 0.20, 0.13, 4, dark, 4, true);

  // Midships 3-tier white/gray bridge superstructure + dark bridge windows + single raked funnel
  gb.addBoxXf(xf, 0, 6.2, -2 * s, beam * 0.84, 4.2, 16 * s, superW, 3);
  gb.addBoxXf(xf, 0, 9.6, -2.5 * s, beam * 0.72, 2.8, 10.5 * s, superG, 3);
  gb.addBoxXf(xf, 0, 12.1, -3.5 * s, beam * 0.62, 2.2, 6.8 * s, superW, 3);
  gb.addBoxXf(xf, 0, 12.4, -7.0 * s, beam * 0.54, 0.85, 0.35, winDark, 4);
  gb.addBoxXf(xf, 0, 12.4, -0.05 * s, beam * 0.50, 0.75, 0.30, winDark, 4);
  gb.addRodXf(xf, 0, 10.8, 3.5 * s, 0, 17.6, 4.8 * s, 1.75, 1.45, 6, superG, 4, true);
  gb.addRodXf(xf, 0, 16.5, 4.6 * s, 0, 18.0, 4.9 * s, 1.54, 1.50, 6, dark, 4, true);

  // 4 raised timber/canvas cargo hatch coamings (2 forward, 2 aft)
  for (const hz of [-28 * s, -16 * s, 14 * s, 26 * s]) {
    gb.addBoxXf(xf, 0, 4.75, hz, beam * 0.56, 1.3, 8.2 * s, hatchCol, 3);
  }

  // 2 kingpost cargo masts + 4 angled loading derrick booms rigged over the 4 holds
  for (const mz of [-22 * s, 20 * s]) {
    gb.addRodXf(xf, 0, 4.1, mz, 0, 18.8, mz, 0.42, 0.24, 5, superG, 4, true);
    gb.addRodXf(xf, -3.2, 13.8, mz, 3.2, 13.8, mz, 0.16, 0.16, 4, dark, 4, false);
    const dir = mz < 0 ? -1 : 1;
    gb.addRodXf(xf, -1.2, 5.2, mz, -2.6, 11.8, mz + dir * 7.8 * s, 0.18, 0.14, 4, dark, 4, false);
    gb.addRodXf(xf, 1.2, 5.2, mz, 2.6, 11.8, mz - dir * 7.8 * s, 0.18, 0.14, 4, dark, 4, false);
  }
}

/** Procedural 512×512 concrete/asphalt runway texture (slabs, piano keys, 04/22, skid marks, hold lines) */
export function createRunwayTexture(): THREE.CanvasTexture {
  const W = 512;
  const H = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#4a4f55';
  ctx.fillRect(0, 0, W, H);

  // Concrete slab grid joints & tonal weathering
  const slabH = 48;
  const slabW = 64;
  for (let y = 0; y < H; y += slabH) {
    for (let x = 0; x < W; x += slabW) {
      const shade = ((x * 13 + y * 7) % 11) / 11;
      ctx.fillStyle = `rgba(255,255,255,${(shade * 0.045).toFixed(3)})`;
      ctx.fillRect(x, y, slabW - 1, slabH - 1);
    }
    ctx.fillStyle = 'rgba(18,22,26,0.28)';
    ctx.fillRect(0, y, W, 2);
  }
  for (let x = 0; x < W; x += slabW) {
    ctx.fillStyle = 'rgba(18,22,26,0.20)';
    ctx.fillRect(x, 0, 1.5, H);
  }

  // Yellow shoulder hold-short markings & crisp white runway edge lines
  ctx.fillStyle = 'rgba(245, 200, 80, 0.55)';
  ctx.fillRect(18, 12, 6, H - 24);
  ctx.fillRect(W - 24, 12, 6, H - 24);
  ctx.fillStyle = '#eef2f6';
  ctx.fillRect(36, 12, 10, H - 24);
  ctx.fillRect(W - 46, 12, 10, H - 24);

  // Threshold piano keys
  for (let i = 0; i < 6; i++) {
    const px = 76 + i * 62;
    ctx.fillRect(px, 42, 36, 68);
    ctx.fillRect(px, H - 110, 36, 68);
  }

  // Weathered touchdown rubber skid marks
  const gradTop = ctx.createLinearGradient(0, 130, 0, 360);
  gradTop.addColorStop(0, 'rgba(15,16,18,0.42)');
  gradTop.addColorStop(1, 'rgba(15,16,18,0.0)');
  ctx.fillStyle = gradTop;
  ctx.fillRect(W * 0.5 - 78, 130, 56, 230);
  ctx.fillRect(W * 0.5 + 22, 130, 56, 230);

  const gradBot = ctx.createLinearGradient(0, H - 360, 0, H - 130);
  gradBot.addColorStop(0, 'rgba(15,16,18,0.0)');
  gradBot.addColorStop(1, 'rgba(15,16,18,0.42)');
  ctx.fillStyle = gradBot;
  ctx.fillRect(W * 0.5 - 78, H - 360, 56, 230);
  ctx.fillRect(W * 0.5 + 22, H - 360, 56, 230);

  // Dashed centerline
  ctx.fillStyle = '#f8fafc';
  for (let y = 210; y < H - 210; y += 74) {
    ctx.fillRect(W * 0.5 - 8, y, 16, 44);
  }

  // Crisp 04 / 22 threshold numerals
  ctx.font = 'bold 68px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#f8fafc';
  ctx.fillText('04', W * 0.5, 186);
  ctx.save();
  ctx.translate(W * 0.5, H - 160);
  ctx.rotate(Math.PI);
  ctx.fillText('22', 0, 24);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
