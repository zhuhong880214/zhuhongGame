import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import type { ShipKind } from './Ship';

type Vec3 = [number, number, number];
type RGB = [number, number, number];

const FLAT_UV: readonly [number, number] = [0.965, 0.5];
const TMP_COLOR = new THREE.Color();

function cross3(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function dot3(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

function norm3(v: Vec3): Vec3 {
  const l = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / l, v[1] / l, v[2] / l];
}

/**
 * Compact geometry builder converting sRGB palette colors to linear vertex attributes
 * with strict outward CCW winding verified against backface culling.
 */
class NavalGeomBuilder {
  readonly pos: number[] = [];
  readonly norm: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];

  get vertCount(): number {
    return this.pos.length / 3;
  }

  pushVert(
    x: number,
    y: number,
    z: number,
    nx: number,
    ny: number,
    nz: number,
    u: number,
    v: number,
    rgb: RGB
  ): number {
    this.pos.push(x, y, z);
    this.norm.push(nx, ny, nz);
    this.uv.push(u, v);
    TMP_COLOR.setRGB(rgb[0], rgb[1], rgb[2], THREE.SRGBColorSpace);
    this.col.push(TMP_COLOR.r, TMP_COLOR.g, TMP_COLOR.b);
    return this.pos.length / 3 - 1;
  }

  pushTri(a: number, b: number, c: number): void {
    this.idx.push(a, b, c);
  }

  ensureOutwardTri(a: number, b: number, c: number, cx: number, cy: number, cz: number): void {
    const ax = this.pos[a * 3], ay = this.pos[a * 3 + 1], az = this.pos[a * 3 + 2];
    const bx = this.pos[b * 3], by = this.pos[b * 3 + 1], bz = this.pos[b * 3 + 2];
    const dx = this.pos[c * 3], dy = this.pos[c * 3 + 1], dz = this.pos[c * 3 + 2];
    const n = cross3([bx - ax, by - ay, bz - az], [dx - ax, dy - ay, dz - az]);
    const mx = (ax + bx + dx) / 3 - cx;
    const my = (ay + by + dy) / 3 - cy;
    const mz = (az + bz + dz) / 3 - cz;
    if (dot3(n, [mx, my, mz]) < 0) this.idx.push(a, c, b);
    else this.idx.push(a, b, c);
  }

  addQuadFlat(
    p0: Vec3,
    p1: Vec3,
    p2: Vec3,
    p3: Vec3,
    rgb: RGB,
    u0: number = FLAT_UV[0],
    v0: number = FLAT_UV[1],
    u1: number = FLAT_UV[0],
    v1: number = FLAT_UV[1]
  ): void {
    const n = norm3(
      cross3(
        [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]],
        [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]]
      )
    );
    const a = this.pushVert(p0[0], p0[1], p0[2], n[0], n[1], n[2], u0, v0, rgb);
    const b = this.pushVert(p1[0], p1[1], p1[2], n[0], n[1], n[2], u1, v0, rgb);
    const c = this.pushVert(p2[0], p2[1], p2[2], n[0], n[1], n[2], u1, v1, rgb);
    const d = this.pushVert(p3[0], p3[1], p3[2], n[0], n[1], n[2], u0, v1, rgb);
    this.pushTri(a, b, c);
    this.pushTri(a, c, d);
  }

  addBox(
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    rgb: RGB,
    rotX = 0,
    rotY = 0,
    useHullUv = false
  ): void {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5;
    const crx = Math.cos(rotX), srx = Math.sin(rotX);
    const cry = Math.cos(rotY), sry = Math.sin(rotY);
    const xf = (x: number, y: number, z: number): Vec3 => {
      const y1 = y * crx - z * srx;
      const z1 = y * srx + z * crx;
      const x2 = x * cry + z1 * sry;
      const z2 = -x * sry + z1 * cry;
      return [cx + x2, cy + y1, cz + z2];
    };
    const corners: Vec3[] = [
      xf(-hx, -hy, -hz), xf(hx, -hy, -hz), xf(hx, hy, -hz), xf(-hx, hy, -hz),
      xf(-hx, -hy, hz), xf(hx, -hy, hz), xf(hx, hy, hz), xf(-hx, hy, hz),
    ];
    const faces: readonly [number, number, number, number][] = [
      [0, 3, 2, 1], // -Z
      [4, 5, 6, 7], // +Z
      [0, 4, 7, 3], // -X
      [1, 2, 6, 5], // +X
      [3, 7, 6, 2], // +Y
      [0, 1, 5, 4], // -Y
    ];
    for (let fi = 0; fi < faces.length; fi++) {
      const f = faces[fi];
      const p0 = corners[f[0]], p1 = corners[f[1]], p2 = corners[f[2]], p3 = corners[f[3]];
      const u1 = useHullUv && fi < 4 ? 0.88 : FLAT_UV[0];
      const u0 = useHullUv && fi < 4 ? 0.04 : FLAT_UV[0];
      const v1 = useHullUv && fi < 4 ? 0.82 : FLAT_UV[1];
      const v0 = useHullUv && fi < 4 ? 0.18 : FLAT_UV[1];
      const n = norm3(
        cross3(
          [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]],
          [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]]
        )
      );
      const mx = (p0[0] + p1[0] + p2[0] + p3[0]) / 4 - cx;
      const my = (p0[1] + p1[1] + p2[1] + p3[1]) / 4 - cy;
      const mz = (p0[2] + p1[2] + p2[2] + p3[2]) / 4 - cz;
      const flip = dot3(n, [mx, my, mz]) < 0;
      const nn: Vec3 = flip ? [-n[0], -n[1], -n[2]] : n;
      const a = this.pushVert(p0[0], p0[1], p0[2], nn[0], nn[1], nn[2], u0, v0, rgb);
      const b = this.pushVert(p1[0], p1[1], p1[2], nn[0], nn[1], nn[2], u1, v0, rgb);
      const c = this.pushVert(p2[0], p2[1], p2[2], nn[0], nn[1], nn[2], u1, v1, rgb);
      const d = this.pushVert(p3[0], p3[1], p3[2], nn[0], nn[1], nn[2], u0, v1, rgb);
      if (flip) {
        this.pushTri(a, c, b);
        this.pushTri(a, d, c);
      } else {
        this.pushTri(a, b, c);
        this.pushTri(a, c, d);
      }
    }
  }

  addCylinder(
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
    cap0 = true,
    cap1 = true,
    smooth = true
  ): void {
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0;
    const len = Math.hypot(dx, dy, dz) || 1;
    const axis: Vec3 = [dx / len, dy / len, dz / len];
    const ref: Vec3 = Math.abs(axis[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
    const u = norm3(cross3(axis, ref));
    const v = cross3(axis, u);
    const midX = (x0 + x1) * 0.5, midY = (y0 + y1) * 0.5, midZ = (z0 + z1) * 0.5;

    if (smooth) {
      const ring0: number[] = [];
      const ring1: number[] = [];
      for (let i = 0; i < segs; i++) {
        const ang = (i / segs) * Math.PI * 2;
        const ca = Math.cos(ang), sa = Math.sin(ang);
        const nx = u[0] * ca + v[0] * sa;
        const ny = u[1] * ca + v[1] * sa;
        const nz = u[2] * ca + v[2] * sa;
        ring0.push(this.pushVert(x0 + nx * r0, y0 + ny * r0, z0 + nz * r0, nx, ny, nz, FLAT_UV[0], FLAT_UV[1], rgb));
        ring1.push(this.pushVert(x1 + nx * r1, y1 + ny * r1, z1 + nz * r1, nx, ny, nz, FLAT_UV[0], FLAT_UV[1], rgb));
      }
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        this.ensureOutwardTri(ring0[i], ring0[j], ring1[j], midX, midY, midZ);
        this.ensureOutwardTri(ring0[i], ring1[j], ring1[i], midX, midY, midZ);
      }
    } else {
      for (let i = 0; i < segs; i++) {
        const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
        const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
        const p0: Vec3 = [x0 + (u[0] * c0 + v[0] * s0) * r0, y0 + (u[1] * c0 + v[1] * s0) * r0, z0 + (u[2] * c0 + v[2] * s0) * r0];
        const p1: Vec3 = [x0 + (u[0] * c1 + v[0] * s1) * r0, y0 + (u[1] * c1 + v[1] * s1) * r0, z0 + (u[2] * c1 + v[2] * s1) * r0];
        const p2: Vec3 = [x1 + (u[0] * c1 + v[0] * s1) * r1, y1 + (u[1] * c1 + v[1] * s1) * r1, z1 + (u[2] * c1 + v[2] * s1) * r1];
        const p3: Vec3 = [x1 + (u[0] * c0 + v[0] * s0) * r1, y1 + (u[1] * c0 + v[1] * s0) * r1, z1 + (u[2] * c0 + v[2] * s0) * r1];
        const n = norm3(
          cross3(
            [p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]],
            [p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]]
          )
        );
        const flip = dot3(n, [(p0[0] + p2[0]) / 2 - midX, (p0[1] + p2[1]) / 2 - midY, (p0[2] + p2[2]) / 2 - midZ]) < 0;
        const nn: Vec3 = flip ? [-n[0], -n[1], -n[2]] : n;
        const va = this.pushVert(p0[0], p0[1], p0[2], nn[0], nn[1], nn[2], FLAT_UV[0], FLAT_UV[1], rgb);
        const vb = this.pushVert(p1[0], p1[1], p1[2], nn[0], nn[1], nn[2], FLAT_UV[0], FLAT_UV[1], rgb);
        const vc = this.pushVert(p2[0], p2[1], p2[2], nn[0], nn[1], nn[2], FLAT_UV[0], FLAT_UV[1], rgb);
        const vd = this.pushVert(p3[0], p3[1], p3[2], nn[0], nn[1], nn[2], FLAT_UV[0], FLAT_UV[1], rgb);
        if (flip) {
          this.pushTri(va, vc, vb);
          this.pushTri(va, vd, vc);
        } else {
          this.pushTri(va, vb, vc);
          this.pushTri(va, vc, vd);
        }
      }
    }

    if (cap0 && r0 > 0.01) {
      const c = this.pushVert(x0, y0, z0, -axis[0], -axis[1], -axis[2], FLAT_UV[0], FLAT_UV[1], rgb);
      const cr: number[] = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        cr.push(
          this.pushVert(
            x0 + (u[0] * ca + v[0] * sa) * r0,
            y0 + (u[1] * ca + v[1] * sa) * r0,
            z0 + (u[2] * ca + v[2] * sa) * r0,
            -axis[0], -axis[1], -axis[2], FLAT_UV[0], FLAT_UV[1], rgb
          )
        );
      }
      for (let i = 0; i < segs; i++) this.ensureOutwardTri(c, cr[(i + 1) % segs], cr[i], midX, midY, midZ);
    }

    if (cap1 && r1 > 0.01) {
      const c = this.pushVert(x1, y1, z1, axis[0], axis[1], axis[2], FLAT_UV[0], FLAT_UV[1], rgb);
      const cr: number[] = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a), sa = Math.sin(a);
        cr.push(
          this.pushVert(
            x1 + (u[0] * ca + v[0] * sa) * r1,
            y1 + (u[1] * ca + v[1] * sa) * r1,
            z1 + (u[2] * ca + v[2] * sa) * r1,
            axis[0], axis[1], axis[2], FLAT_UV[0], FLAT_UV[1], rgb
          )
        );
      }
      for (let i = 0; i < segs; i++) this.ensureOutwardTri(c, cr[i], cr[(i + 1) % segs], midX, midY, midZ);
    }
  }

  addSymQuad(p0: Vec3, p1: Vec3, p2: Vec3, p3: Vec3, rgb: RGB, u0 = 0.04, v0 = 0.18, u1 = 0.88, v1 = 0.82): void {
    this.addQuadFlat(p0, p1, p2, p3, rgb, u0, v0, u1, v1);
    const mp = (p: Vec3): Vec3 => [-p[0], p[1], p[2]];
    this.addQuadFlat(mp(p0), mp(p3), mp(p2), mp(p1), rgb, u0, v0, u1, v1);
  }

  addAATub(cx: number, floorY: number, cz: number, r: number, rimH: number, wallRGB: RGB, deckRGB: RGB, pedRGB: RGB): void {
    const segs = 12;
    this.addCylinder(cx, floorY - 3.6, cz, cx, floorY, cz, r * 0.9, r * 0.98, segs, pedRGB, false, true, false);
    this.addCylinder(cx, floorY, cz, cx, floorY + 0.06, cz, r * 0.96, r * 0.96, segs, deckRGB, false, true, true);
    const rIn = r * 0.86;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2, a1 = ((i + 1) / segs) * Math.PI * 2;
      const c0 = Math.cos(a0), s0 = Math.sin(a0), c1 = Math.cos(a1), s1 = Math.sin(a1);
      const o0: Vec3 = [cx + c0 * r, floorY, cz + s0 * r];
      const o1: Vec3 = [cx + c1 * r, floorY, cz + s1 * r];
      const o2: Vec3 = [cx + c1 * r, floorY + rimH, cz + s1 * r];
      const o3: Vec3 = [cx + c0 * r, floorY + rimH, cz + s0 * r];
      const i0: Vec3 = [cx + c0 * rIn, floorY, cz + s0 * rIn];
      const i1: Vec3 = [cx + c1 * rIn, floorY, cz + s1 * rIn];
      const i2: Vec3 = [cx + c1 * rIn, floorY + rimH, cz + s1 * rIn];
      const i3: Vec3 = [cx + c0 * rIn, floorY + rimH, cz + s0 * rIn];
      this.addQuadFlat(o0, o3, o2, o1, wallRGB);
      this.addQuadFlat(i0, i1, i2, i3, wallRGB);
      this.addQuadFlat(o3, i3, i2, o2, wallRGB);
    }
  }

  toBufferGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.setIndex(new THREE.Uint16BufferAttribute(this.idx, 1));
    geo.computeBoundingSphere();
    return geo;
  }
}

// IJN Kure Naval Arsenal Palette
const C = {
  hullRed: [0.44, 0.13, 0.11] as RGB,
  hullAO: [0.1, 0.12, 0.15] as RGB,
  hullGrey: [0.33, 0.38, 0.44] as RGB,
  hullLight: [0.4, 0.45, 0.52] as RGB,
  hullDark: [0.21, 0.25, 0.3] as RGB,
  deckSteel: [0.24, 0.28, 0.33] as RGB,
  deckLino: [0.43, 0.27, 0.2] as RGB,
  funnelBlk: [0.11, 0.12, 0.14] as RGB,
  glassDark: [0.06, 0.13, 0.2] as RGB,
  gunMetal: [0.16, 0.19, 0.24] as RGB,
  white: [0.88, 0.9, 0.92] as RGB,
  red: [0.78, 0.15, 0.14] as RGB,
  brass: [0.72, 0.56, 0.26] as RGB,
  zeroGrey: [0.72, 0.75, 0.7] as RGB,
  zeroCowl: [0.12, 0.14, 0.17] as RGB,
  woodBoat: [0.52, 0.39, 0.27] as RGB,
};

interface HullStation {
  z: number;
  zBot: number;
  bKeel: number;
  bWL: number;
  bDeck: number;
  yKeel: number;
  yDeck: number;
}

function addNavalHull(
  gb: NavalGeomBuilder,
  stations: readonly HullStation[],
  deckColorFn: (s0: HullStation, s1: HullStation) => RGB
): void {
  const wlBandBot = 0.25;
  const wlBandTop = 1.15;
  const N = stations.length;

  const getRingPts = (s: HullStation, side: number): Vec3[] => {
    const x = (w: number): number => side * w;
    const zLow = s.zBot + (s.z - s.zBot) * 0.24;
    const zAO = s.zBot + (s.z - s.zBot) * 0.48;
    return [
      [x(s.bKeel), s.yKeel, s.zBot],
      [x(s.bWL * 0.9), wlBandBot, zLow],
      [x(s.bWL), wlBandTop, zAO],
      [x(s.bDeck), s.yDeck, s.z],
    ];
  };

  const bandColors: readonly RGB[] = [C.hullRed, C.hullAO, C.hullGrey];
  const uvV: readonly number[] = [0.08, 0.24, 0.42, 0.88];

  for (let i = 0; i < N - 1; i++) {
    const s0 = stations[i], s1 = stations[i + 1];
    const u0 = 0.04 + (i / (N - 1)) * 0.84;
    const u1 = 0.04 + ((i + 1) / (N - 1)) * 0.84;
    const r0R = getRingPts(s0, 1), r1R = getRingPts(s1, 1);
    const r0L = getRingPts(s0, -1), r1L = getRingPts(s1, -1);

    for (let b = 0; b < 3; b++) {
      const col = bandColors[b];
      // Starboard side (+X outward CCW)
      gb.addQuadFlat(r0R[b], r0R[b + 1], r1R[b + 1], r1R[b], col, u0, uvV[b], u1, uvV[b + 1]);
      // Port side (-X outward CCW)
      gb.addQuadFlat(r0L[b], r1L[b], r1L[b + 1], r0L[b + 1], col, u0, uvV[b], u1, uvV[b + 1]);
    }

    // Bottom keel closing strip (-Y outward CCW)
    gb.addQuadFlat(r0R[0], r1R[0], r1L[0], r0L[0], C.hullRed, u0, 0.05, u1, 0.05);

    // Flat weather deck cap (+Y outward CCW)
    const dc = deckColorFn(s0, s1);
    gb.addQuadFlat(r0R[3], r0L[3], r1L[3], r1R[3], Math.abs(s0.yDeck - s1.yDeck) < 0.05 ? dc : C.hullLight);
  }

  // Close transom stern face (+Z outward)
  const st = stations[N - 1];
  const srR = getRingPts(st, 1), srL = getRingPts(st, -1);
  for (let b = 0; b < 3; b++) {
    gb.addQuadFlat(srL[b], srR[b], srR[b + 1], srL[b + 1], bandColors[b], 0.04, uvV[b], 0.42, uvV[b + 1]);
  }

  // Close thin bow stem cap (-Z outward)
  const sb = stations[0];
  const sbR = getRingPts(sb, 1), sbL = getRingPts(sb, -1);
  if (sb.bDeck > 0.05) {
    for (let b = 0; b < 3; b++) {
      gb.addQuadFlat(sbR[b], sbL[b], sbL[b + 1], sbR[b + 1], bandColors[b]);
    }
  }
}

function addUnderwaterGear(gb: NavalGeomBuilder, sternZ: number, propSpread: number, keelY: number, propR: number): void {
  gb.addBox(0, keelY + 1.4, sternZ - 4.5, 0.48, 3.0, 3.8, C.hullRed);
  for (const side of [-1, 1]) {
    const px = side * propSpread;
    gb.addCylinder(px * 0.68, keelY + 1.2, sternZ - 14.5, px, keelY + 0.55, sternZ - 7.8, 0.3, 0.25, 6, C.hullAO, false, true);
    gb.addBox(px, keelY + 0.55, sternZ - 7.5, propR * 1.9, 0.36, 0.45, C.brass, 0.4, 0);
    gb.addBox(px, keelY + 0.55, sternZ - 7.5, 0.36, propR * 1.9, 0.45, C.brass, 0, 0.4);
  }
}

function addMainTurret(
  gb: NavalGeomBuilder,
  cx: number,
  baseY: number,
  cz: number,
  w: number,
  h: number,
  l: number,
  barrelLen: number,
  dir: number,
  whiteRoof = false
): void {
  gb.addCylinder(cx, baseY - 0.5, cz, cx, baseY + 0.45, cz, w * 0.45, w * 0.45, 8, C.hullDark, false, true);
  gb.addBox(cx, baseY + h * 0.52, cz, w, h, l, C.hullGrey);
  gb.addBox(cx, baseY + h * 0.96, cz + dir * l * 0.04, w * 0.88, h * 0.24, l * 0.84, whiteRoof ? C.white : C.hullLight);
  const bz = cz + dir * l * 0.48;
  for (const bx of [-w * 0.2, w * 0.2]) {
    gb.addBox(cx + bx, baseY + h * 0.56, bz, w * 0.22, h * 0.36, 0.9, C.white);
    gb.addCylinder(cx + bx, baseY + h * 0.56, bz + dir * 0.3, cx + bx, baseY + h * 0.62, bz + dir * barrelLen, w * 0.075, w * 0.048, 6, C.gunMetal);
  }
}

function addParkedZero(gb: NavalGeomBuilder, cx: number, deckY: number, cz: number, yaw: number): void {
  const cry = Math.cos(yaw), sry = Math.sin(yaw);
  const xf = (x: number, y: number, z: number): Vec3 => [cx + x * cry + z * sry, deckY + y, cz - x * sry + z * cry];
  const pTail = xf(0, 1.35, 4.4), pMid = xf(0, 1.25, -0.5), pNose = xf(0, 1.15, -3.5);
  gb.addCylinder(pTail[0], pTail[1], pTail[2], pMid[0], pMid[1], pMid[2], 0.28, 0.62, 6, C.zeroGrey);
  gb.addCylinder(pMid[0], pMid[1], pMid[2], pNose[0], pNose[1], pNose[2], 0.62, 0.54, 6, C.zeroCowl);
  const wPos = xf(0, 1.1, -0.2);
  gb.addBox(wPos[0], wPos[1], wPos[2], 11.4, 0.22, 1.95, C.zeroGrey, 0, yaw);
  const hL0 = xf(-3.7, 1.22, -0.2), hL1 = xf(-3.7, 1.28, -0.2);
  const hR0 = xf(3.7, 1.22, -0.2), hR1 = xf(3.7, 1.28, -0.2);
  gb.addCylinder(hL0[0], hL0[1], hL0[2], hL1[0], hL1[1], hL1[2], 0.72, 0.72, 8, C.red, false, true);
  gb.addCylinder(hR0[0], hR0[1], hR0[2], hR1[0], hR1[1], hR1[2], 0.72, 0.72, 8, C.red, false, true);
  const tp = xf(0, 1.48, 3.6), fin = xf(0, 2.05, 3.8), can = xf(0, 1.8, 0.6);
  gb.addBox(tp[0], tp[1], tp[2], 4.0, 0.16, 0.9, C.zeroGrey, 0, yaw);
  gb.addBox(fin[0], fin[1], fin[2], 0.16, 1.35, 1.1, C.zeroGrey, 0, yaw);
  gb.addBox(can[0], can[1], can[2], 0.62, 0.52, 1.7, C.glassDark, 0, yaw);
  const gl0 = xf(-1.4, 0.0, -0.5), gl1 = xf(-1.4, 1.05, -0.5);
  const gr0 = xf(1.4, 0.0, -0.5), gr1 = xf(1.4, 1.05, -0.5);
  gb.addCylinder(gl0[0], gl0[1], gl0[2], gl1[0], gl1[1], gl1[2], 0.12, 0.1, 4, C.gunMetal, false, false);
  gb.addCylinder(gr0[0], gr0[1], gr0[2], gr1[0], gr1[1], gr1[2], 0.12, 0.1, 4, C.gunMetal, false, false);
}

// ==================== Procedural 512x512 Naval Textures (flipY = false) ====================
function makeHullBumpTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 512;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, 512, 512);
  for (let y = 0; y < 512; y += 32) {
    const shade = 122 + ((y * 13) % 14);
    ctx.fillStyle = `rgb(${shade},${shade},${shade})`;
    ctx.fillRect(0, y, 464, 30);
    ctx.fillStyle = '#5a5a5a';
    ctx.fillRect(0, y + 30, 464, 2);
    const stagger = ((y / 32) % 2) * 36;
    for (let x = stagger; x < 464; x += 72) {
      ctx.fillStyle = '#606060';
      ctx.fillRect(x, y, 1.5, 32);
    }
  }
  ctx.fillStyle = '#383838';
  for (const py of [118, 178, 238, 298]) {
    for (let px = 22; px < 456; px += 26) {
      ctx.beginPath();
      ctx.arc(px, py, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Neutral flat swatch for crisp non-plated details (u >= 0.92)
  ctx.fillStyle = '#808080';
  ctx.fillRect(465, 0, 47, 512);

  const tex = new THREE.CanvasTexture(c);
  tex.flipY = false;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.needsUpdate = true;
  return tex;
}

function makeCarrierDeckTextures(): { albedo: THREE.CanvasTexture; bump: THREE.CanvasTexture } {
  const W = 512, H = 512;
  const c = document.createElement('canvas');
  c.width = W;
  c.height = H;
  const ctx = c.getContext('2d')!;

  const b = document.createElement('canvas');
  b.width = W;
  b.height = H;
  const bctx = b.getContext('2d')!;

  ctx.fillStyle = '#7c6246';
  ctx.fillRect(0, 0, W, H);
  bctx.fillStyle = '#808080';
  bctx.fillRect(0, 0, W, H);

  let seed = 1942;
  const rnd = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let x = 0; x < W; x += 6) {
    const dr = Math.round((rnd() - 0.5) * 20);
    ctx.fillStyle = `rgb(${124 + dr},${97 + Math.round(dr * 0.8)},${69 + Math.round(dr * 0.65)})`;
    ctx.fillRect(x, 0, 5, H);
    ctx.fillStyle = 'rgba(42,30,18,0.42)';
    ctx.fillRect(x + 5, 0, 1, H);
    const bs = 122 + Math.round((rnd() - 0.5) * 26);
    bctx.fillStyle = `rgb(${bs},${bs},${bs})`;
    bctx.fillRect(x, 0, 5, H);
    bctx.fillStyle = '#585858';
    bctx.fillRect(x + 5, 0, 1, H);
  }

  const skid = ctx.createRadialGradient(W * 0.5, H * 0.68, 12, W * 0.5, H * 0.68, 165);
  skid.addColorStop(0, 'rgba(38,30,22,0.28)');
  skid.addColorStop(1, 'rgba(38,30,22,0)');
  ctx.fillStyle = skid;
  ctx.fillRect(0, 0, W, H);

  ctx.fillStyle = '#48505a';
  ctx.fillRect(0, 0, W, 36);
  ctx.fillRect(0, H - 30, W, 30);

  ctx.fillStyle = '#3b4149';
  for (const sy of [36, 152, 268, 376, H - 30]) {
    ctx.fillRect(0, sy - 2, W, 4);
    bctx.fillStyle = '#444444';
    bctx.fillRect(0, sy - 2, W, 4);
  }

  ctx.fillStyle = 'rgba(242,244,240,0.88)';
  ctx.fillRect(26, 34, 10, H - 64);
  ctx.fillRect(W - 36, 34, 10, H - 64);

  for (let y = 52; y < H - 56; y += 30) {
    ctx.fillRect(W * 0.5 - 6, y, 12, 18);
  }

  const pxX = (m: number): number => m * (W / 22.0);
  const pxY = (m: number): number => m * (H / 172.0);

  const drawElevator = (cy: number, wMeters: number, lMeters: number): void => {
    const cx = W * 0.5, ew = pxX(wMeters), eh = pxY(lMeters);
    const cX = pxX(1.6), cY = pxY(1.6);
    const pts: readonly [number, number][] = [
      [cx - ew / 2 + cX, cy - eh / 2], [cx + ew / 2 - cX, cy - eh / 2],
      [cx + ew / 2, cy - eh / 2 + cY], [cx + ew / 2, cy + eh / 2 - cY],
      [cx + ew / 2 - cX, cy + eh / 2], [cx - ew / 2 + cX, cy + eh / 2],
      [cx - ew / 2, cy + eh / 2 - cY], [cx - ew / 2, cy - eh / 2 + cY],
    ];
    ctx.beginPath();
    for (let i = 0; i < pts.length; i++) {
      if (i === 0) ctx.moveTo(pts[i][0], pts[i][1]);
      else ctx.lineTo(pts[i][0], pts[i][1]);
    }
    ctx.closePath();
    ctx.fillStyle = 'rgba(92, 70, 48, 0.36)';
    ctx.fill();
    ctx.strokeStyle = '#302318';
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(235,232,222,0.55)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  };
  drawElevator(174, 10.6, 12.2);
  drawElevator(284, 10.2, 11.4);
  drawElevator(386, 10.0, 11.0);

  const sY = H - 72;
  for (let i = 0; i < 6; i++) {
    ctx.fillStyle = i % 2 === 0 ? '#c9382b' : '#f1efe8';
    ctx.fillRect(54 + i * 67.3, sY, 67.3, 34);
  }
  ctx.fillStyle = 'rgba(124,98,70,0.34)';
  ctx.fillRect(54, sY + 10, 404, 14);

  const hY = 88;
  ctx.fillStyle = '#f2f0e8';
  ctx.beginPath();
  ctx.ellipse(W * 0.5, hY, pxX(5.3), pxY(5.3), 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#cc2926';
  ctx.beginPath();
  ctx.ellipse(W * 0.5, hY, pxX(4.3), pxY(4.3), 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(32,36,40,0.85)';
  for (let y = 336; y <= 416; y += 14) {
    ctx.fillRect(42, y, W - 84, 1.5);
  }

  const albedo = new THREE.CanvasTexture(c);
  albedo.flipY = false;
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.ClampToEdgeWrapping;
  albedo.wrapT = THREE.ClampToEdgeWrapping;
  albedo.anisotropy = 4;
  albedo.needsUpdate = true;

  const bump = new THREE.CanvasTexture(b);
  bump.flipY = false;
  bump.wrapS = THREE.ClampToEdgeWrapping;
  bump.wrapT = THREE.ClampToEdgeWrapping;
  bump.needsUpdate = true;

  return { albedo, bump };
}

// ==================== Swell-Conforming V-Shaped Foam Wake Shader ====================
const WAKE_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  varying vec2 vWakeUv;
  varying float vDist;

  void main() {
    vWakeUv = uv;
    vec4 worldPos = modelMatrix * vec4(position, 1.0);
    float dist = length(cameraPosition.xz - worldPos.xz);
    float swellFade = 1.0 - smoothstep(1400.0, 2600.0, dist);
    // Exact macro swell formula from Ocean.ts so wakes hug wave crests with zero punch-through
    float w1 = sin(dot(worldPos.xz, vec2(0.011, 0.008)) + uTime * 0.85) * 0.58;
    float w2 = sin(dot(worldPos.xz, vec2(-0.014, 0.013)) + uTime * 1.1) * 0.42;
    worldPos.y = (w1 + w2) * swellFade + 0.20;
    vDist = length(cameraPosition - worldPos.xyz);
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const WAKE_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uFogColor;
  uniform float uFogNear;
  uniform float uFogFar;

  varying vec2 vWakeUv;
  varying float vDist;

  float hash21(vec2 p) {
    p = fract(p * vec2(127.1, 311.7));
    p += dot(p, p + 34.5);
    return fract(p.x * p.y);
  }

  float vnoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
      mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm3(vec2 p) {
    return vnoise(p) * 0.55 + vnoise(p * 2.15 + 3.1) * 0.30 + vnoise(p * 4.4 + 7.4) * 0.15;
  }

  void main() {
    // vWakeUv.x in [-1, 1] across width, vWakeUv.y in [0, 1] bow -> far astern
    float ax = abs(vWakeUv.x);
    float y = vWakeUv.y;
    float scroll = uTime * 0.45;
    float n = fbm3(vec2(vWakeUv.x * 5.2, y * 10.0 - scroll * 4.5));

    float armCenter = 0.06 + y * 0.80;
    float armWidth = 0.055 + y * 0.14;
    float arm = exp(-pow((ax - armCenter) / armWidth, 2.0));
    float wash = smoothstep(0.24, 0.38, y) * exp(-pow(ax / (0.14 + y * 0.16), 2.0));
    float bowFoam = exp(-pow((y - 0.08) / 0.075, 2.0)) * exp(-pow(ax / 0.16, 2.0));
    float lenFade = smoothstep(0.0, 0.03, y) * (1.0 - smoothstep(0.45, 1.0, y));

    float density = clamp((arm * 0.72 + wash * 0.65 + bowFoam * 0.95) * (0.45 + 0.85 * n) * lenFade, 0.0, 0.92);
    if (density < 0.02) discard;

    float fogFactor = smoothstep(uFogNear, uFogFar, vDist);
    vec3 col = mix(vec3(0.42, 0.72, 0.90), vec3(0.92, 0.98, 1.0), smoothstep(0.25, 0.75, density));
    col = mix(col, uFogColor, fogFactor);
    float alpha = density * 0.78 * (1.0 - fogFactor * 0.75);

    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function buildWakeGridGeometry(segX = 6, segZ = 14): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];
  for (let iz = 0; iz <= segZ; iz++) {
    const v = iz / segZ;
    const z = v - 0.5;
    for (let ix = 0; ix <= segX; ix++) {
      const f = ix / segX;
      const x = f - 0.5;
      pos.push(x, 0, z);
      uv.push(f * 2 - 1, v);
    }
  }
  const stride = segX + 1;
  for (let iz = 0; iz < segZ; iz++) {
    for (let ix = 0; ix < segX; ix++) {
      const a = iz * stride + ix;
      const b = a + 1;
      const c = a + stride;
      const d = c + 1;
      idx.push(a, c, d, a, d, b);
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(new THREE.Uint16BufferAttribute(idx, 1));
  geo.computeBoundingSphere();
  return geo;
}

// ==================== Warship Geometry Builders ====================
function buildDestroyerGeometry(): THREE.BufferGeometry {
  const gb = new NavalGeomBuilder();
  const stations: readonly HullStation[] = [
    { z: -42.0, zBot: -37.2, bKeel: 0.08, bWL: 0.22, bDeck: 0.18, yKeel: -2.0, yDeck: 8.8 },
    { z: -34.0, zBot: -31.8, bKeel: 0.45, bWL: 2.35, bDeck: 4.15, yKeel: -2.2, yDeck: 8.4 },
    { z: -24.0, zBot: -23.0, bKeel: 0.85, bWL: 4.95, bDeck: 6.4, yKeel: -2.2, yDeck: 8.2 },
    { z: -14.0, zBot: -14.0, bKeel: 1.05, bWL: 6.4, bDeck: 7.0, yKeel: -2.2, yDeck: 8.1 },
    { z: -13.6, zBot: -13.6, bKeel: 1.05, bWL: 6.45, bDeck: 7.0, yKeel: -2.2, yDeck: 6.2 },
    { z: 4.0, zBot: 4.0, bKeel: 1.1, bWL: 6.5, bDeck: 7.0, yKeel: -2.2, yDeck: 6.2 },
    { z: 22.0, zBot: 22.0, bKeel: 0.9, bWL: 5.85, bDeck: 6.4, yKeel: -2.2, yDeck: 6.1 },
    { z: 35.0, zBot: 34.2, bKeel: 0.45, bWL: 3.95, bDeck: 4.65, yKeel: -1.9, yDeck: 6.0 },
    { z: 42.0, zBot: 40.2, bKeel: 0.18, bWL: 2.35, bDeck: 3.05, yKeel: -1.5, yDeck: 5.9 },
  ];
  addNavalHull(gb, stations, () => C.deckSteel);
  addUnderwaterGear(gb, 40.0, 2.2, -2.0, 1.3);

  // Live AA Turret Tub matching CarrierBoss.ts offset [0, 10, -20]
  gb.addAATub(0, 10.0, -20.0, 2.3, 0.72, C.hullLight, C.deckSteel, C.hullGrey);

  addMainTurret(gb, 0, 8.35, -30.5, 4.4, 2.1, 4.8, 5.2, -1, true);
  addMainTurret(gb, 0, 8.15, 24.2, 4.2, 2.0, 4.6, 5.0, 1, false);
  addMainTurret(gb, 0, 6.05, 33.2, 4.2, 2.0, 4.6, 5.0, 1, false);
  gb.addBox(0, 7.1, 24.0, 5.6, 2.1, 7.2, C.hullGrey);

  gb.addBox(0, 9.6, -10.5, 7.8, 3.2, 8.2, C.hullGrey);
  gb.addBox(0, 12.1, -11.0, 6.2, 2.3, 6.6, C.hullLight);
  gb.addBox(0, 12.7, -14.2, 5.8, 0.9, 0.6, C.glassDark);
  gb.addSymQuad([3.1, 12.2, -14.2], [3.1, 13.1, -14.2], [3.1, 13.1, -10.8], [3.1, 12.2, -10.8], C.glassDark);
  gb.addBox(0, 14.3, -11.2, 4.6, 2.2, 4.8, C.hullLight);
  gb.addBox(0, 16.0, -11.4, 2.4, 1.3, 2.6, C.hullDark);
  gb.addBox(0, 16.2, -11.4, 4.8, 0.45, 0.45, C.hullGrey);

  gb.addCylinder(0, 14.8, -7.2, 0, 24.0, -5.0, 0.4, 0.16, 6, C.hullGrey);
  gb.addCylinder(-2.0, 10.6, -5.6, 0, 20.0, -5.9, 0.24, 0.12, 5, C.hullGrey);
  gb.addCylinder(2.0, 10.6, -5.6, 0, 20.0, -5.9, 0.24, 0.12, 5, C.hullGrey);
  gb.addBox(0, 21.8, -5.4, 6.8, 0.24, 0.24, C.hullGrey);
  gb.addBox(0, 18.8, -6.2, 3.0, 0.35, 1.8, C.hullDark);

  for (const [fz, fh] of [[1.8, 8.2], [13.8, 6.8]] as const) {
    gb.addBox(0, 6.9, fz, 5.2, 1.6, 6.8, C.hullDark);
    gb.addCylinder(0, 7.2, fz - 0.5, 0, 7.2 + fh, fz + 1.8, 2.05, 1.72, 10, C.hullGrey);
    gb.addCylinder(0, 7.2 + fh * 0.58, fz + 0.8, 0, 7.2 + fh * 0.72, fz + 1.2, 1.86, 1.82, 10, C.white, false, false);
    gb.addCylinder(0, 7.2 + fh * 0.82, fz + 1.35, 0, 7.2 + fh + 0.4, fz + 1.95, 1.78, 1.7, 10, C.funnelBlk);
  }

  for (const tz of [7.8, 18.2]) {
    gb.addBox(0, 7.5, tz, 4.6, 2.2, 3.6, C.hullLight);
    gb.addBox(0, 7.2, tz, 6.2, 1.0, 1.8, C.gunMetal);
  }
  gb.addCylinder(0, 6.2, 20.0, 0, 15.2, 21.0, 0.3, 0.14, 5, C.hullGrey);
  gb.addBox(0, 6.6, 38.6, 3.8, 1.0, 2.2, C.hullDark);
  gb.addCylinder(0, 5.9, 41.0, 0, 10.6, 42.2, 0.14, 0.08, 4, C.hullDark);
  gb.addBox(0, 9.6, 43.2, 0.14, 1.6, 2.5, C.white);
  gb.addBox(0, 9.6, 43.2, 0.18, 0.9, 0.9, C.red);

  for (const sx of [-5.8, 5.8]) gb.addBox(sx, 8.1, -2.5, 1.3, 0.9, 4.6, C.woodBoat);
  return gb.toBufferGeometry();
}

function buildCruiserGeometry(): THREE.BufferGeometry {
  const gb = new NavalGeomBuilder();
  const stations: readonly HullStation[] = [
    { z: -60.0, zBot: -53.8, bKeel: 0.1, bWL: 0.28, bDeck: 0.22, yKeel: -2.2, yDeck: 11.2 },
    { z: -48.0, zBot: -44.8, bKeel: 0.65, bWL: 3.85, bDeck: 6.2, yKeel: -2.4, yDeck: 10.6 },
    { z: -34.0, zBot: -32.8, bKeel: 1.25, bWL: 7.45, bDeck: 8.95, yKeel: -2.4, yDeck: 10.1 },
    { z: -18.0, zBot: -18.0, bKeel: 1.45, bWL: 8.95, bDeck: 9.5, yKeel: -2.4, yDeck: 9.6 },
    { z: -17.6, zBot: -17.6, bKeel: 1.45, bWL: 9.0, bDeck: 9.5, yKeel: -2.4, yDeck: 8.4 },
    { z: 10.0, zBot: 10.0, bKeel: 1.5, bWL: 9.1, bDeck: 9.5, yKeel: -2.4, yDeck: 8.3 },
    { z: 34.0, zBot: 34.0, bKeel: 1.2, bWL: 8.05, bDeck: 8.6, yKeel: -2.4, yDeck: 8.2 },
    { z: 50.0, zBot: 48.8, bKeel: 0.6, bWL: 5.55, bDeck: 6.35, yKeel: -2.0, yDeck: 8.0 },
    { z: 60.0, zBot: 57.5, bKeel: 0.25, bWL: 3.1, bDeck: 4.1, yKeel: -1.6, yDeck: 7.9 },
  ];
  addNavalHull(gb, stations, (s0) => (s0.z < -18 ? C.deckSteel : C.deckLino));
  addUnderwaterGear(gb, 57.5, 3.6, -2.2, 1.75);

  // Live AA Turret Tubs matching CarrierBoss.ts offsets [0, 13, -34] and [0, 13, 30]
  gb.addAATub(0, 13.0, -34.0, 2.5, 0.78, C.hullLight, C.deckSteel, C.hullGrey);
  gb.addAATub(0, 13.0, 30.0, 2.5, 0.78, C.hullLight, C.deckSteel, C.hullGrey);

  addMainTurret(gb, 0, 10.35, -49.0, 5.4, 2.5, 5.8, 7.6, -1, false);
  gb.addBox(0, 11.1, -41.5, 6.8, 2.0, 6.8, C.hullGrey);
  addMainTurret(gb, 0, 12.05, -41.5, 5.4, 2.5, 5.8, 7.6, -1, true);

  gb.addBox(0, 9.5, 39.2, 6.8, 2.6, 6.8, C.hullGrey);
  addMainTurret(gb, 0, 10.75, 39.2, 5.4, 2.5, 5.8, 7.6, 1, false);
  addMainTurret(gb, 0, 8.05, 47.6, 5.4, 2.5, 5.8, 7.6, 1, true);

  // Iconic 4-tier pagoda bridge superstructure
  gb.addBox(0, 11.9, -18.5, 11.6, 4.6, 15.0, C.hullGrey);
  gb.addBox(0, 15.8, -19.2, 9.8, 3.4, 11.6, C.hullLight);
  gb.addBox(0, 17.6, -21.0, 13.8, 1.4, 4.6, C.hullLight);
  gb.addBox(0, 18.8, -21.2, 9.2, 1.1, 4.8, C.glassDark);
  gb.addBox(0, 19.6, -19.8, 8.2, 2.8, 8.6, C.hullLight);
  gb.addBox(0, 22.4, -20.2, 6.0, 2.8, 6.2, C.hullGrey);
  gb.addBox(0, 24.8, -20.4, 3.6, 2.2, 3.8, C.hullLight);
  gb.addBox(0, 26.2, -20.5, 7.2, 0.6, 0.6, C.hullDark);
  gb.addCylinder(0, 25.0, -17.8, 0, 34.8, -16.0, 0.45, 0.16, 6, C.hullGrey);
  gb.addCylinder(-3.2, 17.5, -14.2, 0, 29.0, -16.6, 0.28, 0.14, 5, C.hullGrey);
  gb.addCylinder(3.2, 17.5, -14.2, 0, 29.0, -16.6, 0.28, 0.14, 5, C.hullGrey);
  gb.addBox(0, 31.4, -16.4, 9.6, 0.28, 0.28, C.hullGrey);
  gb.addBox(0, 33.4, -16.0, 2.8, 1.6, 0.32, C.hullDark);

  gb.addBox(0, 9.6, 2.5, 7.4, 2.8, 22.0, C.hullDark);
  gb.addCylinder(0, 10.6, -5.8, 0, 22.4, -1.5, 3.65, 2.95, 12, C.hullGrey);
  gb.addCylinder(0, 20.6, -2.1, 0, 23.0, -1.1, 3.1, 2.92, 12, C.funnelBlk);
  gb.addCylinder(0, 10.6, 8.8, 0, 20.6, 11.4, 2.35, 2.02, 10, C.hullGrey);
  gb.addCylinder(0, 18.8, 10.9, 0, 21.1, 11.7, 2.1, 2.0, 10, C.funnelBlk);
  gb.addCylinder(0, 17.0, -3.5, 0, 18.6, -2.9, 3.22, 3.14, 12, C.white, false, false);

  for (const sx of [-7.5, 7.5]) {
    for (const sz of [-6.0, 8.2]) {
      gb.addCylinder(sx, 8.4, sz, sx, 10.4, sz, 1.65, 1.5, 8, C.hullGrey, false, true);
      gb.addBox(sx, 11.1, sz, 2.4, 1.5, 2.8, C.hullLight);
      gb.addCylinder(sx - 0.35, 11.2, sz, sx - 0.35, 12.0, sz - 2.6, 0.14, 0.1, 5, C.gunMetal);
      gb.addCylinder(sx + 0.35, 11.2, sz, sx + 0.35, 12.0, sz - 2.6, 0.14, 0.1, 5, C.gunMetal);
    }
  }

  gb.addBox(0, 9.6, 20.0, 11.0, 2.2, 9.8, C.hullGrey);
  gb.addBox(0, 10.9, 19.6, 13.6, 0.36, 1.4, C.hullDark, 0, 0.42);
  gb.addCylinder(0, 10.6, 23.6, 0, 24.5, 24.6, 0.34, 0.15, 5, C.hullGrey);
  gb.addCylinder(0, 14.2, 23.8, -5.8, 19.8, 19.5, 0.24, 0.16, 4, C.hullDark);
  gb.addBox(0, 11.4, 19.6, 5.2, 0.22, 1.2, C.zeroGrey, 0, 0.42);
  gb.addBox(0, 11.5, 19.6, 0.7, 0.65, 3.6, C.zeroGrey, 0, 0.42);

  for (const sx of [-7.6, 7.6]) gb.addBox(sx, 11.6, 2.0, 1.5, 1.1, 6.2, C.woodBoat);
  gb.addBox(0, 11.4, 59.5, 0.18, 1.9, 3.0, C.white);
  gb.addBox(0, 11.4, 59.5, 0.22, 1.05, 1.05, C.red);
  return gb.toBufferGeometry();
}

function buildCarrierGeometries(): { hullGeo: THREE.BufferGeometry; deckGeo: THREE.BufferGeometry } {
  const gb = new NavalGeomBuilder();

  const stations: readonly HullStation[] = [
    { z: -88.0, zBot: -80.0, bKeel: 0.15, bWL: 0.4, bDeck: 1.8, yKeel: -2.4, yDeck: 12.2 },
    { z: -76.0, zBot: -71.5, bKeel: 1.1, bWL: 5.8, bDeck: 8.6, yKeel: -2.6, yDeck: 15.8 },
    { z: -58.0, zBot: -56.5, bKeel: 1.85, bWL: 9.8, bDeck: 10.6, yKeel: -2.6, yDeck: 17.4 },
    { z: -30.0, zBot: -30.0, bKeel: 2.0, bWL: 10.6, bDeck: 10.6, yKeel: -2.6, yDeck: 17.6 },
    { z: 28.0, zBot: 28.0, bKeel: 2.0, bWL: 10.6, bDeck: 10.6, yKeel: -2.6, yDeck: 17.6 },
    { z: 58.0, zBot: 57.0, bKeel: 1.7, bWL: 9.7, bDeck: 10.4, yKeel: -2.6, yDeck: 17.4 },
    { z: 76.0, zBot: 74.5, bKeel: 0.9, bWL: 7.4, bDeck: 8.8, yKeel: -2.2, yDeck: 15.6 },
    { z: 88.0, zBot: 83.5, bKeel: 0.35, bWL: 4.5, bDeck: 6.2, yKeel: -1.6, yDeck: 13.8 },
  ];
  addNavalHull(gb, stations, () => C.hullDark);
  addUnderwaterGear(gb, 83.0, 5.2, -2.5, 2.25);

  for (const side of [-1, 1]) {
    for (const rz of [-42, -20, 4, 28, 46]) {
      gb.addBox(side * 10.75, 13.2, rz, 0.55, 5.2, 8.8, C.hullDark);
    }
    gb.addBox(side * 10.9, 17.6, 0, 1.0, 0.9, 118, C.hullDark);
    for (const bz of [-34, 40]) {
      gb.addBox(side * 11.1, 10.8, bz, 1.5, 1.2, 7.2, C.woodBoat);
    }
  }

  for (const sx of [-5.8, -2.0, 2.0, 5.8]) {
    gb.addCylinder(sx, 11.8, -81.0, sx * 1.05, 18.2, -79.5, 0.42, 0.36, 5, C.hullDark, false, false);
    gb.addCylinder(sx, 13.6, 83.0, sx * 1.08, 18.2, 82.5, 0.42, 0.36, 5, C.hullDark, false, false);
  }

  // Live cantilevered AA gun sponsons matching CarrierBoss.ts offsets [-11, 17, -48], [11, 17, 16], [-11, 17, 52]
  const liveSponsons: readonly [number, number, number][] = [
    [-11.0, 17.0, -48.0],
    [11.0, 17.0, 16.0],
    [-11.0, 17.0, 52.0],
  ];
  for (const [sx, sy, sz] of liveSponsons) {
    const sign = sx > 0 ? 1 : -1;
    gb.addBox(sign * 10.6, sy - 1.5, sz, 6.2, 3.0, 6.8, C.hullGrey);
    gb.addBox(sign * 11.2, sy - 3.6, sz, 4.2, 1.8, 5.4, C.hullDark);
    gb.addAATub(sx, sy, sz, 2.65, 0.88, C.hullLight, C.deckSteel, C.hullGrey);
  }

  const staticSponsons: readonly [number, number, number][] = [
    [11.4, 16.4, -48.0],
    [-11.4, 16.4, 14.0],
    [11.4, 16.4, 52.0],
  ];
  for (const [sx, sy, sz] of staticSponsons) {
    const sign = sx > 0 ? 1 : -1;
    gb.addBox(sign * 10.8, sy - 1.5, sz, 5.8, 3.0, 6.2, C.hullGrey);
    gb.addAATub(sx, sy, sz, 2.35, 0.72, C.hullLight, C.deckSteel, C.hullGrey);
    gb.addBox(sx, sy + 1.0, sz, 2.2, 1.3, 2.6, C.hullLight);
    gb.addCylinder(sx - 0.35, sy + 1.1, sz, sx - 0.35, sy + 2.0, sz + sign * 2.5, 0.14, 0.1, 5, C.gunMetal);
    gb.addCylinder(sx + 0.35, sy + 1.1, sz, sx + 0.35, sy + 2.0, sz + sign * 2.5, 0.14, 0.1, 5, C.gunMetal);
  }

  // Starboard island superstructure
  const ix = 11.6;
  gb.addBox(ix, 20.6, -19.0, 4.6, 5.0, 24.5, C.hullGrey);
  gb.addBox(ix, 24.5, -21.2, 4.0, 3.6, 16.8, C.hullLight);
  gb.addBox(ix, 25.4, -29.0, 3.6, 1.1, 1.6, C.glassDark);
  gb.addBox(ix + 1.9, 25.4, -23.5, 0.4, 1.1, 9.5, C.glassDark);
  gb.addBox(ix - 1.9, 25.4, -23.5, 0.4, 1.1, 9.5, C.glassDark);
  gb.addBox(ix, 27.6, -22.8, 3.4, 2.8, 10.2, C.hullLight);
  gb.addBox(ix, 29.8, -23.2, 2.4, 1.9, 4.4, C.hullDark);
  gb.addCylinder(ix, 29.2, -16.8, ix, 39.2, -15.4, 0.42, 0.14, 6, C.hullGrey);
  gb.addCylinder(ix - 1.2, 25.2, -14.2, ix, 35.0, -15.9, 0.22, 0.12, 5, C.hullGrey);
  gb.addCylinder(ix + 1.2, 25.2, -14.2, ix, 35.0, -15.9, 0.22, 0.12, 5, C.hullGrey);
  gb.addBox(ix, 35.8, -15.8, 8.6, 0.24, 0.24, C.hullGrey);
  gb.addBox(ix, 38.0, -15.4, 3.4, 1.8, 0.32, C.hullDark);

  // Signature downward-curved IJN starboard funnels
  for (const fz of [-5.0, 2.6]) {
    gb.addCylinder(10.6, 16.4, fz, 13.8, 15.8, fz + 0.8, 2.35, 2.05, 9, C.hullGrey);
    gb.addCylinder(13.6, 15.8, fz + 0.8, 15.3, 12.2, fz + 1.4, 2.05, 1.85, 9, C.funnelBlk);
  }

  for (const side of [-1, 1]) {
    for (const mz of [24, 42, 62]) {
      gb.addCylinder(side * 10.6, 17.8, mz, side * 14.5, 18.4, mz, 0.16, 0.08, 4, C.hullDark, false, false);
    }
  }

  // Two parked A6M2 Zero silhouettes ready aft (merged static for 0 extra DC)
  addParkedZero(gb, -3.2, 19.22, 60.5, 0.08);
  addParkedZero(gb, 3.1, 19.22, 72.5, -0.06);

  // Flight deck steel underside + fascia rims go into hullGeo; teak top surface goes into deckGeo
  const deckProfile: readonly [number, number][] = [
    [-86.0, 6.2],
    [-76.0, 8.6],
    [-60.0, 9.6],
    [-52.0, 8.9],
    [-43.0, 8.9],
    [-34.0, 10.4],
    [6.0, 10.4],
    [11.5, 8.9],
    [21.0, 8.9],
    [28.0, 10.3],
    [45.0, 10.2],
    [48.0, 8.9],
    [56.5, 8.9],
    [64.0, 9.9],
    [80.0, 9.2],
    [86.0, 7.6],
  ];
  const yTop = 19.2, yBot = 18.2;
  const zMin = -86.0, zMax = 86.0;
  const deckGB = new NavalGeomBuilder();

  for (let i = 0; i < deckProfile.length - 1; i++) {
    const [z0, w0] = deckProfile[i];
    const [z1, w1] = deckProfile[i + 1];
    const v0 = (z0 - zMin) / (zMax - zMin);
    const v1 = (z1 - zMin) / (zMax - zMin);
    const uL0 = 0.5 - w0 / 22.0, uR0 = 0.5 + w0 / 22.0;
    const uL1 = 0.5 - w1 / 22.0, uR1 = 0.5 + w1 / 22.0;

    deckGB.addQuadFlat([w0, yTop, z0], [-w0, yTop, z0], [-w1, yTop, z1], [w1, yTop, z1], [1, 1, 1], uR0, v0, uL0, v0);
    const base = deckGB.vertCount - 4;
    deckGB.uv[base * 2 + 0] = uR0; deckGB.uv[base * 2 + 1] = v0;
    deckGB.uv[base * 2 + 2] = uL0; deckGB.uv[base * 2 + 3] = v0;
    deckGB.uv[base * 2 + 4] = uL1; deckGB.uv[base * 2 + 5] = v1;
    deckGB.uv[base * 2 + 6] = uR1; deckGB.uv[base * 2 + 7] = v1;

    gb.addQuadFlat([-w0, yBot, z0], [w0, yBot, z0], [w1, yBot, z1], [-w1, yBot, z1], C.hullDark);
    gb.addQuadFlat([w0, yBot, z0], [w1, yBot, z1], [w1, yTop, z1], [w0, yTop, z0], C.hullGrey);
    gb.addQuadFlat([-w0, yBot, z0], [-w0, yTop, z0], [-w1, yTop, z1], [-w1, yBot, z1], C.hullGrey);
  }
  const [bz, bw] = deckProfile[0], [sz, sw] = deckProfile[deckProfile.length - 1];
  gb.addQuadFlat([bw, yBot, bz], [bw, yTop, bz], [-bw, yTop, bz], [-bw, yBot, bz], C.hullDark);
  gb.addQuadFlat([-sw, yBot, sz], [-sw, yTop, sz], [sw, yTop, sz], [sw, yBot, sz], C.hullDark);

  return { hullGeo: gb.toBufferGeometry(), deckGeo: deckGB.toBufferGeometry() };
}

function buildAATurretGeometries(): { baseGeo: THREE.BufferGeometry; barrelGeo: THREE.BufferGeometry } {
  const baseGB = new NavalGeomBuilder();
  baseGB.addCylinder(0, 0.0, 0, 0, 0.72, 0, 1.32, 1.22, 10, C.hullGrey, true, true, false);
  baseGB.addBox(0, 1.25, -0.45, 2.05, 1.15, 1.15, C.hullLight);
  baseGB.addBox(0, 1.3, 0.35, 2.05, 0.85, 0.65, C.hullGrey);
  baseGB.addSymQuad([1.02, 0.72, 0.65], [1.02, 0.72, -1.0], [0.85, 1.92, -0.82], [0.85, 1.72, 0.55], C.hullGrey);
  baseGB.addBox(0, 2.0, -0.25, 0.58, 0.42, 0.7, C.hullDark);

  const barrelGB = new NavalGeomBuilder();
  barrelGB.addBox(0, 0.0, -0.15, 1.35, 0.48, 0.95, C.gunMetal);
  for (const bx of [-0.4, 0.4]) {
    barrelGB.addCylinder(bx, 0.08, -0.45, bx, 0.08, -4.15, 0.18, 0.1, 7, C.gunMetal);
    barrelGB.addCylinder(bx, 0.08, -3.85, bx, 0.08, -4.35, 0.15, 0.17, 6, C.hullAO);
    barrelGB.addCylinder(bx, -0.18, -0.45, bx, -0.18, -2.05, 0.12, 0.11, 5, C.hullLight);
  }

  return { baseGeo: baseGB.toBufferGeometry(), barrelGeo: barrelGB.toBufferGeometry() };
}

// ==================== Shared Naval Cache ====================
interface SharedNavalAssets {
  destroyerGeo: THREE.BufferGeometry;
  cruiserGeo: THREE.BufferGeometry;
  carrierHullGeo: THREE.BufferGeometry;
  carrierDeckGeo: THREE.BufferGeometry;
  aaBaseGeo: THREE.BufferGeometry;
  aaBarrelGeo: THREE.BufferGeometry;
  wakeGeo: THREE.BufferGeometry;
  hullMat: THREE.MeshStandardMaterial;
  carrierDeckMat: THREE.MeshStandardMaterial;
  aaTurretMat: THREE.MeshStandardMaterial;
  wakeMat: THREE.ShaderMaterial;
  hullBumpTex: THREE.CanvasTexture;
  deckAlbedoTex: THREE.CanvasTexture;
  deckBumpTex: THREE.CanvasTexture;
}

let cachedNavalAssets: SharedNavalAssets | null = null;

function getSharedNavalAssets(): SharedNavalAssets {
  if (cachedNavalAssets) return cachedNavalAssets;

  const hullBumpTex = makeHullBumpTexture();
  const deckTex = makeCarrierDeckTextures();
  const carrier = buildCarrierGeometries();
  const aa = buildAATurretGeometries();

  cachedNavalAssets = {
    destroyerGeo: buildDestroyerGeometry(),
    cruiserGeo: buildCruiserGeometry(),
    carrierHullGeo: carrier.hullGeo,
    carrierDeckGeo: carrier.deckGeo,
    aaBaseGeo: aa.baseGeo,
    aaBarrelGeo: aa.barrelGeo,
    wakeGeo: buildWakeGridGeometry(6, 14),
    hullMat: new THREE.MeshStandardMaterial({
      vertexColors: true,
      bumpMap: hullBumpTex,
      bumpScale: 1.1,
      roughness: 0.62,
      metalness: 0.26,
      envMapIntensity: 0.9,
    }),
    carrierDeckMat: new THREE.MeshStandardMaterial({
      map: deckTex.albedo,
      bumpMap: deckTex.bump,
      bumpScale: 0.95,
      vertexColors: true,
      roughness: 0.86,
      metalness: 0.04,
      envMapIntensity: 0.7,
    }),
    aaTurretMat: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.48,
      metalness: 0.42,
      envMapIntensity: 0.95,
    }),
    wakeMat: new THREE.ShaderMaterial({
      vertexShader: WAKE_VERTEX_SHADER,
      fragmentShader: WAKE_FRAGMENT_SHADER,
      uniforms: {
        uTime: { value: 0 },
        uFogColor: { value: new THREE.Color(BALANCE.WORLD.fogColor) },
        uFogNear: { value: 1450.0 },
        uFogFar: { value: 4150.0 },
      },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: true,
      fog: false,
      lights: false,
    }),
    hullBumpTex,
    deckAlbedoTex: deckTex.albedo,
    deckBumpTex: deckTex.bump,
  };
  return cachedNavalAssets;
}

const SHIP_FUNNEL_TIPS: Record<ShipKind, readonly THREE.Vector3[]> = {
  destroyer: [new THREE.Vector3(0, 15.8, 3.8), new THREE.Vector3(0, 14.4, 15.8)],
  cruiser: [new THREE.Vector3(0, 23.2, -1.1), new THREE.Vector3(0, 21.3, 11.7)],
  carrier: [new THREE.Vector3(15.4, 12.2, -3.6), new THREE.Vector3(15.4, 12.2, 4.0)],
};

const SHIP_WAKE_SIZE: Record<ShipKind, { width: number; length: number; centerZ: number }> = {
  destroyer: { width: 44, length: 162, centerZ: 34 },
  cruiser: { width: 58, length: 224, centerZ: 46 },
  carrier: { width: 86, length: 328, centerZ: 68 },
};

export interface ShipVisualRig {
  rootMeshes: THREE.Mesh[];
  wakeMesh: THREE.Mesh;
  funnelTips: readonly THREE.Vector3[];
}

/**
 * Creates a cached remodeled warship visual rig (Destroyer / Cruiser / Carrier Boss)
 * plus a swell-conforming Kelvin V-shaped foam wake (Visual Batch B2).
 */
export function createShipVisualRig(kind: ShipKind): ShipVisualRig {
  const shared = getSharedNavalAssets();
  const rootMeshes: THREE.Mesh[] = [];

  if (kind === 'carrier') {
    rootMeshes.push(new THREE.Mesh(shared.carrierHullGeo, shared.hullMat));
    rootMeshes.push(new THREE.Mesh(shared.carrierDeckGeo, shared.carrierDeckMat));
  } else if (kind === 'cruiser') {
    rootMeshes.push(new THREE.Mesh(shared.cruiserGeo, shared.hullMat));
  } else {
    rootMeshes.push(new THREE.Mesh(shared.destroyerGeo, shared.hullMat));
  }

  const ws = SHIP_WAKE_SIZE[kind];
  const wakeMesh = new THREE.Mesh(shared.wakeGeo, shared.wakeMat);
  wakeMesh.scale.set(ws.width, 1, ws.length);
  wakeMesh.position.set(0, 0, ws.centerZ);
  wakeMesh.renderOrder = 1;

  return {
    rootMeshes,
    wakeMesh,
    funnelTips: SHIP_FUNNEL_TIPS[kind],
  };
}

/**
 * Creates shared twin dual-purpose AA turret meshes (reused across all 7 fleet turrets).
 */
export function createAATurretVisualRig(): { baseMesh: THREE.Mesh; barrelMesh: THREE.Mesh } {
  const shared = getSharedNavalAssets();
  return {
    baseMesh: new THREE.Mesh(shared.aaBaseGeo, shared.aaTurretMat),
    barrelMesh: new THREE.Mesh(shared.aaBarrelGeo, shared.aaTurretMat),
  };
}

/**
 * Keeps all ship foam wakes vertically locked to Ocean.ts macro swell waves.
 */
export function updateNavalWakeTime(oceanTime: number, fogColor?: THREE.Color): void {
  if (!cachedNavalAssets) return;
  cachedNavalAssets.wakeMat.uniforms.uTime.value = oceanTime;
  if (fogColor) {
    (cachedNavalAssets.wakeMat.uniforms.uFogColor.value as THREE.Color).copy(fogColor);
  }
}

/**
 * Returns true if the given GPU resource belongs to the shared naval cache
 * and must not be released when disposing an individual ship instance.
 */
export function isSharedNavalResource(
  res: THREE.BufferGeometry | THREE.Material | THREE.Texture
): boolean {
  const c = cachedNavalAssets;
  if (!c) return false;
  return (
    res === c.destroyerGeo ||
    res === c.cruiserGeo ||
    res === c.carrierHullGeo ||
    res === c.carrierDeckGeo ||
    res === c.aaBaseGeo ||
    res === c.aaBarrelGeo ||
    res === c.wakeGeo ||
    res === c.hullMat ||
    res === c.carrierDeckMat ||
    res === c.aaTurretMat ||
    res === c.wakeMat ||
    res === c.hullBumpTex ||
    res === c.deckAlbedoTex ||
    res === c.deckBumpTex
  );
}

/**
 * Dispose all cached naval warship/turret geometries, materials, and textures.
 * Call only during global scene/app teardown when no Ship instances remain live.
 */
export function disposeSharedNavalAssets(): void {
  const c = cachedNavalAssets;
  if (!c) return;
  c.destroyerGeo.dispose();
  c.cruiserGeo.dispose();
  c.carrierHullGeo.dispose();
  c.carrierDeckGeo.dispose();
  c.aaBaseGeo.dispose();
  c.aaBarrelGeo.dispose();
  c.wakeGeo.dispose();
  c.hullMat.dispose();
  c.carrierDeckMat.dispose();
  c.aaTurretMat.dispose();
  c.wakeMat.dispose();
  c.hullBumpTex.dispose();
  c.deckAlbedoTex.dispose();
  c.deckBumpTex.dispose();
  cachedNavalAssets = null;
}
