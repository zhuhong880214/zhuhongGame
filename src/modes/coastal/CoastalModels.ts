import * as THREE from 'three';

/**
 * Procedural WWII Pacific coastal-defense geometry builders.
 *
 * Every builder returns a single non-indexed BufferGeometry with vertex colors,
 * so each emplacement part is 1 draw call and the instanced LCVP / infantry are
 * strictly 1 draw call each. All temporary sub-geometries are disposed immediately
 * after their attributes are copied into the merged output.
 *
 * Local convention (identical to the legacy CoastalEntities rigs):
 *   -Z = forward (firing / landing direction), +Y = up, +X = right.
 */

type RGB = readonly [number, number, number];
type V3 = readonly [number, number, number];

interface Chunk {
  pos: Float32Array;
  norm: Float32Array;
  col: Float32Array;
}

const v3 = (x: number, y: number, z: number): V3 => [x, y, z];

// Linear-space vertex colors calibrated for sun 2.1 + hemi 0.58 + ACES 1.05.
const PALETTE = {
  concreteLight: [0.40, 0.40, 0.36] as RGB,
  concreteMid: [0.28, 0.29, 0.26] as RGB,
  concreteDark: [0.18, 0.19, 0.17] as RGB,
  concreteJoint: [0.10, 0.11, 0.10] as RGB,
  sandbagA: [0.42, 0.31, 0.16] as RGB,
  sandbagB: [0.33, 0.24, 0.12] as RGB,
  sandbagC: [0.48, 0.36, 0.19] as RGB,
  steelDark: [0.07, 0.09, 0.10] as RGB,
  steelMid: [0.13, 0.16, 0.18] as RGB,
  steelLight: [0.24, 0.27, 0.28] as RGB,
  olive: [0.11, 0.15, 0.08] as RGB,
  oliveLight: [0.17, 0.22, 0.12] as RGB,
  brass: [0.45, 0.29, 0.08] as RGB,
  wood: [0.22, 0.13, 0.06] as RGB,
  woodDark: [0.13, 0.08, 0.04] as RGB,
  crimson: [0.52, 0.07, 0.04] as RGB,
  canvas: [0.32, 0.27, 0.16] as RGB,
  skin: [0.35, 0.21, 0.13] as RGB,
  glass: [0.04, 0.08, 0.10] as RGB,
};

class GeoBuilder {
  private readonly chunks: Chunk[] = [];

  /** Copies a primitive's transformed attributes and disposes the primitive. */
  private addPrimitive(prim: THREE.BufferGeometry, rgb: RGB, matrix?: THREE.Matrix4): void {
    const geo = prim.index ? prim.toNonIndexed() : prim;
    if (geo !== prim) prim.dispose();
    if (matrix) geo.applyMatrix4(matrix);
    if (!geo.attributes.normal) geo.computeVertexNormals();
    const posAttr = geo.attributes.position;
    const normAttr = geo.attributes.normal;
    const n = posAttr.count;
    const pos = new Float32Array(n * 3);
    const norm = new Float32Array(n * 3);
    const col = new Float32Array(n * 3);
    pos.set(posAttr.array as Float32Array);
    norm.set(normAttr.array as Float32Array);
    for (let i = 0; i < n; i++) {
      col[i * 3] = rgb[0];
      col[i * 3 + 1] = rgb[1];
      col[i * 3 + 2] = rgb[2];
    }
    this.chunks.push({ pos, norm, col });
    geo.dispose();
  }

  private matrix(x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.Matrix4 {
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'));
    return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, new THREE.Vector3(1, 1, 1));
  }

  box(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rgb: RGB,
    rx = 0,
    ry = 0,
    rz = 0
  ): void {
    this.addPrimitive(new THREE.BoxGeometry(w, h, d), rgb, this.matrix(x, y, z, rx, ry, rz));
  }

  cyl(
    rTop: number,
    rBottom: number,
    h: number,
    segs: number,
    x: number,
    y: number,
    z: number,
    rgb: RGB,
    rx = 0,
    ry = 0,
    rz = 0,
    openEnded = false
  ): void {
    this.addPrimitive(
      new THREE.CylinderGeometry(rTop, rBottom, h, segs, 1, openEnded),
      rgb,
      this.matrix(x, y, z, rx, ry, rz)
    );
  }

  boxM(w: number, h: number, d: number, rgb: RGB, matrix: THREE.Matrix4): void {
    this.addPrimitive(new THREE.BoxGeometry(w, h, d), rgb, matrix);
  }

  sack(
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    rgb: RGB,
    ry = 0
  ): void {
    const prim = new THREE.SphereGeometry(0.5, 6, 4);
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, ry, 0, 'XYZ'));
    const m = new THREE.Matrix4().compose(
      new THREE.Vector3(x, y, z),
      q,
      new THREE.Vector3(w, h, d)
    );
    this.addPrimitive(prim, rgb, m);
  }

  private pushTriangle(a: V3, b: V3, c: V3, rgb: RGB): void {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    nx /= len;
    ny /= len;
    nz /= len;
    const pos = new Float32Array([
      a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2],
    ]);
    const norm = new Float32Array([nx, ny, nz, nx, ny, nz, nx, ny, nz]);
    const col = new Float32Array(9);
    for (let i = 0; i < 3; i++) {
      col[i * 3] = rgb[0];
      col[i * 3 + 1] = rgb[1];
      col[i * 3 + 2] = rgb[2];
    }
    this.chunks.push({ pos, norm, col });
  }

  /** Emits a quad with its normal verified against an explicit outward direction. */
  quad(a: V3, b: V3, c: V3, d: V3, rgb: RGB, outward: V3): void {
    const ux = b[0] - a[0];
    const uy = b[1] - a[1];
    const uz = b[2] - a[2];
    const vx = c[0] - a[0];
    const vy = c[1] - a[1];
    const vz = c[2] - a[2];
    const dot =
      (uy * vz - uz * vy) * outward[0] +
      (uz * vx - ux * vz) * outward[1] +
      (ux * vy - uy * vx) * outward[2];
    if (dot >= 0) {
      this.pushTriangle(a, b, c, rgb);
      this.pushTriangle(a, c, d, rgb);
    } else {
      this.pushTriangle(a, d, c, rgb);
      this.pushTriangle(a, c, b, rgb);
    }
  }

  /** Emits a convex polygon's faces with outward-oriented normals (no black backfaces). */
  convex(verts: V3[], faces: number[][], rgb: RGB): void {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const p of verts) {
      cx += p[0];
      cy += p[1];
      cz += p[2];
    }
    cx /= verts.length;
    cy /= verts.length;
    cz /= verts.length;
    for (const f of faces) {
      let fx = 0;
      let fy = 0;
      let fz = 0;
      for (const idx of f) {
        fx += verts[idx][0];
        fy += verts[idx][1];
        fz += verts[idx][2];
      }
      const ox = fx / f.length - cx;
      const oy = fy / f.length - cy;
      const oz = fz / f.length - cz;
      // Fan around the first vertex; flip winding if the face normal points inward.
      for (let i = 1; i < f.length - 1; i++) {
        const a = verts[f[0]];
        const b = verts[f[i]];
        const c = verts[f[i + 1]];
        const ux = b[0] - a[0];
        const uy = b[1] - a[1];
        const uz = b[2] - a[2];
        const vx = c[0] - a[0];
        const vy = c[1] - a[1];
        const vz = c[2] - a[2];
        const dot =
          (uy * vz - uz * vy) * ox +
          (uz * vx - ux * vz) * oy +
          (ux * vy - uy * vx) * oz;
        if (dot >= 0) this.pushTriangle(a, b, c, rgb);
        else this.pushTriangle(a, c, b, rgb);
      }
    }
  }

  /**
   * 8-corner convex hexahedron:
   * 0=front-left-bottom, 1=front-right-bottom, 2=front-left-top, 3=front-right-top,
   * 4=rear-left-bottom, 5=rear-right-bottom, 6=rear-left-top, 7=rear-right-top.
   */
  hexa(v: V3[], rgb: RGB): void {
    this.convex(v, [
      [0, 1, 3, 2], // front
      [5, 4, 6, 7], // rear
      [4, 0, 2, 6], // left
      [1, 5, 7, 3], // right
      [2, 3, 7, 6], // top
      [4, 5, 1, 0], // bottom
    ], rgb);
  }

  taperedHull(
    frontBotZ: number,
    frontTopZ: number,
    rearBotZ: number,
    rearTopZ: number,
    y0: number,
    y1: number,
    halfWFrontBot: number,
    halfWFrontTop: number,
    halfWRearBot: number,
    halfWRearTop: number,
    rgb: RGB,
    offsetX = 0
  ): void {
    this.hexa([
      v3(offsetX - halfWFrontBot, y0, frontBotZ),
      v3(offsetX + halfWFrontBot, y0, frontBotZ),
      v3(offsetX - halfWFrontTop, y1, frontTopZ),
      v3(offsetX + halfWFrontTop, y1, frontTopZ),
      v3(offsetX - halfWRearBot, y0, rearBotZ),
      v3(offsetX + halfWRearBot, y0, rearBotZ),
      v3(offsetX - halfWRearTop, y1, rearTopZ),
      v3(offsetX + halfWRearTop, y1, rearTopZ),
    ], rgb);
  }

  /** Straight-walled polygonal sector, used for octagonal/decagonal pit walls. */
  wallSector(
    rIn: number,
    rOut: number,
    y0: number,
    y1: number,
    a0: number,
    a1: number,
    rgb: RGB
  ): void {
    const p = (r: number, a: number, y: number): V3 => v3(r * Math.sin(a), y, r * Math.cos(a));
    this.convex([
      p(rIn, a0, y0), p(rIn, a1, y0), p(rIn, a0, y1), p(rIn, a1, y1),
      p(rOut, a0, y0), p(rOut, a1, y0), p(rOut, a0, y1), p(rOut, a1, y1),
    ], [
      [4, 5, 7, 6], // outer
      [1, 0, 2, 3], // inner
      [2, 3, 7, 6], // top
      [0, 1, 5, 4], // bottom
      [0, 4, 6, 2], // a0 cap
      [5, 1, 3, 7], // a1 cap
    ], rgb);
  }

  /** Flat polygonal disc (top + bottom) with outward normals. */
  polygonDisc(sides: number, r: number, y0: number, y1: number, phase: number, rgb: RGB): void {
    const ring: V3[] = [];
    for (let k = 0; k < sides; k++) {
      const a = phase + (k * Math.PI * 2) / sides;
      ring.push(v3(r * Math.sin(a), y0, r * Math.cos(a)));
    }
    const centerBot = v3(0, y0, 0);
    const centerTop = v3(0, y1, 0);
    for (let k = 0; k < sides; k++) {
      const next = (k + 1) % sides;
      const a = phase + (k * Math.PI * 2) / sides;
      const b = phase + (next * Math.PI * 2) / sides;
      const tA = v3(r * Math.sin(a), y1, r * Math.cos(a));
      const tB = v3(r * Math.sin(b), y1, r * Math.cos(b));
      this.pushTriangle(centerTop, tA, tB, rgb);
      this.pushTriangle(centerBot, ring[next], ring[k], rgb);
      const mid = (a + b) * 0.5;
      this.quad(tA, tB, ring[next], ring[k], rgb, [Math.sin(mid), 0, Math.cos(mid)]);
    }
  }

  build(): THREE.BufferGeometry {
    let total = 0;
    for (const c of this.chunks) total += c.pos.length / 3;
    const pos = new Float32Array(total * 3);
    const norm = new Float32Array(total * 3);
    const col = new Float32Array(total * 3);
    let off = 0;
    for (const c of this.chunks) {
      pos.set(c.pos, off);
      norm.set(c.norm, off);
      col.set(c.col, off);
      off += c.pos.length;
    }
    this.chunks.length = 0;
    const merged = new THREE.BufferGeometry();
    merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    merged.setAttribute('normal', new THREE.BufferAttribute(norm, 3));
    merged.setAttribute('color', new THREE.BufferAttribute(col, 3));
    merged.computeBoundingSphere();
    return merged;
  }
}

/** Adds a ring of staggered sandbags along an arc (angle 0 = +Z rear, PI = -Z front). */
function addSandbagArc(
  b: GeoBuilder,
  radius: number,
  a0: number,
  a1: number,
  courses: number,
  bagW: number,
  bagH: number,
  bagD: number,
  yStart: number,
  seed: number
): void {
  const span = a1 - a0;
  const perCourse = Math.max(2, Math.round((radius * Math.abs(span)) / (bagW * 0.92)));
  for (let c = 0; c < courses; c++) {
    const offset = c % 2 === 0 ? 0 : 0.5;
    const y = yStart + (c + 0.5) * bagH * 0.86;
    const r = radius - c * 0.12;
    for (let i = 0; i < perCourse; i++) {
      const t = (i + offset) / perCourse;
      if (t > 1) continue;
      const a = a0 + t * span;
      const rgb = (i + c + seed) % 3 === 0 ? PALETTE.sandbagA : (i + c + seed) % 3 === 1 ? PALETTE.sandbagB : PALETTE.sandbagC;
      b.sack(bagW, bagH, bagD, r * Math.sin(a), y, r * Math.cos(a), rgb, a);
    }
  }
}

function addAmmoCrate(b: GeoBuilder, x: number, y: number, z: number, ry = 0): void {
  b.box(1.5, 0.9, 0.9, x, y + 0.45, z, PALETTE.wood, 0, ry, 0);
  b.box(1.56, 0.14, 0.96, x, y + 0.88, z, PALETTE.woodDark, 0, ry, 0);
  b.box(0.12, 0.95, 0.96, x - 0.55, y + 0.45, z, PALETTE.steelDark, 0, ry, 0);
  b.box(0.12, 0.95, 0.96, x + 0.55, y + 0.45, z, PALETTE.steelDark, 0, ry, 0);
}

// ---------------------------------------------------------------------------
// 1. AA emplacement: octagonal concrete pit + twin 40mm-style flak mount
// ---------------------------------------------------------------------------

export function buildAABaseGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const sides = 8;
  const step = (Math.PI * 2) / sides;
  const phase = step * 0.5; // face centered at angle 0 (+Z rear entrance)

  // Recessed gun-pit slab and central mount plinth.
  b.polygonDisc(sides, 8.1, 0.0, 0.42, phase, PALETTE.concreteMid);
  b.polygonDisc(sides, 7.55, 0.42, 0.52, phase, PALETTE.concreteDark);
  b.cyl(3.2, 3.6, 1.0, 8, 0, 1.0, 0, PALETTE.concreteLight, 0, phase, 0);

  // Octagonal concrete ring wall (7 full faces + split rear entrance with lintel).
  for (let k = 0; k < sides; k++) {
    const a0 = phase + (k - 0.5) * step;
    const a1 = phase + (k + 0.5) * step;
    const rgb = k % 2 === 0 ? PALETTE.concreteLight : PALETTE.concreteMid;
    // k=4 is angle PI (landward rear, opposite the firing direction +Z).
    if (k === 4) {
      const gap = step * 0.24;
      b.wallSector(7.5, 9.3, 0.35, 3.1, a0, Math.PI - gap, rgb);
      b.wallSector(7.5, 9.3, 0.35, 3.1, Math.PI + gap, a1, rgb);
      b.wallSector(7.5, 9.3, 2.35, 3.1, Math.PI - gap, Math.PI + gap, PALETTE.concreteDark); // lintel
    } else {
      b.wallSector(7.5, 9.3, 0.35, 3.1, a0, a1, rgb);
      // Concrete coping cap on the wall top.
      b.wallSector(7.35, 9.45, 3.1, 3.32, a0, a1, PALETTE.concreteMid);
    }
  }

  // Exterior sandbag revetment covering the seaward face, leaving the landward entrance clear.
  addSandbagArc(b, 10.4, -0.52, Math.PI - 0.45, 2, 1.7, 0.68, 1.05, 0.0, 0);
  addSandbagArc(b, 10.4, -Math.PI + 0.45, -0.52, 2, 1.7, 0.68, 1.05, 0.0, 1);

  // Ammunition lockers and shell trays inside the pit.
  addAmmoCrate(b, -5.4, 0.52, -2.8, 0.4);
  addAmmoCrate(b, 5.4, 0.52, -2.8, -0.4);
  b.box(1.1, 0.5, 0.6, -6.6, 0.85, 2.6, PALETTE.steelDark, 0, 0.5, 0);
  b.box(1.1, 0.5, 0.6, 6.6, 0.85, 2.6, PALETTE.steelDark, 0, -0.5, 0);
  return b.build();
}

export function buildAATurretGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();

  // Rotating pedestal anchored down into the recessed pit floor (yaw pivot is at root y=3.9).
  b.cyl(2.45, 2.95, 4.4, 10, 0, -1.2, 0, PALETTE.olive, 0, 0, 0);
  b.cyl(2.65, 2.65, 0.35, 10, 0, 1.0, 0, PALETTE.steelMid, 0, 0, 0);
  b.cyl(1.75, 2.15, 1.5, 8, 0, 1.9, 0, PALETTE.oliveLight, 0, 0, 0);

  // Hydraulic trunnion cradle: twin side cheeks + pivot hubs.
  for (const sx of [-1, 1]) {
    b.box(0.55, 2.0, 2.6, sx * 1.55, 2.35, -0.15, PALETTE.olive);
    b.cyl(0.55, 0.55, 0.75, 8, sx * 1.9, 2.45, -0.35, PALETTE.steelMid, 0, 0, Math.PI * 0.5);
    b.cyl(0.22, 0.22, 1.1, 6, sx * 1.9, 1.3, 1.1, PALETTE.steelLight); // hydraulic ram
  }

  // Sloped/angled gun shield with flared side wings.
  b.taperedHull(-2.25, -1.75, -1.45, -1.05, 1.35, 3.55, 2.25, 2.05, 2.25, 2.05, PALETTE.olive);
  b.box(0.22, 2.0, 1.3, -2.32, 2.35, -1.25, PALETTE.oliveLight, 0, -0.35, 0);
  b.box(0.22, 2.0, 1.3, 2.32, 2.35, -1.25, PALETTE.oliveLight, 0, 0.35, 0);
  b.box(4.5, 0.2, 0.25, 0, 3.58, -1.72, PALETTE.steelDark, -0.2, 0, 0);

  // Breech housing, rear loading tray and spent-casing chute.
  b.box(3.1, 1.2, 1.5, 0, 2.35, 0.95, PALETTE.steelMid);
  b.box(1.4, 0.25, 1.3, 0, 1.55, 1.45, PALETTE.steelDark, 0.22, 0, 0);

  // Gunner seats and elevation/traverse handwheels.
  for (const sx of [-1, 1]) {
    b.box(0.85, 0.16, 0.8, sx * 2.65, 1.55, 1.35, PALETTE.woodDark);
    b.box(0.85, 0.8, 0.14, sx * 2.65, 1.95, 1.72, PALETTE.woodDark);
    b.box(0.12, 1.2, 0.12, sx * 2.65, 0.95, 1.35, PALETTE.steelDark);
    b.cyl(0.42, 0.42, 0.12, 8, sx * 2.25, 2.15, 0.45, PALETTE.steelLight, Math.PI * 0.5, 0, 0);
    b.box(0.08, 0.75, 0.08, sx * 2.25, 2.15, 0.45, PALETTE.steelDark);
  }
  return b.build();
}

export function buildAABarrelsGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  for (const bx of [-0.9, 0.9]) {
    // Recoil sleeve + tapered main tube (thicker at breech, slimmer at muzzle).
    b.box(0.78, 0.78, 1.1, bx, 0, 0.35, PALETTE.steelMid); // breech block
    b.cyl(0.42, 0.42, 2.6, 10, bx, 0, -1.35, PALETTE.oliveLight, Math.PI * 0.5, 0, 0);
    b.cyl(0.32, 0.21, 6.0, 10, bx, 0, -5.4, PALETTE.steelDark, Math.PI * 0.5, 0, 0);
    b.cyl(0.34, 0.34, 0.24, 10, bx, 0, -2.5, PALETTE.steelLight, Math.PI * 0.5, 0, 0);
    // Muzzle brake at -8.4 .. -9.3; muzzleLocal is (0,0,-9.2).
    b.cyl(0.30, 0.30, 0.9, 10, bx, 0, -8.85, PALETTE.steelMid, Math.PI * 0.5, 0, 0);
    b.cyl(0.19, 0.19, 0.06, 8, bx, 0, -9.29, PALETTE.steelDark, Math.PI * 0.5, 0, 0);
    b.box(0.62, 0.12, 0.45, bx, 0, -8.85, PALETTE.steelDark);
    // Recoil cylinder beneath the tube.
    b.cyl(0.11, 0.11, 3.4, 6, bx, -0.42, -1.9, PALETTE.steelLight, Math.PI * 0.5, 0, 0);
  }
  b.box(0.35, 0.28, 0.45, 0, -0.15, -3.4, PALETTE.olive);
  return b.build();
}

// ---------------------------------------------------------------------------
// 2. Heavy coastal artillery: decagonal casemate + twin heavy guns
// ---------------------------------------------------------------------------

export function buildArtilleryBaseGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const sides = 10;
  const step = (Math.PI * 2) / sides;
  const phase = step * 0.5;

  // Stepped reinforced-concrete foundation.
  b.cyl(12.8, 13.4, 1.8, sides, 0, 0.9, 0, PALETTE.concreteDark, 0, phase, 0);
  b.cyl(11.1, 11.6, 2.6, sides, 0, 3.1, 0, PALETTE.concreteLight, 0, phase, 0);
  b.cyl(10.3, 10.6, 0.35, sides, 0, 4.55, 0, PALETTE.concreteMid, 0, phase, 0);
  // Expansion joints / dark recessed bands on the upper tier.
  for (let k = 0; k < sides; k++) {
    const a = phase + k * step;
    b.box(0.18, 2.55, 0.22, 11.3 * Math.sin(a), 3.1, 11.3 * Math.cos(a), PALETTE.concreteJoint, 0, a, 0);
  }

  // Peripheral ammunition niches with brass shells.
  for (const a of [-2.25, -1.1, 1.1, 2.25]) {
    const nx = 11.6 * Math.sin(a);
    const nz = 11.6 * Math.cos(a);
    b.box(1.9, 1.5, 0.6, nx, 1.0, nz, PALETTE.concreteJoint, 0, a, 0);
    for (let s = -1; s <= 1; s++) {
      b.cyl(0.14, 0.17, 0.9, 6, nx + s * 0.45 * Math.cos(a), 0.95, nz - s * 0.45 * Math.sin(a), PALETTE.brass);
    }
  }

  // Sandbag blast walls around the exposed flanks and rear.
  addSandbagArc(b, 13.7, 0.55, 1.25, 2, 1.8, 0.72, 1.1, 0.0, 0);
  addSandbagArc(b, 13.7, -1.25, -0.55, 2, 1.8, 0.72, 1.1, 0.0, 1);
  addAmmoCrate(b, -8.4, 4.72, 3.0, 0.3);
  addAmmoCrate(b, 8.4, 4.72, 3.0, -0.3);
  return b.build();
}

export function buildArtilleryTurretGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();

  // Rotating armored turret with sloped front glacis and inward-canted cheeks.
  b.taperedHull(-4.7, -3.3, 4.9, 4.3, 0.45, 4.05, 4.3, 3.85, 4.3, 3.85, PALETTE.steelMid);
  b.box(7.7, 0.32, 7.6, 0, 4.18, 0.5, PALETTE.steelDark); // roof plate
  // Front armor mantlet where the twin barrels emerge.
  b.box(6.5, 2.1, 1.15, 0, 2.2, -4.65, PALETTE.olive, -0.12, 0, 0);
  b.box(6.9, 0.28, 0.4, 0, 3.35, -4.25, PALETTE.steelLight);

  // Observation cupola + dark vision slits + hatch.
  b.cyl(1.1, 1.25, 0.9, 8, -2.2, 4.75, 1.6, PALETTE.steelDark, 0, 0, 0);
  b.cyl(0.95, 0.95, 0.18, 8, -2.2, 5.2, 1.6, PALETTE.steelLight, 0, 0, 0);
  b.box(1.1, 0.22, 0.15, -2.2, 4.92, 0.55, PALETTE.glass);
  b.cyl(0.72, 0.72, 0.16, 8, 2.2, 4.4, 1.4, PALETTE.steelLight, 0, 0, 0);
  b.box(0.95, 0.14, 0.85, 2.2, 4.5, 1.4, PALETTE.steelDark, 0, 0.2, 0);

  // Rear counterweight / recoil tail box with ribbed armor plates.
  b.taperedHull(4.4, 4.4, 6.8, 6.3, 1.1, 3.5, 3.5, 3.1, 3.5, 3.1, PALETTE.olive);
  for (const rz of [4.9, 5.6, 6.3]) {
    b.box(7.0, 2.4, 0.16, 0, 2.3, rz, PALETTE.oliveLight);
  }

  // Side-mounted optical rangefinder with end housings and forward lenses.
  b.cyl(0.38, 0.38, 9.8, 8, 0, 4.75, 1.9, PALETTE.oliveLight, 0, 0, Math.PI * 0.5);
  for (const sx of [-1, 1]) {
    b.box(0.95, 0.95, 1.35, sx * 4.9, 4.75, 1.9, PALETTE.steelDark);
    b.cyl(0.32, 0.32, 0.16, 8, sx * 4.9, 4.75, 1.15, PALETTE.glass, Math.PI * 0.5, 0, 0);
    b.box(0.22, 0.9, 3.2, sx * 4.9, 4.25, 1.9, PALETTE.steelMid);
    // Side access hatch / rivet strip.
    b.box(0.18, 1.4, 1.8, sx * 4.25, 2.4, 2.6, PALETTE.steelLight);
  }
  return b.build();
}

export function buildArtilleryBarrelsGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  for (const bx of [-1.7, 1.7]) {
    // Breech block + stepped jacket + mid tube + forward tube; muzzleLocal = (0,0,-14.8).
    b.box(1.55, 1.55, 1.8, bx, 0, 0.35, PALETTE.steelMid);
    b.cyl(0.72, 0.66, 3.4, 10, bx, 0, -2.5, PALETTE.oliveLight, Math.PI * 0.5, 0, 0);
    b.cyl(0.62, 0.52, 6.0, 10, bx, 0, -7.2, PALETTE.steelDark, Math.PI * 0.5, 0, 0);
    b.cyl(0.50, 0.40, 4.4, 10, bx, 0, -12.4, PALETTE.steelMid, Math.PI * 0.5, 0, 0);
    // Reinforcing hoop collars at jacket and mid joints.
    b.cyl(0.78, 0.78, 0.32, 10, bx, 0, -4.2, PALETTE.steelLight, Math.PI * 0.5, 0, 0);
    b.cyl(0.66, 0.66, 0.32, 10, bx, 0, -10.2, PALETTE.steelLight, Math.PI * 0.5, 0, 0);
    // Muzzle brake ring with vent slots at -14.4 .. -15.0.
    b.cyl(0.56, 0.56, 0.7, 10, bx, 0, -14.6, PALETTE.steelDark, Math.PI * 0.5, 0, 0);
    b.cyl(0.38, 0.38, 0.08, 8, bx, 0, -14.96, PALETTE.steelDark, Math.PI * 0.5, 0, 0);
    b.box(1.0, 0.14, 0.42, bx, 0, -14.6, PALETTE.steelLight);
    // Recoil buffer cylinders flanking the breech.
    b.cyl(0.16, 0.16, 3.0, 6, bx + (bx > 0 ? 0.82 : -0.82), -0.35, -1.8, PALETTE.steelLight, Math.PI * 0.5, 0, 0);
  }
  b.box(0.55, 0.4, 0.6, 0, -0.15, -5.2, PALETTE.olive);
  return b.build();
}

// ---------------------------------------------------------------------------
// 3. Heavy MG nest: layered sandbag crescent + steel shield + twin water-cooled guns
// ---------------------------------------------------------------------------

export function buildMGBaseGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  const sides = 8;
  const phase = Math.PI / sides;

  // Timber plank floor over a low earthen berm.
  b.polygonDisc(sides, 5.9, 0.0, 0.36, phase, PALETTE.woodDark);
  b.polygonDisc(sides, 5.55, 0.36, 0.44, phase, PALETTE.wood);
  for (let i = -3; i <= 3; i++) {
    b.box(10.0, 0.04, 0.09, 0, 0.46, i * 1.35, PALETTE.woodDark);
  }

  // Layered sandbag crescent: low in front (-Z) to allow fire, high at rear (+Z).
  addSandbagArc(b, 5.45, Math.PI - 0.78, Math.PI + 0.78, 2, 1.45, 0.58, 0.92, 0.42, 2);
  addSandbagArc(b, 5.45, 0.78, Math.PI - 0.78, 3, 1.45, 0.58, 0.92, 0.42, 0);
  addSandbagArc(b, 5.45, -Math.PI + 0.78, -0.78, 3, 1.45, 0.58, 0.92, 0.42, 1);
  addSandbagArc(b, 5.45, -0.78, 0.78, 4, 1.45, 0.58, 0.92, 0.42, 3);

  // Timber revetment stakes behind the sandbag stack.
  for (const a of [-1.2, -0.6, 0, 0.6, 1.2, 2.1, -2.1]) {
    b.box(0.22, 2.2, 0.22, 6.05 * Math.sin(a), 1.1, 6.05 * Math.cos(a), PALETTE.woodDark);
  }
  return b.build();
}

export function buildMGTurretGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();

  // Steel gun shield with a narrow horizontal firing/observation slit.
  b.box(3.5, 0.56, 0.42, 0, 1.58, -1.22, PALETTE.olive, -0.14, 0, 0); // upper plate
  b.box(3.5, 0.52, 0.42, 0, 0.78, -1.32, PALETTE.olive, -0.14, 0, 0); // lower plate
  b.box(3.45, 0.16, 0.08, 0, 1.22, -1.16, PALETTE.glass, -0.14, 0, 0); // dark slit backing
  for (const sx of [-1, 1]) {
    b.box(0.24, 1.4, 0.5, sx * 1.72, 1.15, -1.25, PALETTE.oliveLight, -0.14, 0, 0);
  }
  b.box(3.5, 0.14, 0.22, 0, 1.88, -1.15, PALETTE.steelDark);

  // Tripod mount and elevating cradle.
  b.cyl(0.18, 0.22, 1.15, 6, 0, 0.62, -0.25, PALETTE.steelMid);
  for (const [lx, lz] of [[0, 0.95], [-1.25, 0.55], [1.25, 0.55]] as const) {
    b.box(0.16, 0.16, Math.hypot(lx, lz + 0.25), lx * 0.5, 0.12, (lz - 0.25) * 0.5,
      PALETTE.steelDark, 0, Math.atan2(lx, lz + 0.25), 0);
    b.box(0.38, 0.08, 0.38, lx, 0.06, lz, PALETTE.steelDark);
  }
  b.box(1.25, 0.28, 0.6, 0, 1.05, -0.25, PALETTE.steelLight);

  // Ammunition boxes and belt feeds.
  b.box(0.75, 0.65, 0.55, -1.15, 0.72, 0.45, PALETTE.steelDark);
  b.box(0.35, 0.1, 0.55, -0.75, 0.98, 0.1, PALETTE.brass, 0, 0.3, 0);
  b.box(0.75, 0.65, 0.55, 1.15, 0.72, 0.45, PALETTE.oliveLight);
  return b.build();
}

export function buildMGBarrelsGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();
  for (const bx of [-0.42, 0.42]) {
    b.box(0.34, 0.34, 1.05, bx, 0, 0.2, PALETTE.steelMid); // receiver
    b.cyl(0.17, 0.17, 2.0, 8, bx, 0, -1.35, PALETTE.steelDark, Math.PI * 0.5, 0, 0); // perforated shroud
    for (let i = 0; i < 4; i++) {
      b.cyl(0.185, 0.185, 0.07, 8, bx, 0, -0.6 - i * 0.45, PALETTE.steelLight, Math.PI * 0.5, 0, 0);
    }
    b.cyl(0.085, 0.11, 2.3, 6, bx, 0, -3.45, PALETTE.steelMid, Math.PI * 0.5, 0, 0);
    b.cyl(0.14, 0.10, 0.22, 6, bx, 0, -4.55, PALETTE.steelDark, Math.PI * 0.5, 0, 0); // flash hider
    b.box(0.06, 0.26, 0.06, bx, 0.22, -2.35, PALETTE.steelLight); // front sight
    b.box(0.08, 0.18, 0.42, bx, -0.24, 0.55, PALETTE.woodDark, 0.2, 0, 0); // spade grip
  }
  b.box(0.95, 0.14, 0.3, 0, -0.05, -1.1, PALETTE.steelLight);
  return b.build();
}

// ---------------------------------------------------------------------------
// 4. LCVP Higgins landing craft (single geometry, bow faces -Z)
// ---------------------------------------------------------------------------

export function buildLandingCraftGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();

  // Flat-bottom hull with slightly narrowed bow and upturned stern transom.
  b.taperedHull(-9.0, -8.9, 8.8, 9.2, -0.35, 0.62, 3.15, 3.35, 3.3, 3.5, PALETTE.steelDark);
  // Port/starboard gunwales rising from the flat bottom.
  b.taperedHull(-8.9, -8.7, 8.8, 9.1, 0.62, 2.45, 3.35, 3.65, 3.5, 3.7, PALETTE.steelMid);
  // Inner recessed troop bay: remove visual volume by building floor + inner walls.
  b.box(6.2, 0.14, 15.2, 0, 0.68, -0.5, PALETTE.wood);
  for (const sx of [-1, 1]) {
    b.box(0.16, 1.65, 15.0, sx * 3.18, 1.5, -0.4, PALETTE.woodDark);
    b.box(0.28, 0.26, 17.4, sx * 3.62, 2.5, 0.0, PALETTE.steelLight); // gunwale cap rail
    // Transverse internal stiffening ribs.
    for (const rz of [-6.2, -3.5, -0.8, 1.9, 4.6]) {
      b.box(0.22, 1.5, 0.22, sx * 3.05, 1.48, rz, PALETTE.wood);
    }
  }
  // Raised stern deck and transom.
  b.box(6.9, 0.28, 2.8, 0, 1.45, 7.5, PALETTE.woodDark);
  b.box(3.1, 0.95, 0.24, 0, 2.0, -8.8, PALETTE.steelDark); // bow sill

  // Slanted bow landing ramp (hinged at inner bottom edge) with flush tread ribs and hinge ears.
  const rampMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(0, 1.25, -9.45),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.44, 0, 0, 'XYZ')),
    new THREE.Vector3(1, 1, 1)
  );
  b.boxM(6.5, 0.24, 2.45, PALETTE.steelMid, rampMatrix);
  for (let i = 0; i < 4; i++) {
    const local = new THREE.Matrix4().makeTranslation(0, 0.15, -0.9 + i * 0.6);
    b.boxM(6.2, 0.08, 0.16, PALETTE.steelLight, rampMatrix.clone().multiply(local));
  }
  for (const sx of [-1, 1]) {
    // Hinge guard ears flanking the ramp hinge.
    b.taperedHull(-9.55, -9.2, -8.3, -8.3, 0.35, 2.45, 0.2, 0.2, 0.28, 0.28, PALETTE.steelDark, sx * 3.45);
    b.cyl(0.22, 0.22, 0.65, 6, sx * 3.45, 0.55, -8.7, PALETTE.steelLight, 0, 0, Math.PI * 0.5);
  }

  // Stern pilot box with windscreen frame and recognition stripe.
  b.box(4.8, 2.35, 2.6, 0, 2.7, 6.9, PALETTE.steelMid);
  b.box(4.4, 0.75, 0.12, 0, 3.45, 5.55, PALETTE.glass, -0.22, 0, 0);
  for (const sx of [-2.1, 0, 2.1]) {
    b.box(0.14, 0.95, 0.14, sx, 3.45, 5.52, PALETTE.steelDark, -0.22, 0, 0);
  }
  b.box(5.0, 0.18, 2.8, 0, 3.92, 6.9, PALETTE.steelDark);
  b.box(4.9, 0.42, 0.12, 0, 2.9, 5.55, PALETTE.crimson); // high-contrast beach marking

  // Stern outboard rudder / propeller shroud silhouette.
  b.box(0.18, 1.3, 0.75, 0, 0.6, 9.45, PALETTE.steelDark);
  for (const sx of [-1, 1]) {
    b.cyl(0.55, 0.55, 0.32, 8, sx * 1.35, 0.45, 9.35, PALETTE.steelDark, Math.PI * 0.5, 0, 0);
    b.box(0.12, 1.0, 0.12, sx * 1.35, 0.95, 9.35, PALETTE.steelMid);
  }
  return b.build();
}

// ---------------------------------------------------------------------------
// 5. Landing infantry (single geometry, marching toward -Z)
// ---------------------------------------------------------------------------

export function buildTroopGeometry(): THREE.BufferGeometry {
  const b = new GeoBuilder();

  // Striding legs and boots.
  b.box(0.42, 1.25, 0.45, -0.32, 0.68, -0.32, PALETTE.olive, -0.22, 0, 0);
  b.box(0.42, 1.25, 0.45, 0.32, 0.68, 0.32, PALETTE.olive, 0.22, 0, 0);
  b.box(0.46, 0.26, 0.72, -0.32, 0.13, -0.48, PALETTE.woodDark);
  b.box(0.46, 0.26, 0.72, 0.32, 0.13, 0.16, PALETTE.woodDark);

  // Torso + field march pack.
  b.box(1.22, 1.35, 0.78, 0, 1.95, 0, PALETTE.canvas);
  b.box(0.92, 1.05, 0.5, 0, 2.02, 0.6, PALETTE.oliveLight); // field pack

  // Arms angled forward holding the rifle.
  b.box(0.32, 1.0, 0.34, -0.75, 2.0, -0.18, PALETTE.canvas, -0.45, 0, 0.2);
  b.box(0.32, 1.0, 0.34, 0.75, 2.0, -0.18, PALETTE.canvas, -0.45, 0, -0.2);

  // Head + conspicuous wide-brim reddish steel helmet for sand readability.
  b.box(0.62, 0.6, 0.62, 0, 2.9, -0.04, PALETTE.skin);
  b.cyl(0.42, 1.02, 0.2, 6, 0, 3.22, -0.02, PALETTE.crimson); // wide brim
  b.cyl(0.22, 0.52, 0.3, 5, 0, 3.47, -0.02, PALETTE.crimson); // flattened dome

  // Diagonal slung rifle silhouette (stock + barrel share one transform).
  const rifleMatrix = new THREE.Matrix4().compose(
    new THREE.Vector3(0.35, 1.85, -0.55),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(0.65, 0.35, -0.25, 'XYZ')),
    new THREE.Vector3(1, 1, 1)
  );
  b.boxM(0.12, 0.12, 2.1, PALETTE.woodDark, rifleMatrix);
  b.boxM(0.07, 0.07, 0.7, PALETTE.steelDark,
    rifleMatrix.clone().multiply(new THREE.Matrix4().makeTranslation(0, 0, -1.35)));
  return b.build();
}
