import * as THREE from 'three';
import { AIRCRAFT_PRESETS, type AircraftLivery, type PlayerAircraftId, type RGB as LiveryRGB } from '../config/aircraft';
import { isSharedNavalResource } from '../ships/ShipModels';

export interface AircraftControlSurfaces {
  aileronL: THREE.Mesh;
  aileronR: THREE.Mesh;
  elevator: THREE.Mesh;
  rudder: THREE.Mesh;
}

export interface AircraftRig {
  root: THREE.Group;
  propeller: THREE.Group;
  muzzles: readonly THREE.Vector3[];
  wingtips: readonly THREE.Vector3[];
  muzzleFlashes?: readonly THREE.Mesh[];
  trailMeshes?: readonly THREE.Mesh[];
  controlSurfaces?: AircraftControlSurfaces;
}

type Vec3 = [number, number, number];
type RGB = [number, number, number];

const WHITE_UV: readonly [number, number] = [0.965, 0.5];
const SOLID_WHITE: RGB = [1, 1, 1];
const TMP_COLOR = new THREE.Color();
const DEG2RAD = Math.PI / 180;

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

class GeomBuilder {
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
    rgb: RGB = SOLID_WHITE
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

  computeSmoothNormals(startVert = 0, startIdx = 0): void {
    const endVert = this.vertCount;
    const count = endVert - startVert;
    if (count <= 0) return;
    const acc = new Float32Array(count * 3);
    for (let i = startIdx; i < this.idx.length; i += 3) {
      const a = this.idx[i], b = this.idx[i + 1], c = this.idx[i + 2];
      const ax = this.pos[a * 3], ay = this.pos[a * 3 + 1], az = this.pos[a * 3 + 2];
      const bx = this.pos[b * 3], by = this.pos[b * 3 + 1], bz = this.pos[b * 3 + 2];
      const cx = this.pos[c * 3], cy = this.pos[c * 3 + 1], cz = this.pos[c * 3 + 2];
      const fn = cross3([bx - ax, by - ay, bz - az], [cx - ax, cy - ay, cz - az]);
      for (const vi of [a, b, c]) {
        if (vi >= startVert && vi < endVert) {
          const o = (vi - startVert) * 3;
          acc[o] += fn[0];
          acc[o + 1] += fn[1];
          acc[o + 2] += fn[2];
        }
      }
    }
    for (let i = 0; i < count; i++) {
      const o = i * 3;
      const l = Math.hypot(acc[o], acc[o + 1], acc[o + 2]);
      if (l > 1e-6) {
        const vo = (startVert + i) * 3;
        this.norm[vo] = acc[o] / l;
        this.norm[vo + 1] = acc[o + 1] / l;
        this.norm[vo + 2] = acc[o + 2] / l;
      }
    }
  }

  translateRange(startVert: number, ox: number, oy: number, oz: number): void {
    for (let v = startVert; v < this.vertCount; v++) {
      const o = v * 3;
      this.pos[o] += ox;
      this.pos[o + 1] += oy;
      this.pos[o + 2] += oz;
    }
  }

  toBufferGeometry(includeColors = true): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    if (includeColors) {
      geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    }
    geo.setIndex(new THREE.Uint16BufferAttribute(this.idx, 1));
    geo.computeBoundingSphere();
    return geo;
  }
}

interface TubeStation {
  z: number;
  rx: number;
  topY: number;
  botY: number;
  cy?: number;
  n?: number;
}

interface TubeOptions {
  vMin?: number;
  vMax?: number;
  uMin?: number;
  uMax?: number;
  capStart?: boolean;
  capEnd?: boolean;
  insideOut?: boolean;
  solidColor?: RGB;
  smooth?: boolean;
}

function addLoftedTube(
  gb: GeomBuilder,
  stations: readonly TubeStation[],
  radialSegs = 28,
  opts: TubeOptions = {}
): void {
  const zMin = stations[0].z;
  const zMax = stations[stations.length - 1].z;
  const zSpan = Math.max(0.001, zMax - zMin);
  const vMin = opts.vMin ?? 0.02;
  const vMax = opts.vMax ?? 0.44;
  const uMin = opts.uMin ?? 0.0;
  const uMax = opts.uMax ?? 0.9;
  const rgb = opts.solidColor ?? SOLID_WHITE;
  const useSolid = opts.solidColor !== undefined;
  const startVert = gb.vertCount;
  const startIdx = gb.idx.length;

  for (let si = 0; si < stations.length; si++) {
    const st = stations[si];
    const uFrac = (st.z - zMin) / zSpan;
    const n = st.n ?? 2.0;
    const cy = st.cy ?? 0.5 * (st.topY + st.botY);
    const ryTop = Math.max(0.001, st.topY - cy);
    const ryBot = Math.max(0.001, cy - st.botY);

    for (let ri = 0; ri <= radialSegs; ri++) {
      const frac = ri / radialSegs;
      const th = frac * Math.PI * 2;
      const s = Math.sin(th);
      const c = -Math.cos(th); // 0=bottom, PI/2=+X, PI=top
      const sx = Math.sign(s) * Math.pow(Math.abs(s), 2 / n);
      const sy = Math.sign(c) * Math.pow(Math.abs(c), 2 / n);
      const x = sx * st.rx;
      const y = cy + (sy >= 0 ? sy * ryTop : sy * ryBot);
      const bandT = 1.0 - Math.abs(frac - 0.5) * 2.0; // 0 belly -> 1 spine
      const uvU = useSolid ? WHITE_UV[0] : uMin + uFrac * (uMax - uMin);
      const uvV = useSolid ? WHITE_UV[1] : vMin + bandT * (vMax - vMin);
      gb.pushVert(x, y, st.z, sx, sy, 0, uvU, uvV, rgb);
    }
  }

  const row = radialSegs + 1;
  for (let si = 0; si < stations.length - 1; si++) {
    const cyA = stations[si].cy ?? 0.5 * (stations[si].topY + stations[si].botY);
    const cyB = stations[si + 1].cy ?? 0.5 * (stations[si + 1].topY + stations[si + 1].botY);
    const cy = 0.5 * (cyA + cyB);
    const cz = 0.5 * (stations[si].z + stations[si + 1].z);
    for (let ri = 0; ri < radialSegs; ri++) {
      const a = startVert + si * row + ri;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      if (opts.insideOut) {
        gb.pushTri(a, c, b);
        gb.pushTri(b, c, d);
      } else {
        gb.ensureOutwardTri(a, b, c, 0, cy, cz);
        gb.ensureOutwardTri(b, d, c, 0, cy, cz);
      }
    }
  }

  if (opts.capStart) {
    const st = stations[0];
    const cy = st.cy ?? 0.5 * (st.topY + st.botY);
    const center = gb.pushVert(
      0,
      cy,
      st.z,
      0,
      0,
      -1,
      useSolid ? WHITE_UV[0] : uMin + 0.02,
      useSolid ? WHITE_UV[1] : 0.22,
      rgb
    );
    for (let ri = 0; ri < radialSegs; ri++) {
      const a = startVert + ri;
      const b = startVert + ri + 1;
      gb.ensureOutwardTri(center, b, a, 0, cy, st.z + 0.2);
    }
  }

  if (opts.capEnd) {
    const last = stations.length - 1;
    const st = stations[last];
    const cy = st.cy ?? 0.5 * (st.topY + st.botY);
    const center = gb.pushVert(
      0,
      cy,
      st.z,
      0,
      0,
      1,
      useSolid ? WHITE_UV[0] : uMax - 0.02,
      useSolid ? WHITE_UV[1] : 0.22,
      rgb
    );
    const base = startVert + last * row;
    for (let ri = 0; ri < radialSegs; ri++) {
      const a = base + ri;
      const b = base + ri + 1;
      gb.ensureOutwardTri(center, a, b, 0, cy, st.z - 0.2);
    }
  }

  if (opts.smooth !== false) {
    gb.computeSmoothNormals(startVert, startIdx);
  }
}

interface AirfoilSample {
  xc: number;
  yc: number;
  upper: boolean;
}

function sampleNacaAirfoil(tRatio = 0.13, camber = 0.024, p = 0.36, halfSegs = 9): AirfoilSample[] {
  const pts: AirfoilSample[] = [];
  for (let i = 0; i <= halfSegs; i++) {
    const phi = (i / halfSegs) * Math.PI;
    const xc = 0.5 * (1 + Math.cos(phi));
    const yt =
      5 *
      tRatio *
      (0.2969 * Math.sqrt(xc) - 0.126 * xc - 0.3516 * xc * xc + 0.2843 * xc * xc * xc - 0.1015 * xc * xc * xc * xc);
    const yc =
      xc < p
        ? (camber / (p * p)) * (2 * p * xc - xc * xc)
        : (camber / ((1 - p) * (1 - p))) * (1 - 2 * p + 2 * p * xc - xc * xc);
    pts.push({ xc, yc: yc + yt, upper: true });
  }
  for (let i = 1; i <= halfSegs; i++) {
    const phi = (i / halfSegs) * Math.PI;
    const xc = 0.5 * (1 - Math.cos(phi));
    const yt =
      5 *
      tRatio *
      (0.2969 * Math.sqrt(xc) - 0.126 * xc - 0.3516 * xc * xc + 0.2843 * xc * xc * xc - 0.1015 * xc * xc * xc * xc);
    const yc =
      xc < p
        ? (camber / (p * p)) * (2 * p * xc - xc * xc)
        : (camber / ((1 - p) * (1 - p))) * (1 - 2 * p + 2 * p * xc - xc * xc);
    pts.push({ xc, yc: yc - yt, upper: false });
  }
  return pts;
}

interface WingConfig {
  rootPos: readonly [number, number, number];
  span: number;
  rootChord: number;
  tipChord: number;
  sweep: number;
  dihedralDeg: number;
  thickness: number;
  camber: number;
  tipStart: number;
  twistTipDeg: number;
}

interface AirfoilOptions extends WingConfig {
  side?: number;
  vertical?: boolean;
  spanSlices?: readonly number[];
  uvBandUpper?: readonly [number, number];
  uvBandLower?: readonly [number, number];
  uvSpanRange?: readonly [number, number];
}

function addAirfoilSurface(gb: GeomBuilder, opts: AirfoilOptions): void {
  const side = opts.side ?? 1;
  const vertical = opts.vertical ?? false;
  const spanSlices = opts.spanSlices ?? [0, 0.22, 0.48, 0.72, 0.86, 0.93, 0.975, 1.0];
  const uvBandUpper = opts.uvBandUpper ?? [0.5, 0.72];
  const uvBandLower = opts.uvBandLower ?? [0.76, 0.98];
  const uvSpanRange = opts.uvSpanRange ?? [0.04, 0.9];

  const section = sampleNacaAirfoil(opts.thickness, opts.camber, 0.36, 9);
  const ringLen = section.length;
  const dih = Math.tan(opts.dihedralDeg * DEG2RAD);
  const startVert = gb.vertCount;
  const startIdx = gb.idx.length;
  const centers: Vec3[] = [];

  for (let si = 0; si < spanSlices.length; si++) {
    const s = spanSlices[si];
    let c = opts.rootChord + (opts.tipChord - opts.rootChord) * s;
    let thickScale = 1.0 - 0.22 * s;
    if (s > opts.tipStart) {
      const uTip = (s - opts.tipStart) / Math.max(0.001, 1 - opts.tipStart);
      const cap = Math.sqrt(Math.max(0.0004, 1 - uTip * uTip));
      c *= 0.25 + 0.75 * cap;
      thickScale *= cap;
    }
    const twist = opts.twistTipDeg * DEG2RAD * s;
    const cosT = Math.cos(twist);
    const sinT = Math.sin(twist);

    const spanDist = s * opts.span;
    const zLE =
      opts.rootPos[2] +
      opts.sweep * s +
      (s > opts.tipStart
        ? opts.rootChord * 0.24 * (1 - Math.sqrt(Math.max(0, 1 - Math.pow((s - opts.tipStart) / (1 - opts.tipStart), 2))))
        : 0);
    const bx = vertical ? opts.rootPos[0] : opts.rootPos[0] + side * spanDist;
    const by = vertical ? opts.rootPos[1] + spanDist : opts.rootPos[1] + spanDist * dih;
    centers.push([bx, by, zLE + c * 0.42]);

    for (let pi = 0; pi < ringLen; pi++) {
      const pt = section[pi];
      const localZ = (pt.xc - 0.3) * c;
      const localT = pt.yc * c * thickScale;
      const zRot = localZ * cosT - localT * sinT + c * 0.3;
      const tRot = localZ * sinT + localT * cosT;

      const x = vertical ? bx + tRot : bx;
      const y = vertical ? by : by + tRot;
      const z = zLE + zRot;

      const u = uvSpanRange[0] + s * (uvSpanRange[1] - uvSpanRange[0]);
      const band = pt.upper ? uvBandUpper : uvBandLower;
      const v = band[0] + pt.xc * (band[1] - band[0]);
      gb.pushVert(x, y, z, vertical ? Math.sign(tRot || 1) : 0, vertical ? 0 : pt.upper ? 1 : -1, 0, u, v, SOLID_WHITE);
    }
  }

  for (let si = 0; si < spanSlices.length - 1; si++) {
    const cA = centers[si];
    const cB = centers[si + 1];
    const cx = 0.5 * (cA[0] + cB[0]);
    const cy = 0.5 * (cA[1] + cB[1]);
    const cz = 0.5 * (cA[2] + cB[2]);
    for (let pi = 0; pi < ringLen; pi++) {
      const pn = (pi + 1) % ringLen;
      const a = startVert + si * ringLen + pi;
      const b = startVert + si * ringLen + pn;
      const c = a + ringLen;
      const d = b + ringLen;
      gb.ensureOutwardTri(a, b, c, cx, cy, cz);
      gb.ensureOutwardTri(b, d, c, cx, cy, cz);
    }
  }

  const rootC = centers[0];
  const rcIdx = gb.pushVert(
    rootC[0],
    rootC[1],
    rootC[2],
    vertical ? 0 : -side,
    vertical ? -1 : 0,
    0,
    uvSpanRange[0],
    0.6,
    SOLID_WHITE
  );
  const tipC = centers[centers.length - 1];
  const tcIdx = gb.pushVert(
    tipC[0],
    tipC[1],
    tipC[2],
    vertical ? 0 : side,
    vertical ? 1 : 0,
    0,
    uvSpanRange[1],
    0.6,
    SOLID_WHITE
  );
  const tipBase = startVert + (spanSlices.length - 1) * ringLen;
  for (let pi = 0; pi < ringLen; pi++) {
    const pn = (pi + 1) % ringLen;
    gb.ensureOutwardTri(
      rcIdx,
      startVert + pn,
      startVert + pi,
      rootC[0] + (vertical ? 0 : side * 0.5),
      rootC[1] + (vertical ? 0.5 : 0),
      rootC[2]
    );
    gb.ensureOutwardTri(
      tcIdx,
      tipBase + pi,
      tipBase + pn,
      tipC[0] - (vertical ? 0 : side * 0.5),
      tipC[1] - (vertical ? 0.5 : 0),
      tipC[2]
    );
  }

  gb.computeSmoothNormals(startVert, startIdx);
}

function addLatheZ(
  gb: GeomBuilder,
  pts: readonly [number, number][],
  segs: number,
  offset: Vec3,
  rgb: RGB,
  smooth = true
): void {
  const startVert = gb.vertCount;
  const startIdx = gb.idx.length;
  for (let i = 0; i < pts.length; i++) {
    const [r, z] = pts[i];
    for (let j = 0; j <= segs; j++) {
      const th = (j / segs) * Math.PI * 2;
      const nx = Math.cos(th);
      const ny = Math.sin(th);
      gb.pushVert(offset[0] + nx * r, offset[1] + ny * r, offset[2] + z, nx, ny, 0, WHITE_UV[0], WHITE_UV[1], rgb);
    }
  }
  const row = segs + 1;
  const zMid = 0.5 * (pts[0][1] + pts[pts.length - 1][1]) + offset[2];
  for (let i = 0; i < pts.length - 1; i++) {
    for (let j = 0; j < segs; j++) {
      const a = startVert + i * row + j;
      const b = a + 1;
      const c = a + row;
      const d = c + 1;
      gb.ensureOutwardTri(a, b, c, offset[0], offset[1], zMid);
      gb.ensureOutwardTri(b, d, c, offset[0], offset[1], zMid);
    }
  }
  if (smooth) gb.computeSmoothNormals(startVert, startIdx);
}

function addBox(
  gb: GeomBuilder,
  cx: number,
  cy: number,
  cz: number,
  sx: number,
  sy: number,
  sz: number,
  rgb: RGB,
  rotX = 0,
  rotY = 0,
  rotZ = 0
): void {
  const hx = sx * 0.5;
  const hy = sy * 0.5;
  const hz = sz * 0.5;
  const raw: Vec3[] = [
    [-hx, -hy, -hz], [hx, -hy, -hz], [hx, hy, -hz], [-hx, hy, -hz],
    [-hx, -hy, hz], [hx, -hy, hz], [hx, hy, hz], [-hx, hy, hz],
  ];
  const euler = new THREE.Euler(rotX, rotY, rotZ, 'YXZ');
  const q = new THREE.Quaternion().setFromEuler(euler);
  const v = new THREE.Vector3();
  const p: Vec3[] = raw.map(([x, y, z]) => {
    v.set(x, y, z).applyQuaternion(q);
    return [cx + v.x, cy + v.y, cz + v.z];
  });
  const faces: readonly [readonly [number, number, number, number], Vec3][] = [
    [[4, 5, 6, 7], [0, 0, 1]],
    [[1, 0, 3, 2], [0, 0, -1]],
    [[5, 1, 2, 6], [1, 0, 0]],
    [[0, 4, 7, 3], [-1, 0, 0]],
    [[7, 6, 2, 3], [0, 1, 0]],
    [[0, 1, 5, 4], [0, -1, 0]],
  ];
  for (const [f, rn] of faces) {
    v.set(rn[0], rn[1], rn[2]).applyQuaternion(q).normalize();
    const i0 = gb.pushVert(p[f[0]][0], p[f[0]][1], p[f[0]][2], v.x, v.y, v.z, WHITE_UV[0], WHITE_UV[1], rgb);
    const i1 = gb.pushVert(p[f[1]][0], p[f[1]][1], p[f[1]][2], v.x, v.y, v.z, WHITE_UV[0], WHITE_UV[1], rgb);
    const i2 = gb.pushVert(p[f[2]][0], p[f[2]][1], p[f[2]][2], v.x, v.y, v.z, WHITE_UV[0], WHITE_UV[1], rgb);
    const i3 = gb.pushVert(p[f[3]][0], p[f[3]][1], p[f[3]][2], v.x, v.y, v.z, WHITE_UV[0], WHITE_UV[1], rgb);
    gb.pushTri(i0, i1, i2);
    gb.pushTri(i0, i2, i3);
  }
}

function sampleWingY(cfg: WingConfig, xAbs: number, z: number): { top: number; bot: number; dih: number } {
  const s = Math.max(0, Math.min(1, (xAbs - Math.abs(cfg.rootPos[0])) / cfg.span));
  let c = cfg.rootChord + (cfg.tipChord - cfg.rootChord) * s;
  let thickScale = 1.0 - 0.22 * s;
  if (s > cfg.tipStart) {
    const uTip = (s - cfg.tipStart) / Math.max(0.001, 1 - cfg.tipStart);
    const cap = Math.sqrt(Math.max(0.0004, 1 - uTip * uTip));
    c *= 0.25 + 0.75 * cap;
    thickScale *= cap;
  }
  const zLE = cfg.rootPos[2] + cfg.sweep * s;
  const xc = Math.max(0.02, Math.min(0.96, (z - zLE) / c));
  const yt =
    5 *
    cfg.thickness *
    (0.2969 * Math.sqrt(xc) - 0.126 * xc - 0.3516 * xc * xc + 0.2843 * xc * xc * xc - 0.1015 * xc * xc * xc * xc);
  const p = 0.36;
  const yc =
    xc < p
      ? (cfg.camber / (p * p)) * (2 * p * xc - xc * xc)
      : (cfg.camber / ((1 - p) * (1 - p))) * (1 - 2 * p + 2 * p * xc - xc * xc);
  const dih = Math.tan(cfg.dihedralDeg * DEG2RAD);
  const by = cfg.rootPos[1] + s * cfg.span * dih;
  return { top: by + (yc + yt) * c * thickScale, bot: by + (yc - yt) * c * thickScale, dih };
}

function addWingRoundel(
  gb: GeomBuilder,
  cfg: WingConfig,
  side: number,
  xAbs: number,
  zCenter: number,
  radius: number,
  isUpper: boolean,
  lift: number,
  rgb: RGB,
  segs = 22
): void {
  const cInfo = sampleWingY(cfg, xAbs, zCenter);
  const dRad = cInfo.dih * side;
  const nVec = isUpper ? norm3([-dRad, 1, 0]) : norm3([dRad, -1, 0]);
  const cy = isUpper ? cInfo.top + lift : cInfo.bot - lift;
  const cIdx = gb.pushVert(side * xAbs, cy, zCenter, nVec[0], nVec[1], nVec[2], WHITE_UV[0], WHITE_UV[1], rgb);
  for (let i = 0; i <= segs; i++) {
    const th = (i / segs) * Math.PI * 2;
    const vx = side * xAbs + Math.cos(th) * radius;
    const vz = zCenter + Math.sin(th) * radius;
    const sInfo = sampleWingY(cfg, Math.abs(vx), vz);
    const vy = isUpper ? sInfo.top + lift : sInfo.bot - lift;
    gb.pushVert(vx, vy, vz, nVec[0], nVec[1], nVec[2], WHITE_UV[0], WHITE_UV[1], rgb);
  }
  for (let i = 0; i < segs; i++) {
    if (isUpper) gb.pushTri(cIdx, cIdx + 2 + i, cIdx + 1 + i);
    else gb.pushTri(cIdx, cIdx + 1 + i, cIdx + 2 + i);
  }
}

function addWingStar(
  gb: GeomBuilder,
  cfg: WingConfig,
  side: number,
  xAbs: number,
  zCenter: number,
  outerR: number,
  innerR: number,
  isUpper: boolean,
  lift: number,
  rgb: RGB
): void {
  const cInfo = sampleWingY(cfg, xAbs, zCenter);
  const dRad = cInfo.dih * side;
  const nVec = isUpper ? norm3([-dRad, 1, 0]) : norm3([dRad, -1, 0]);
  const cy = isUpper ? cInfo.top + lift : cInfo.bot - lift;
  const cIdx = gb.pushVert(side * xAbs, cy, zCenter, nVec[0], nVec[1], nVec[2], WHITE_UV[0], WHITE_UV[1], rgb);
  for (let i = 0; i <= 10; i++) {
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? outerR : innerR;
    const vx = side * xAbs + Math.cos(ang) * rad;
    const vz = zCenter + Math.sin(ang) * rad;
    const sInfo = sampleWingY(cfg, Math.abs(vx), vz);
    const vy = isUpper ? sInfo.top + lift : sInfo.bot - lift;
    gb.pushVert(vx, vy, vz, nVec[0], nVec[1], nVec[2], WHITE_UV[0], WHITE_UV[1], rgb);
  }
  for (let i = 0; i < 10; i++) {
    if (isUpper) gb.pushTri(cIdx, cIdx + 2 + i, cIdx + 1 + i);
    else gb.pushTri(cIdx, cIdx + 1 + i, cIdx + 2 + i);
  }
}

function sampleFuseRx(stations: readonly TubeStation[], z: number, yOffset = 0): number {
  let rx = stations[0].rx;
  let topY = stations[0].topY;
  let botY = stations[0].botY;
  for (let i = 0; i < stations.length - 1; i++) {
    const a = stations[i];
    const b = stations[i + 1];
    if (z >= a.z && z <= b.z) {
      const t = (z - a.z) / Math.max(0.001, b.z - a.z);
      rx = a.rx + (b.rx - a.rx) * t;
      topY = a.topY + (b.topY - a.topY) * t;
      botY = a.botY + (b.botY - a.botY) * t;
      break;
    }
  }
  const cy = 0.5 * (topY + botY);
  const ry = Math.max(0.05, 0.5 * (topY - botY));
  const ny = Math.max(-0.92, Math.min(0.92, (yOffset - cy) / ry));
  return rx * Math.sqrt(Math.max(0.04, 1 - ny * ny));
}

function addFuselageRoundel(
  gb: GeomBuilder,
  stations: readonly TubeStation[],
  side: number,
  zCenter: number,
  yCenter: number,
  radius: number,
  lift: number,
  rgb: RGB,
  segs = 20
): void {
  const cx = side * (sampleFuseRx(stations, zCenter, yCenter) + lift);
  const cIdx = gb.pushVert(cx, yCenter, zCenter, side, 0, 0, WHITE_UV[0], WHITE_UV[1], rgb);
  for (let i = 0; i <= segs; i++) {
    const th = (i / segs) * Math.PI * 2;
    const vz = zCenter + Math.cos(th) * radius;
    const vy = yCenter + Math.sin(th) * radius;
    const vx = side * (sampleFuseRx(stations, vz, vy) + lift);
    gb.pushVert(vx, vy, vz, side, 0, 0, WHITE_UV[0], WHITE_UV[1], rgb);
  }
  for (let i = 0; i < segs; i++) {
    if (side > 0) gb.pushTri(cIdx, cIdx + 2 + i, cIdx + 1 + i);
    else gb.pushTri(cIdx, cIdx + 1 + i, cIdx + 2 + i);
  }
}

function addFuselageStar(
  gb: GeomBuilder,
  stations: readonly TubeStation[],
  side: number,
  zCenter: number,
  yCenter: number,
  outerR: number,
  innerR: number,
  lift: number,
  rgb: RGB
): void {
  const cx = side * (sampleFuseRx(stations, zCenter, yCenter) + lift);
  const cIdx = gb.pushVert(cx, yCenter, zCenter, side, 0, 0, WHITE_UV[0], WHITE_UV[1], rgb);
  for (let i = 0; i <= 10; i++) {
    const ang = Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? outerR : innerR;
    const vz = zCenter + Math.cos(ang) * rad;
    const vy = yCenter + Math.sin(ang) * rad;
    const vx = side * (sampleFuseRx(stations, vz, vy) + lift);
    gb.pushVert(vx, vy, vz, side, 0, 0, WHITE_UV[0], WHITE_UV[1], rgb);
  }
  for (let i = 0; i < 10; i++) {
    if (side > 0) gb.pushTri(cIdx, cIdx + 2 + i, cIdx + 1 + i);
    else gb.pushTri(cIdx, cIdx + 1 + i, cIdx + 2 + i);
  }
}

function addPropBlade(
  gb: GeomBuilder,
  angleZ: number,
  radius: number,
  bladeColor: RGB,
  tipColor: RGB
): void {
  const ca = Math.cos(angleZ);
  const sa = Math.sin(angleZ);
  const slices = [
    { r: 0.22, w: 0.12, pitch: 0.62, t: 0.05 },
    { r: 0.52, w: 0.22, pitch: 0.44, t: 0.04 },
    { r: 0.92, w: 0.26, pitch: 0.28, t: 0.032 },
    { r: 1.24, w: 0.22, pitch: 0.2, t: 0.025 },
    { r: radius, w: 0.09, pitch: 0.16, t: 0.015 },
  ];
  const startVert = gb.vertCount;
  const startIdx = gb.idx.length;
  const ring = 8;

  for (let si = 0; si < slices.length; si++) {
    const s = slices[si];
    const cp = Math.cos(s.pitch);
    const sp = Math.sin(s.pitch);
    const rgb = s.r >= radius * 0.84 ? tipColor : bladeColor;
    for (let ri = 0; ri < ring; ri++) {
      const th = (ri / ring) * Math.PI * 2;
      const lx = Math.cos(th) * s.w * 0.5;
      const lz = Math.sin(th) * s.t * 0.5;
      const rx = lx * cp - lz * sp;
      const rz = lx * sp + lz * cp;
      const ry = s.r;
      gb.pushVert(rx * ca - ry * sa, rx * sa + ry * ca, rz, 0, 0, -1, 0.5, s.r / radius, rgb);
    }
  }
  for (let si = 0; si < slices.length - 1; si++) {
    const rMid = 0.5 * (slices[si].r + slices[si + 1].r);
    const cx = -rMid * sa;
    const cy = rMid * ca;
    for (let ri = 0; ri < ring; ri++) {
      const rn = (ri + 1) % ring;
      const a = startVert + si * ring + ri;
      const b = startVert + si * ring + rn;
      const c = a + ring;
      const d = b + ring;
      gb.ensureOutwardTri(a, b, c, cx, cy, 0);
      gb.ensureOutwardTri(b, d, c, cx, cy, 0);
    }
  }
  const last = slices.length - 1;
  const tipBase = startVert + last * ring;
  const tx = -slices[last].r * sa;
  const ty = slices[last].r * ca;
  const tc = gb.pushVert(tx, ty, 0, -sa, ca, 0, 0.5, 1.0, tipColor);
  for (let ri = 0; ri < ring; ri++) {
    const rn = (ri + 1) % ring;
    gb.ensureOutwardTri(tc, tipBase + ri, tipBase + rn, tx * 0.8, ty * 0.8, 0);
  }
  gb.computeSmoothNormals(startVert, startIdx);
}

interface AircraftTextureSet {
  albedo: THREE.CanvasTexture;
  bump: THREE.CanvasTexture;
  propBlur: THREE.CanvasTexture;
}

type SeamPainter = (x1: number, y1: number, x2: number, y2: number, alpha?: number) => void;

/** Paint a variant livery into the existing 512px UV atlas (same layout as the F4F baseline). */
function paintVariantLivery(
  c: CanvasRenderingContext2D,
  b: CanvasRenderingContext2D,
  livery: AircraftLivery,
  drawSeam: SeamPainter
): void {
  const fg = c.createLinearGradient(0, 10, 0, 225);
  for (const [stop, hex] of livery.fuseStops) fg.addColorStop(stop, hex);
  c.fillStyle = fg;
  c.fillRect(0, 0, 468, 240);

  if (livery.antiGlare) {
    c.fillStyle = livery.antiGlare;
    c.fillRect(0, 0, 118, 74); // nose anti-glare panel
  }
  if (livery.idStripe) {
    c.fillStyle = livery.idStripe;
    c.fillRect(352, 0, 26, 240);
  }

  const soot = c.createLinearGradient(86, 0, 236, 0);
  soot.addColorStop(0, 'rgba(30,24,20,0.45)');
  soot.addColorStop(1, 'rgba(30,24,20,0)');
  c.fillStyle = soot;
  c.fillRect(86, 86, 155, 38);

  const wg = c.createLinearGradient(0, 245, 0, 378);
  for (const [stop, hex] of livery.wingStops) wg.addColorStop(stop, hex);
  c.fillStyle = wg;
  c.fillRect(0, 245, 468, 133);
  if (livery.wingStripe) {
    c.fillStyle = livery.wingStripe;
    for (const wx of [116, 148, 180]) c.fillRect(wx, 245, 12, 133);
  }
  c.fillStyle = 'rgba(195,220,245,0.08)';
  c.fillRect(10, 272, 444, 14);

  c.fillStyle = livery.belly;
  c.fillRect(0, 382, 468, 130);
  c.fillStyle = livery.bellyShade;
  c.fillRect(0, 382, 468, 14);

  for (const sx of [60, 108, 158, 210, 266, 322, 378, 422]) drawSeam(sx, 8, sx, 232, 0.24);
  for (const sy of [55, 112, 168]) drawSeam(0, sy, 464, sy, 0.14);
  for (const wx of [62, 132, 204, 276, 348, 404]) {
    drawSeam(wx, 248, wx, 376, 0.22);
    drawSeam(wx, 384, wx, 508, 0.18);
  }
  drawSeam(0, 344, 464, 344, 0.3);
  drawSeam(0, 476, 464, 476, 0.24);

  for (let i = 0; i < 6; i++) {
    c.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.045)';
    c.fillRect(60 + i * 56, 0, 50, 236);
  }
  // Keep the bump atlas in sync so panel seams read on both variants.
  b.strokeStyle = '#383838';
  b.lineWidth = 1.4;
  b.strokeRect(350, 4, 30, 232);
}

function buildAircraftTextures(kind: PlayerAircraftId | 'zero'): AircraftTextureSet {
  const S = 512;
  const colC = document.createElement('canvas');
  colC.width = colC.height = S;
  const bmpC = document.createElement('canvas');
  bmpC.width = bmpC.height = S;
  const c = colC.getContext('2d')!;
  const b = bmpC.getContext('2d')!;

  b.fillStyle = '#808080';
  b.fillRect(0, 0, S, S);

  const drawSeam = (x1: number, y1: number, x2: number, y2: number, alpha = 0.25): void => {
    c.strokeStyle = `rgba(8,16,28,${alpha})`;
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.stroke();
    b.strokeStyle = '#383838';
    b.lineWidth = 2.0;
    b.beginPath();
    b.moveTo(x1, y1);
    b.lineTo(x2, y2);
    b.stroke();
  };

  if (kind === 'f4f') {
    const fg = c.createLinearGradient(0, 10, 0, 225);
    fg.addColorStop(0.0, '#dce5ee');
    fg.addColorStop(0.28, '#cbd7e4');
    fg.addColorStop(0.42, '#4c79a4');
    fg.addColorStop(0.68, '#295079');
    fg.addColorStop(0.84, '#1b385c');
    fg.addColorStop(1.0, '#142a48');
    c.fillStyle = fg;
    c.fillRect(0, 0, 468, 240);

    c.fillStyle = 'rgba(12,24,40,0.42)';
    c.fillRect(0, 115, 68, 125);

    const soot = c.createLinearGradient(86, 0, 236, 0);
    soot.addColorStop(0, 'rgba(30,24,20,0.45)');
    soot.addColorStop(1, 'rgba(30,24,20,0)');
    c.fillStyle = soot;
    c.fillRect(86, 86, 155, 38);

    const wg = c.createLinearGradient(0, 245, 0, 378);
    wg.addColorStop(0, '#173253');
    wg.addColorStop(0.5, '#1f4169');
    wg.addColorStop(1, '#264f7d');
    c.fillStyle = wg;
    c.fillRect(0, 245, 468, 133);
    c.fillStyle = 'rgba(195,220,245,0.08)';
    c.fillRect(10, 272, 444, 14);
    c.fillStyle = 'rgba(195,212,226,0.22)';
    for (let i = 0; i < 18; i++) {
      c.fillRect(18 + i * 5.5, 290 + (i % 5) * 14, 3, 2);
    }

    c.fillStyle = '#dde6ef';
    c.fillRect(0, 382, 468, 130);
    c.fillStyle = 'rgba(40,68,98,0.12)';
    c.fillRect(0, 382, 468, 14);

    for (const sx of [60, 108, 158, 210, 266, 322, 378, 422]) drawSeam(sx, 8, sx, 232, 0.24);
    for (const sy of [55, 112, 168]) drawSeam(0, sy, 464, sy, 0.14);
    for (const wx of [62, 132, 204, 276, 348, 404]) {
      drawSeam(wx, 248, wx, 376, 0.22);
      drawSeam(wx, 384, wx, 508, 0.18);
    }
    drawSeam(0, 344, 464, 344, 0.3);
    drawSeam(0, 476, 464, 476, 0.24);

    for (let i = 0; i < 6; i++) {
      c.fillStyle = i % 2 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.045)';
      c.fillRect(60 + i * 56, 0, 50, 236);
    }
  } else if (kind === 'zero') {
    const fg = c.createLinearGradient(0, 10, 0, 225);
    fg.addColorStop(0.0, '#c6cec2');
    fg.addColorStop(0.32, '#b3bcaf');
    fg.addColorStop(0.46, '#354f3c');
    fg.addColorStop(0.68, '#283f30');
    fg.addColorStop(1.0, '#1e3024');
    c.fillStyle = fg;
    c.fillRect(0, 0, 468, 240);

    // Classic red tail command stripe scaled to uMax = 0.90
    c.fillStyle = '#b4221e';
    c.fillRect(328, 92, 26, 145);

    c.fillStyle = '#253c2e';
    c.fillRect(0, 245, 468, 133);
    c.fillStyle = '#e69f1a';
    c.fillRect(0, 245, 265, 20);
    c.fillStyle = 'rgba(18,28,22,0.16)';
    c.fillRect(0, 344, 468, 34);

    c.fillStyle = '#c4ccc0';
    c.fillRect(0, 382, 468, 130);
    c.fillStyle = '#e69f1a';
    c.fillRect(0, 382, 265, 16);

    const soot = c.createLinearGradient(84, 0, 218, 0);
    soot.addColorStop(0, 'rgba(26,22,18,0.44)');
    soot.addColorStop(1, 'rgba(26,22,18,0)');
    c.fillStyle = soot;
    c.fillRect(84, 88, 138, 32);

    for (const sx of [56, 104, 152, 202, 258, 314, 372, 420]) drawSeam(sx, 8, sx, 232, 0.24);
    for (const sy of [58, 118, 174]) drawSeam(0, sy, 464, sy, 0.14);
    for (const wx of [62, 134, 206, 278, 350, 404]) {
      drawSeam(wx, 248, wx, 376, 0.22);
      drawSeam(wx, 384, wx, 508, 0.18);
    }
    drawSeam(0, 342, 464, 342, 0.28);
    drawSeam(0, 474, 464, 474, 0.22);
  } else {
    // Variant liveries (F4U / F6F): same UV layout and seam grid as the baseline F4F,
    // only the paint stops / recognition bands differ. No extra texture or Draw Call.
    paintVariantLivery(c, b, AIRCRAFT_PRESETS[kind].livery, drawSeam);
  }

  b.fillStyle = '#5e5e5e';
  for (let x = 20; x < 458; x += 26) {
    for (let y = 24; y < 500; y += 22) b.fillRect(x, y, 2, 2);
  }

  // Dedicated pure-white / flat-bump swatch strip for vertex-colored solid sub-parts
  c.fillStyle = '#ffffff';
  c.fillRect(468, 0, 44, S);
  b.fillStyle = '#808080';
  b.fillRect(468, 0, 44, S);

  const albedo = new THREE.CanvasTexture(colC);
  albedo.flipY = false;
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.ClampToEdgeWrapping;
  albedo.wrapT = THREE.ClampToEdgeWrapping;

  const bump = new THREE.CanvasTexture(bmpC);
  bump.flipY = false;
  bump.wrapS = THREE.ClampToEdgeWrapping;
  bump.wrapT = THREE.ClampToEdgeWrapping;

  const blurC = document.createElement('canvas');
  blurC.width = blurC.height = 256;
  const pctx = blurC.getContext('2d')!;
  const tipHex = kind === 'zero' ? 'rgba(220,56,42,0.30)' : AIRCRAFT_PRESETS[kind].livery.propTip;
  const g = pctx.createRadialGradient(128, 128, 20, 128, 128, 128);
  g.addColorStop(0.0, 'rgba(30,36,42,0.0)');
  g.addColorStop(0.24, 'rgba(20,26,32,0.12)');
  g.addColorStop(0.76, 'rgba(32,38,44,0.14)');
  g.addColorStop(0.86, tipHex);
  g.addColorStop(0.95, tipHex);
  g.addColorStop(1.0, 'rgba(255,212,64,0.0)');
  pctx.fillStyle = g;
  pctx.beginPath();
  pctx.arc(128, 128, 125, 0, Math.PI * 2);
  pctx.fill();
  pctx.save();
  pctx.translate(128, 128);
  for (let i = 0; i < 3; i++) {
    pctx.rotate((Math.PI * 2) / 3);
    pctx.strokeStyle = 'rgba(230,242,255,0.22)';
    pctx.lineWidth = 3;
    pctx.beginPath();
    pctx.arc(0, 0, 87, -0.35, 0.35);
    pctx.stroke();
  }
  pctx.restore();

  const propBlur = new THREE.CanvasTexture(blurC);
  propBlur.flipY = false;
  propBlur.colorSpace = THREE.SRGBColorSpace;

  return { albedo, bump, propBlur };
}

function makePropBlurDisc(radius: number, map: THREE.Texture): THREE.Mesh {
  const mat = new THREE.MeshBasicMaterial({
    map,
    transparent: true,
    opacity: 0.84,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.CircleGeometry(radius, 28), mat);
  mesh.position.z = 0.01;
  mesh.renderOrder = 3;
  return mesh;
}

/**
 * Remodeled F4F-4 Wildcat player aircraft facing -Z (Visual Batch B1).
 * Merges static airframe parts into 1 textured+vertex-colored Draw Call while keeping
 * animated ailerons, elevator, striped rudder, glass canopy, and propeller active.
 */
export function createPlayerAircraftRig(variant: PlayerAircraftId = 'f4f'): AircraftRig {
  const root = new THREE.Group();
  const livery = AIRCRAFT_PRESETS[variant].livery;
  const tex = buildAircraftTextures(variant);

  const airframeMat = new THREE.MeshStandardMaterial({
    map: tex.albedo,
    bumpMap: tex.bump,
    bumpScale: 1.4,
    vertexColors: true,
    roughness: 0.5,
    metalness: 0.24,
    envMapIntensity: 0.95,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: livery.glassHex,
    roughness: 0.08,
    metalness: 0.18,
    envMapIntensity: 1.65,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
  });
  const propMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.32,
    metalness: 0.45,
    envMapIntensity: 1.0,
  });

  const asRGB = (v: LiveryRGB): RGB => [v[0], v[1], v[2]];
  const metalCol: RGB = [0.22, 0.25, 0.29];
  const frameCol: RGB = asRGB(livery.frameRgb);
  const pilotCol: RGB = [0.28, 0.2, 0.13];
  const rocketCol: RGB = [0.85, 0.88, 0.84];
  const whiteStripeCol: RGB = asRGB(livery.whiteStripeRgb);
  const redStripeCol: RGB = asRGB(livery.redStripeRgb);
  const roundelNavyCol: RGB = asRGB(livery.roundelRgb);
  const roundelWhiteCol: RGB = [0.95, 0.97, 0.99];

  const body = new GeomBuilder();
  const glass = new GeomBuilder();
  const aileronL = new GeomBuilder();
  const aileronR = new GeomBuilder();
  const elevator = new GeomBuilder();
  const rudder = new GeomBuilder();
  const prop = new GeomBuilder();

  // 1. Barrel-chested fuselage tapering to knife-edge tail post
  const fuseStations: TubeStation[] = [
    { z: -2.56 - livery.noseExtend, rx: 0.56, topY: 0.56, botY: -0.56, n: 2.0 },
    { z: -2.44 - livery.noseExtend * 0.5, rx: 0.72, topY: 0.72, botY: -0.72, n: 2.0 },
    { z: -2.1, rx: 0.79, topY: 0.78, botY: -0.8, n: 2.1 },
    { z: -1.55, rx: 0.78, topY: 0.76, botY: -0.83, n: 2.15 },
    { z: -0.92, rx: 0.74, topY: 0.72, botY: -0.82, n: 2.15 },
    { z: -0.15, rx: 0.7, topY: 0.65, botY: -0.79, n: 2.1 },
    { z: 0.75, rx: 0.64, topY: 0.7, botY: -0.71, n: 2.05 },
    { z: 1.65, rx: 0.52, topY: 0.6, botY: -0.56, n: 2.0 },
    { z: 2.55, rx: 0.36, topY: 0.46, botY: -0.37, n: 1.95 },
    { z: 3.45, rx: 0.2, topY: 0.34, botY: -0.22, n: 1.9 },
    { z: 4.08, rx: 0.08, topY: 0.26, botY: -0.12, n: 1.85 },
    { z: 4.24, rx: 0.03, topY: 0.22, botY: -0.06, n: 1.8 },
  ];
  addLoftedTube(body, fuseStations, 28, { capEnd: true });
  addLoftedTube(
    body,
    [
      { z: -2.56 - livery.noseExtend, rx: 0.56, topY: 0.56, botY: -0.56, n: 2.0 },
      { z: -2.35, rx: 0.48, topY: 0.48, botY: -0.48, n: 2.0 },
      { z: -2.18, rx: 0.48, topY: 0.48, botY: -0.48, n: 2.0 },
    ],
    20,
    { insideOut: true, capEnd: true, solidColor: metalCol }
  );
  addLoftedTube(
    body,
    [
      { z: 1.45, rx: 0.14, topY: 0.6, botY: 0.42, n: 1.8 },
      { z: 2.25, rx: 0.12, topY: 0.72, botY: 0.38, n: 1.8 },
      { z: 2.95, rx: 0.11, topY: 0.9, botY: 0.26, n: 1.8 },
    ],
    12,
    { capStart: true, capEnd: true }
  );

  // Twin Wasp radial engine detail + chin scoop + exhaust + wheel wells + mast + pitot
  addLatheZ(body, [[0.01, -2.52], [0.22, -2.48], [0.26, -2.28], [0.01, -2.26]], 14, [0, 0, 0], metalCol);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    addBox(body, Math.cos(a) * 0.39, Math.sin(a) * 0.39, -2.36, 0.16, 0.3, 0.18, metalCol, 0, 0, a - Math.PI / 2);
  }
  addBox(body, 0, -0.78, -2.02, 0.34, 0.16, 0.52, metalCol);
  for (const sx of [-0.68, 0.68]) {
    for (const ez of [-1.72, -1.52]) addBox(body, sx, -0.22, ez, 0.12, 0.08, 0.14, metalCol);
  }
  for (const sx of [-0.34, 0.34]) {
    addLatheZ(body, [[0.01, -0.02], [0.2, -0.02], [0.2, 0.02], [0.01, 0.02]], 14, [sx, -0.69, -0.45], metalCol);
  }
  addBox(body, 0, 1.05, 0.88, 0.045, 0.6, 0.11, frameCol, -0.22, 0, 0);
  addBox(body, -2.65, -0.02, -1.36, 0.032, 0.032, 0.52, metalCol);

  if (livery.thickCowl) {
    // F6F: heavier radial-engine cowl lip + thicker整流罩 shoulder, merged into the airframe.
    addLoftedTube(
      body,
      [
        { z: -2.6, rx: 0.6, topY: 0.62, botY: -0.62, n: 2.0 },
        { z: -2.38, rx: 0.82, topY: 0.82, botY: -0.84, n: 2.1 },
        { z: -2.22, rx: 0.81, topY: 0.8, botY: -0.84, n: 2.1 },
      ],
      24,
      { solidColor: [0.19, 0.24, 0.29] }
    );
  }

  // 2. Main airfoil wings, wing guns, 6x HVAR rockets & conformed 3D US Star roundels
  const wingCfg: WingConfig = {
    rootPos: [0.52, -0.02, -1.28],
    span: 4.38,
    rootChord: 2.18 * livery.wingChordMul,
    tipChord: 1.24 * livery.wingChordMul,
    sweep: 0.36,
    dihedralDeg: 5.5,
    thickness: 0.145 * livery.wingThicknessMul,
    camber: 0.026,
    tipStart: 0.82,
    twistTipDeg: -2.0,
  };
  for (const side of [1, -1]) {
    addAirfoilSurface(body, {
      ...wingCfg,
      side,
      rootPos: [side * 0.52, -0.02, -1.28],
    });
    for (const gx of [1.85, 2.28]) {
      const gy = 0.04 + (gx - 0.52) * Math.tan(5.5 * DEG2RAD);
      addLatheZ(body, [[0.035, -1.5], [0.035, -0.9], [0.01, -0.9]], 8, [side * gx, gy, 0], metalCol);
    }
    for (const rx of [1.95, 2.65, 3.35]) {
      const ry = -0.26 + (rx - 0.52) * Math.tan(5.5 * DEG2RAD);
      addBox(body, side * rx, ry + 0.14, -0.45, 0.05, 0.14, 0.65, metalCol);
      addLatheZ(body, [[0.01, -1.28], [0.085, -1.05], [0.085, -0.02], [0.055, 0.08], [0.01, 0.1]], 10, [side * rx, ry, 0], rocketCol);
      addBox(body, side * rx, ry, 0.01, 0.24, 0.02, 0.18, metalCol);
      addBox(body, side * rx, ry, 0.01, 0.02, 0.24, 0.18, metalCol);
    }

    addWingRoundel(body, wingCfg, side, 3.12, -0.26, 0.61, true, 0.014, roundelWhiteCol);
    addWingRoundel(body, wingCfg, side, 3.12, -0.26, 0.56, true, 0.02, roundelNavyCol);
    addWingStar(body, wingCfg, side, 3.12, -0.26, 0.45, 0.175, true, 0.026, roundelWhiteCol);

    addWingRoundel(body, wingCfg, side, 3.12, -0.26, 0.56, false, 0.014, roundelWhiteCol);
    addWingRoundel(body, wingCfg, side, 3.12, -0.26, 0.51, false, 0.02, roundelNavyCol);
    addWingStar(body, wingCfg, side, 3.12, -0.26, 0.41, 0.16, false, 0.026, roundelWhiteCol);

    addFuselageRoundel(body, fuseStations, side, 2.05, 0.04, 0.34, 0.016, roundelWhiteCol);
    addFuselageRoundel(body, fuseStations, side, 2.05, 0.04, 0.31, 0.022, roundelNavyCol);
    addFuselageStar(body, fuseStations, side, 2.05, 0.04, 0.25, 0.098, 0.028, roundelWhiteCol);

    if (livery.whiteWingStripes) {
      // F4U: high-contrast white wing identification stripes, merged into the airframe.
      for (const wx of [1.05, 1.38, 1.71]) {
        const s = Math.max(0, Math.min(1, (wx - Math.abs(wingCfg.rootPos[0])) / wingCfg.span));
        const chord = wingCfg.rootChord + (wingCfg.tipChord - wingCfg.rootChord) * s;
        const zLE = wingCfg.rootPos[2] + wingCfg.sweep * s;
        const zMid = zLE + chord * 0.48;
        const info = sampleWingY(wingCfg, wx, zMid);
        addBox(body, side * wx, info.top + 0.04, zMid, 0.13, 0.05, chord * 0.72, whiteStripeCol);
      }
    }

    // Horizontal stabilizer
    addAirfoilSurface(body, {
      side,
      rootPos: [side * 0.12, 0.16, 3.05],
      span: 1.88,
      rootChord: 0.92,
      tipChord: 0.52,
      sweep: 0.26,
      dihedralDeg: 2.0,
      thickness: 0.11,
      camber: 0.0,
      tipStart: 0.8,
      twistTipDeg: 0,
      spanSlices: [0, 0.4, 0.8, 0.94, 1.0],
      uvBandUpper: [0.58, 0.72],
      uvBandLower: [0.85, 0.98],
    });
  }

  // Vertical tail fin & tailwheel
  addAirfoilSurface(body, {
    vertical: true,
    rootPos: [0, 0.22, 2.86],
    span: 1.54,
    rootChord: 1.2,
    tipChord: 0.62,
    sweep: 0.42,
    dihedralDeg: 0,
    thickness: 0.11,
    camber: 0.0,
    tipStart: 0.78,
    twistTipDeg: 0,
    spanSlices: [0, 0.35, 0.72, 0.88, 0.96, 1.0],
    uvBandUpper: [0.58, 0.72],
    uvBandLower: [0.58, 0.72],
  });
  addBox(body, 0, -0.34, 3.68, 0.045, 0.36, 0.055, metalCol, 0.38, 0, 0);
  addLatheZ(body, [[0.01, -0.055], [0.12, -0.055], [0.12, 0.055], [0.01, 0.055]], 12, [0, -0.49, 3.78], metalCol);

  // Canopy frames & pilot interior (merged into airframe)
  const canopyFrameArches: readonly [number, number, number][] = [
    [-0.78, 0.372, 1.095],
    [-0.46, 0.385, 1.155],
    [-0.08, 0.388, 1.162],
    [0.34, 0.362, 1.105],
  ];
  for (const [fz, frx, ftop] of canopyFrameArches) {
    addLoftedTube(
      body,
      [
        { z: fz - 0.035, rx: frx, topY: ftop, botY: 0.62, n: 2.2 },
        { z: fz + 0.035, rx: frx, topY: ftop, botY: 0.62, n: 2.2 },
      ],
      18,
      { solidColor: frameCol }
    );
  }
  addBox(body, 0, 0.72, -0.18, 0.42, 0.26, 0.28, pilotCol);
  addLatheZ(body, [[0.01, -0.15], [0.15, -0.08], [0.16, 0.06], [0.12, 0.14], [0.01, 0.15]], 12, [0, 0.92, -0.18], pilotCol);
  addBox(body, 0, 0.82, 0.14, 0.32, 0.4, 0.07, metalCol);

  const airframeMesh = new THREE.Mesh(body.toBufferGeometry(true), airframeMat);
  root.add(airframeMesh);

  // 3. Movable control surfaces built in hinge-local coordinates
  addAirfoilSurface(aileronR, {
    side: 1,
    rootPos: [2.55, 0.175, 0.44],
    span: 1.72,
    rootChord: 0.28,
    tipChord: 0.19,
    sweep: -0.17,
    dihedralDeg: 5.5,
    thickness: 0.11,
    camber: 0.01,
    tipStart: 0.92,
    twistTipDeg: 0,
    spanSlices: [0, 0.5, 1.0],
    uvBandUpper: [0.58, 0.72],
    uvBandLower: [0.85, 0.98],
  });
  aileronR.translateRange(0, -3.3, -0.24, -0.36);
  const aileronRMesh = new THREE.Mesh(aileronR.toBufferGeometry(true), airframeMat);
  aileronRMesh.position.set(3.3, 0.24, 0.36);
  root.add(aileronRMesh);

  addAirfoilSurface(aileronL, {
    side: -1,
    rootPos: [-2.55, 0.175, 0.44],
    span: 1.72,
    rootChord: 0.28,
    tipChord: 0.19,
    sweep: -0.17,
    dihedralDeg: 5.5,
    thickness: 0.11,
    camber: 0.01,
    tipStart: 0.92,
    twistTipDeg: 0,
    spanSlices: [0, 0.5, 1.0],
    uvBandUpper: [0.58, 0.72],
    uvBandLower: [0.85, 0.98],
  });
  aileronL.translateRange(0, 3.3, -0.24, -0.36);
  const aileronLMesh = new THREE.Mesh(aileronL.toBufferGeometry(true), airframeMat);
  aileronLMesh.position.set(-3.3, 0.24, 0.36);
  root.add(aileronLMesh);

  for (const side of [1, -1]) {
    addAirfoilSurface(elevator, {
      side,
      rootPos: [side * 0.12, 0.16, 3.74],
      span: 1.66,
      rootChord: 0.28,
      tipChord: 0.18,
      sweep: -0.05,
      dihedralDeg: 2.0,
      thickness: 0.1,
      camber: 0.0,
      tipStart: 0.9,
      twistTipDeg: 0,
      spanSlices: [0, 0.5, 1.0],
      uvBandUpper: [0.58, 0.72],
      uvBandLower: [0.85, 0.98],
    });
  }
  elevator.translateRange(0, 0, -0.16, -3.74);
  const elevatorMesh = new THREE.Mesh(elevator.toBufferGeometry(true), airframeMat);
  elevatorMesh.position.set(0, 0.16, 3.74);
  root.add(elevatorMesh);

  addAirfoilSurface(rudder, {
    vertical: true,
    rootPos: [0, 0.12, 3.86],
    span: 1.58,
    rootChord: 0.44,
    tipChord: 0.26,
    sweep: 0.12,
    dihedralDeg: 0,
    thickness: 0.095,
    camber: 0.0,
    tipStart: 0.84,
    twistTipDeg: 0,
    spanSlices: [0, 0.45, 0.84, 1.0],
    uvBandUpper: [0.58, 0.72],
    uvBandLower: [0.58, 0.72],
  });
  for (let i = 0; i < 5; i++) {
    const frac = i / 4;
    addBox(
      rudder,
      0,
      0.34 + i * 0.25,
      4.02 + frac * 0.09,
      0.068,
      0.23,
      0.32 - frac * 0.07,
      i % 2 === 0 ? redStripeCol : whiteStripeCol
    );
  }
  rudder.translateRange(0, 0, -0.8, -3.86);
  const rudderMesh = new THREE.Mesh(rudder.toBufferGeometry(true), airframeMat);
  rudderMesh.position.set(0, 0.8, 3.86);
  root.add(rudderMesh);

  // 4. Transparent greenhouse canopy glass
  addLoftedTube(
    glass,
    [
      { z: -1.04, rx: 0.32, topY: 0.82, botY: 0.62, n: 2.2 },
      { z: -0.78, rx: 0.36, topY: 1.08, botY: 0.62, n: 2.2 },
      { z: -0.22, rx: 0.38, topY: 1.15, botY: 0.61, n: 2.2 },
      { z: 0.34, rx: 0.35, topY: 1.09, botY: 0.61, n: 2.2 },
      { z: 0.86, rx: 0.24, topY: 0.86, botY: 0.64, n: 2.1 },
    ],
    20,
    { capStart: true, capEnd: true }
  );
  const glassMesh = new THREE.Mesh(glass.toBufferGeometry(false), glassMat);
  glassMesh.renderOrder = 2;
  root.add(glassMesh);

  // 5. Spinning 3-blade Hamilton Standard propeller + spinner + blur disc
  const propeller = new THREE.Group();
  propeller.position.set(0, 0, -2.74);
  addLatheZ(
    prop,
    [[0.01, -0.4], [0.12, -0.24], [0.24, -0.02], [0.28, 0.18], [0.01, 0.2]],
    16,
    [0, 0, 0],
    [0.84, 0.88, 0.92]
  );
  for (let i = 0; i < 3; i++) {
    addPropBlade(prop, (i * Math.PI * 2) / 3, 1.48, [0.13, 0.14, 0.16], [0.95, 0.8, 0.15]);
  }
  propeller.add(new THREE.Mesh(prop.toBufferGeometry(true), propMat));
  propeller.add(makePropBlurDisc(1.5, tex.propBlur));
  root.add(propeller);

  // 6. Twin muzzle flashes aligned to remodeled wing guns
  const flashMat = new THREE.MeshBasicMaterial({
    color: 0xffd27a,
    transparent: true,
    opacity: 0.9,
    depthWrite: false,
  });
  const flashGeo = new THREE.ConeGeometry(0.24, 1.15, 7);
  const muzzles: THREE.Vector3[] = [];
  const muzzleFlashes: THREE.Mesh[] = [];
  for (const mx of [-2.06, 2.06]) {
    const flash = new THREE.Mesh(flashGeo, flashMat);
    flash.rotation.x = -Math.PI / 2;
    flash.position.set(mx, 0.19, -2.08);
    flash.visible = false;
    root.add(flash);
    muzzleFlashes.push(flash);
    muzzles.push(new THREE.Vector3(mx, 0.19, -1.62));
  }

  // 7. Wingtip vapor trails (hidden when idle for zero extra Draw Calls)
  const wingtips = [new THREE.Vector3(-4.88, 0.4, -0.1), new THREE.Vector3(4.88, 0.4, -0.1)];
  const trailMeshes: THREE.Mesh[] = [];
  const trailGeo = new THREE.PlaneGeometry(0.28, 12);
  for (const tip of wingtips) {
    const trailMat = new THREE.MeshBasicMaterial({
      color: 0xeef6ff,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const trail = new THREE.Mesh(trailGeo, trailMat);
    trail.rotation.x = Math.PI / 2;
    trail.position.set(tip.x, tip.y, tip.z + 6.0);
    trail.visible = false;
    root.add(trail);
    trailMeshes.push(trail);
  }

  return {
    root,
    propeller,
    muzzles,
    wingtips,
    muzzleFlashes,
    trailMeshes,
    controlSurfaces: {
      aileronL: aileronLMesh,
      aileronR: aileronRMesh,
      elevator: elevatorMesh,
      rudder: rudderMesh,
    },
  };
}

interface SharedZeroAssets {
  bodyGeo: THREE.BufferGeometry;
  glassGeo: THREE.BufferGeometry;
  propGeo: THREE.BufferGeometry;
  blurGeo: THREE.BufferGeometry;
  airframeMat: THREE.MeshStandardMaterial;
  glassMat: THREE.MeshStandardMaterial;
  propMat: THREE.MeshStandardMaterial;
  blurMat: THREE.MeshBasicMaterial;
}

let cachedZeroAssets: SharedZeroAssets | null = null;

function getSharedZeroAssets(): SharedZeroAssets {
  if (cachedZeroAssets) return cachedZeroAssets;

  const tex = buildAircraftTextures('zero');
  const body = new GeomBuilder();
  const glass = new GeomBuilder();
  const prop = new GeomBuilder();

  const cowlCol: RGB = [0.09, 0.12, 0.15];
  const dropTankCol: RGB = [0.76, 0.79, 0.75];
  const metalCol: RGB = [0.22, 0.25, 0.28];
  const frameCol: RGB = [0.16, 0.26, 0.2];
  const pilotCol: RGB = [0.28, 0.19, 0.12];
  const roundelWhiteCol: RGB = [0.95, 0.96, 0.94];
  const roundelRedCol: RGB = [0.78, 0.11, 0.1];

  const fuseStations: TubeStation[] = [
    { z: -2.02, rx: 0.62, topY: 0.58, botY: -0.6, n: 2.0 },
    { z: -1.45, rx: 0.6, topY: 0.56, botY: -0.61, n: 2.0 },
    { z: -0.65, rx: 0.59, topY: 0.55, botY: -0.6, n: 2.0 },
    { z: 0.4, rx: 0.56, topY: 0.53, botY: -0.57, n: 2.0 },
    { z: 1.45, rx: 0.45, topY: 0.44, botY: -0.45, n: 2.0 },
    { z: 2.55, rx: 0.32, topY: 0.34, botY: -0.32, n: 1.95 },
    { z: 3.65, rx: 0.17, topY: 0.24, botY: -0.18, n: 1.9 },
    { z: 4.46, rx: 0.04, topY: 0.14, botY: -0.07, n: 1.85 },
  ];
  addLoftedTube(body, fuseStations, 28, { capEnd: true });

  // Blue-black Mitsubishi cowling, carburettor scoop & Sakae engine
  addLoftedTube(
    body,
    [
      { z: -2.7, rx: 0.47, topY: 0.47, botY: -0.47, n: 2.0 },
      { z: -2.56, rx: 0.61, topY: 0.6, botY: -0.6, n: 2.0 },
      { z: -2.18, rx: 0.63, topY: 0.61, botY: -0.61, n: 2.0 },
      { z: -1.96, rx: 0.62, topY: 0.59, botY: -0.6, n: 2.0 },
    ],
    24,
    { solidColor: cowlCol }
  );
  addLoftedTube(
    body,
    [
      { z: -2.7, rx: 0.47, topY: 0.47, botY: -0.47, n: 2.0 },
      { z: -2.42, rx: 0.39, topY: 0.39, botY: -0.39, n: 2.0 },
    ],
    20,
    { insideOut: true, capEnd: true, solidColor: metalCol }
  );
  addBox(body, 0, 0.61, -2.26, 0.22, 0.12, 0.58, cowlCol);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2;
    addBox(body, Math.cos(a) * 0.31, Math.sin(a) * 0.31, -2.5, 0.13, 0.24, 0.16, metalCol, 0, 0, a - Math.PI / 2);
  }

  // Belly drop tank & pylon
  addLoftedTube(
    body,
    [
      { z: -1.18, rx: 0.04, topY: -0.92, botY: -0.98, n: 2.0 },
      { z: -0.92, rx: 0.24, topY: -0.71, botY: -1.19, n: 2.0 },
      { z: -0.15, rx: 0.28, topY: -0.67, botY: -1.23, n: 2.0 },
      { z: 0.65, rx: 0.22, topY: -0.73, botY: -1.17, n: 2.0 },
      { z: 1.15, rx: 0.04, topY: -0.92, botY: -0.98, n: 2.0 },
    ],
    16,
    { capStart: true, capEnd: true, solidColor: dropTankCol }
  );
  addBox(body, 0, -0.64, -0.15, 0.08, 0.16, 0.85, metalCol);

  // Low-mounted elliptical wings, 20mm cannons, Hinomaru roundels, ailerons & tail
  const zeroWingCfg: WingConfig = {
    rootPos: [0.42, -0.34, -1.22],
    span: 4.98,
    rootChord: 2.22,
    tipChord: 0.92,
    sweep: 0.48,
    dihedralDeg: 6.0,
    thickness: 0.135,
    camber: 0.025,
    tipStart: 0.78,
    twistTipDeg: -2.4,
  };
  for (const side of [1, -1]) {
    addAirfoilSurface(body, {
      ...zeroWingCfg,
      side,
      rootPos: [side * 0.42, -0.34, -1.22],
    });
    const gy = -0.34 + (2.05 - 0.42) * Math.tan(6.0 * DEG2RAD);
    addLatheZ(body, [[0.042, -1.6], [0.042, -0.8], [0.01, -0.8]], 8, [side * 2.05, gy, 0], metalCol);

    addWingRoundel(body, zeroWingCfg, side, 3.45, -0.22, 0.56, true, 0.014, roundelWhiteCol);
    addWingRoundel(body, zeroWingCfg, side, 3.45, -0.22, 0.45, true, 0.022, roundelRedCol);
    addWingRoundel(body, zeroWingCfg, side, 3.45, -0.22, 0.52, false, 0.014, roundelWhiteCol);
    addWingRoundel(body, zeroWingCfg, side, 3.45, -0.22, 0.42, false, 0.022, roundelRedCol);
    addFuselageRoundel(body, fuseStations, side, 1.88, 0.02, 0.3, 0.016, roundelWhiteCol);
    addFuselageRoundel(body, fuseStations, side, 1.88, 0.02, 0.24, 0.024, roundelRedCol);

    // Merged aileron
    addAirfoilSurface(body, {
      side,
      rootPos: [side * 2.75, -0.095, 0.43],
      span: 1.88,
      rootChord: 0.25,
      tipChord: 0.14,
      sweep: -0.26,
      dihedralDeg: 6.0,
      thickness: 0.105,
      camber: 0.01,
      tipStart: 0.9,
      twistTipDeg: 0,
      spanSlices: [0, 0.5, 1.0],
      uvBandUpper: [0.58, 0.72],
      uvBandLower: [0.85, 0.98],
    });

    // Horizontal stabilizer + merged elevator
    addAirfoilSurface(body, {
      side,
      rootPos: [side * 0.1, 0.08, 3.05],
      span: 1.98,
      rootChord: 0.98,
      tipChord: 0.46,
      sweep: 0.34,
      dihedralDeg: 1.5,
      thickness: 0.1,
      camber: 0.0,
      tipStart: 0.78,
      twistTipDeg: 0,
      spanSlices: [0, 0.45, 0.8, 0.94, 1.0],
      uvBandUpper: [0.58, 0.72],
      uvBandLower: [0.85, 0.98],
    });
    addAirfoilSurface(body, {
      side,
      rootPos: [side * 0.1, 0.08, 3.76],
      span: 1.76,
      rootChord: 0.28,
      tipChord: 0.16,
      sweep: -0.08,
      dihedralDeg: 1.5,
      thickness: 0.09,
      camber: 0.0,
      tipStart: 0.9,
      twistTipDeg: 0,
      spanSlices: [0, 0.5, 1.0],
      uvBandUpper: [0.58, 0.72],
      uvBandLower: [0.85, 0.98],
    });
  }

  // Vertical stabilizer & rudder (pure dark green)
  addAirfoilSurface(body, {
    vertical: true,
    rootPos: [0, 0.12, 2.98],
    span: 1.62,
    rootChord: 1.24,
    tipChord: 0.58,
    sweep: 0.52,
    dihedralDeg: 0,
    thickness: 0.1,
    camber: 0.0,
    tipStart: 0.74,
    twistTipDeg: 0,
    spanSlices: [0, 0.38, 0.72, 0.88, 0.96, 1.0],
    uvBandUpper: [0.58, 0.72],
    uvBandLower: [0.58, 0.72],
  });
  addAirfoilSurface(body, {
    vertical: true,
    rootPos: [0, 0.05, 3.96],
    span: 1.65,
    rootChord: 0.42,
    tipChord: 0.24,
    sweep: 0.14,
    dihedralDeg: 0,
    thickness: 0.09,
    camber: 0.0,
    tipStart: 0.82,
    twistTipDeg: 0,
    spanSlices: [0, 0.45, 0.82, 1.0],
    uvBandUpper: [0.58, 0.72],
    uvBandLower: [0.58, 0.72],
  });

  // Long teardrop canopy frames, radio mast & pilot
  for (const [fz, frx, ftop] of [
    [-0.66, 0.322, 0.972],
    [-0.28, 0.332, 1.012],
    [0.12, 0.328, 0.99],
    [0.58, 0.295, 0.89],
  ] as const) {
    addLoftedTube(
      body,
      [
        { z: fz - 0.028, rx: frx, topY: ftop, botY: 0.48, n: 2.2 },
        { z: fz + 0.028, rx: frx, topY: ftop, botY: 0.48, n: 2.2 },
      ],
      16,
      { solidColor: frameCol }
    );
  }
  addBox(body, 0, 0.94, 0.82, 0.04, 0.66, 0.11, frameCol, -0.26, 0, 0);
  addBox(body, 0, 0.62, -0.14, 0.36, 0.24, 0.26, pilotCol);
  addLatheZ(body, [[0.01, -0.14], [0.14, -0.07], [0.15, 0.06], [0.11, 0.13], [0.01, 0.14]], 12, [0, 0.8, -0.14], pilotCol);

  // Teardrop canopy glass
  addLoftedTube(
    glass,
    [
      { z: -0.98, rx: 0.26, topY: 0.68, botY: 0.48, n: 2.2 },
      { z: -0.66, rx: 0.31, topY: 0.96, botY: 0.48, n: 2.2 },
      { z: 0.02, rx: 0.32, topY: 1.0, botY: 0.48, n: 2.2 },
      { z: 0.66, rx: 0.28, topY: 0.86, botY: 0.48, n: 2.1 },
      { z: 1.18, rx: 0.16, topY: 0.62, botY: 0.48, n: 2.0 },
    ],
    20,
    { capStart: true, capEnd: true }
  );

  // Pointed aluminum spinner + 3 pitched blades in propeller-local coords (z = -2.82)
  addLatheZ(
    prop,
    [[0.01, -0.54], [0.1, -0.36], [0.22, -0.08], [0.26, 0.16], [0.01, 0.18]],
    16,
    [0, 0, 0],
    [0.85, 0.88, 0.92]
  );
  for (let i = 0; i < 3; i++) {
    addPropBlade(prop, (i * Math.PI * 2) / 3, 1.44, [0.16, 0.14, 0.13], [0.86, 0.24, 0.2]);
  }

  cachedZeroAssets = {
    bodyGeo: body.toBufferGeometry(true),
    glassGeo: glass.toBufferGeometry(false),
    propGeo: prop.toBufferGeometry(true),
    blurGeo: new THREE.CircleGeometry(1.46, 28),
    airframeMat: new THREE.MeshStandardMaterial({
      map: tex.albedo,
      bumpMap: tex.bump,
      bumpScale: 1.4,
      vertexColors: true,
      roughness: 0.54,
      metalness: 0.2,
      envMapIntensity: 0.95,
    }),
    glassMat: new THREE.MeshStandardMaterial({
      color: 0x94c6e6,
      roughness: 0.08,
      metalness: 0.18,
      envMapIntensity: 1.65,
      transparent: true,
      opacity: 0.58,
      depthWrite: false,
    }),
    propMat: new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.32,
      metalness: 0.45,
      envMapIntensity: 1.0,
    }),
    blurMat: new THREE.MeshBasicMaterial({
      map: tex.propBlur,
      transparent: true,
      opacity: 0.82,
      depthWrite: false,
      side: THREE.DoubleSide,
    }),
  };
  return cachedZeroAssets;
}

/**
 * Remodeled A6M2 Zero enemy aircraft facing -Z (Visual Batch B1).
 * Reuses shared geometries/materials/textures across all enemy instances (~4 DC each).
 */
export function createEnemyAircraftRig(): AircraftRig {
  const shared = getSharedZeroAssets();
  const root = new THREE.Group();

  root.add(new THREE.Mesh(shared.bodyGeo, shared.airframeMat));

  const glassMesh = new THREE.Mesh(shared.glassGeo, shared.glassMat);
  glassMesh.renderOrder = 2;
  root.add(glassMesh);

  const propeller = new THREE.Group();
  propeller.position.set(0, 0, -2.82);
  propeller.add(new THREE.Mesh(shared.propGeo, shared.propMat));
  const blurDisc = new THREE.Mesh(shared.blurGeo, shared.blurMat);
  blurDisc.position.z = 0.01;
  blurDisc.renderOrder = 3;
  propeller.add(blurDisc);
  root.add(propeller);

  return {
    root,
    propeller,
    muzzles: [new THREE.Vector3(-2.05, -0.17, -1.65), new THREE.Vector3(2.05, -0.17, -1.65)],
    wingtips: [new THREE.Vector3(-5.38, 0.18, -0.1), new THREE.Vector3(5.38, 0.18, -0.1)],
  };
}

export type AlliedLiveryKind = 'free' | 'silver' | 'gold_ace' | 'gold_wing';

export interface SharedAlliedVariantAssets {
  bodyGeo: THREE.BufferGeometry;
  propGeo: THREE.BufferGeometry;
  bodyMat: THREE.MeshStandardMaterial;
  propMat: THREE.MeshBasicMaterial;
  propLocalZ: number;
  muzzleOffsets: readonly [THREE.Vector3, THREE.Vector3];
}

const cachedAlliedAssets = new Map<AlliedLiveryKind, SharedAlliedVariantAssets>();

function buildAlliedTextures(kind: AlliedLiveryKind): { albedo: THREE.CanvasTexture; bump: THREE.CanvasTexture; propBlur: THREE.CanvasTexture } {
  const S = 512;
  const colC = document.createElement('canvas');
  colC.width = colC.height = S;
  const bmpC = document.createElement('canvas');
  bmpC.width = bmpC.height = S;
  const c = colC.getContext('2d')!;
  const b = bmpC.getContext('2d')!;

  b.fillStyle = '#808080';
  b.fillRect(0, 0, S, S);

  const drawSeam = (x1: number, y1: number, x2: number, y2: number, alpha = 0.22): void => {
    c.strokeStyle = `rgba(10,18,28,${alpha})`;
    c.lineWidth = 1.6;
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.stroke();
    b.strokeStyle = '#3c3c3c';
    b.lineWidth = 2.0;
    b.beginPath();
    b.moveTo(x1, y1);
    b.lineTo(x2, y2);
    b.stroke();
  };

  if (kind === 'free') {
    // Pacific Navy Escort: cerulean-teal upper, gull-grey belly, cyan-emerald ID band
    const fg = c.createLinearGradient(0, 10, 0, 225);
    fg.addColorStop(0.0, '#e2ebf3');
    fg.addColorStop(0.32, '#d2dfe9');
    fg.addColorStop(0.45, '#2b7aa6');
    fg.addColorStop(0.72, '#1f628e');
    fg.addColorStop(1.0, '#154266');
    c.fillStyle = fg;
    c.fillRect(0, 0, 468, 240);

    c.fillStyle = '#3dd5b0';
    c.fillRect(306, 94, 24, 142);

    const wg = c.createLinearGradient(0, 245, 0, 378);
    wg.addColorStop(0, '#17486d');
    wg.addColorStop(0.55, '#1f628e');
    wg.addColorStop(1, '#2877a4');
    c.fillStyle = wg;
    c.fillRect(0, 245, 468, 133);
    c.fillStyle = '#3dd5b0';
    c.fillRect(28, 245, 22, 133);

    c.fillStyle = '#e2ebf3';
    c.fillRect(0, 382, 468, 130);
  } else if (kind === 'silver') {
    // P-51 Silver Wing: brushed bare-metal aluminum, olive anti-glare strip, invasion stripes
    const fg = c.createLinearGradient(0, 10, 0, 225);
    fg.addColorStop(0.0, '#b8c4d0');
    fg.addColorStop(0.35, '#d5dee8');
    fg.addColorStop(0.72, '#e8eef5');
    fg.addColorStop(1.0, '#bcc9d6');
    c.fillStyle = fg;
    c.fillRect(0, 0, 468, 240);

    // Olive-drab anti-glare spine ahead of canopy
    c.fillStyle = '#48563c';
    c.fillRect(26, 178, 142, 62);

    // Invasion stripes on aft fuselage
    for (let i = 0; i < 5; i++) {
      c.fillStyle = i % 2 === 0 ? '#f4f7fa' : '#161c24';
      c.fillRect(274 + i * 15, 0, 15, 240);
    }

    const wg = c.createLinearGradient(0, 245, 0, 378);
    wg.addColorStop(0, '#c6d1dc');
    wg.addColorStop(0.5, '#e8eef5');
    wg.addColorStop(1, '#c8d3df');
    c.fillStyle = wg;
    c.fillRect(0, 245, 468, 133);
    for (let i = 0; i < 5; i++) {
      c.fillStyle = i % 2 === 0 ? '#f4f7fa' : '#161c24';
      c.fillRect(92 + i * 18, 245, 18, 133);
    }

    c.fillStyle = '#dce4ec';
    c.fillRect(0, 382, 468, 130);
    for (let i = 0; i < 5; i++) {
      c.fillStyle = i % 2 === 0 ? '#f4f7fa' : '#161c24';
      c.fillRect(92 + i * 18, 382, 18, 130);
    }
  } else if (kind === 'gold_ace') {
    // 24K Royal Gold Ace: gleaming gold fuselage/wings, ivory & crimson command bands
    const fg = c.createLinearGradient(0, 10, 0, 225);
    fg.addColorStop(0.0, '#fff2c2');
    fg.addColorStop(0.28, '#f0be4a');
    fg.addColorStop(0.62, '#d99b1e');
    fg.addColorStop(1.0, '#9e6808');
    c.fillStyle = fg;
    c.fillRect(0, 0, 468, 240);

    // Ivory + crimson command stripes
    c.fillStyle = '#fff8e2';
    c.fillRect(280, 0, 44, 240);
    c.fillStyle = '#a81c1c';
    c.fillRect(294, 0, 16, 240);

    const wg = c.createLinearGradient(0, 245, 0, 378);
    wg.addColorStop(0, '#a8700a');
    wg.addColorStop(0.5, '#e8ae2c');
    wg.addColorStop(1, '#ffe27a');
    c.fillStyle = wg;
    c.fillRect(0, 245, 468, 133);
    c.fillStyle = '#fff7dc';
    c.fillRect(36, 245, 22, 133);
    c.fillStyle = '#a81c1c';
    c.fillRect(62, 245, 10, 133);

    c.fillStyle = '#f8e6ad';
    c.fillRect(0, 382, 468, 130);
  } else {
    // Gold Squadron Escort: champagne-ivory & burnished gold wing/spine trim
    const fg = c.createLinearGradient(0, 10, 0, 225);
    fg.addColorStop(0.0, '#fffaf0');
    fg.addColorStop(0.36, '#f6ecd0');
    fg.addColorStop(0.68, '#e3be58');
    fg.addColorStop(1.0, '#c28d1c');
    c.fillStyle = fg;
    c.fillRect(0, 0, 468, 240);

    c.fillStyle = '#dca326';
    c.fillRect(290, 0, 28, 240);

    const wg = c.createLinearGradient(0, 245, 0, 378);
    wg.addColorStop(0, '#cb931e');
    wg.addColorStop(0.45, '#e5b842');
    wg.addColorStop(1, '#f6ecd0');
    c.fillStyle = wg;
    c.fillRect(0, 245, 468, 133);
    c.fillStyle = '#fff6db';
    c.fillRect(32, 245, 24, 133);

    c.fillStyle = '#f6ecd0';
    c.fillRect(0, 382, 468, 130);
  }

  for (const sx of [60, 112, 168, 224, 280, 336, 392]) drawSeam(sx, 8, sx, 232, 0.2);
  for (const sy of [56, 114, 170]) drawSeam(0, sy, 464, sy, 0.13);
  for (const wx of [64, 134, 206, 278, 350, 404]) {
    drawSeam(wx, 248, wx, 376, 0.18);
    drawSeam(wx, 384, wx, 508, 0.14);
  }
  b.fillStyle = '#606060';
  for (let x = 22; x < 458; x += 28) {
    for (let y = 24; y < 500; y += 24) b.fillRect(x, y, 2, 2);
  }

  c.fillStyle = '#ffffff';
  c.fillRect(468, 0, 44, S);
  b.fillStyle = '#808080';
  b.fillRect(468, 0, 44, S);

  const albedo = new THREE.CanvasTexture(colC);
  albedo.flipY = false;
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.ClampToEdgeWrapping;
  albedo.wrapT = THREE.ClampToEdgeWrapping;

  const bump = new THREE.CanvasTexture(bmpC);
  bump.flipY = false;
  bump.wrapS = THREE.ClampToEdgeWrapping;
  bump.wrapT = THREE.ClampToEdgeWrapping;

  const blurC = document.createElement('canvas');
  blurC.width = blurC.height = 256;
  const pctx = blurC.getContext('2d')!;
  const tipRing =
    kind === 'gold_ace'
      ? 'rgba(255,212,72,0.72)'
      : kind === 'gold_wing'
        ? 'rgba(245,204,96,0.58)'
        : kind === 'silver'
          ? 'rgba(130,210,255,0.55)'
          : 'rgba(61,213,176,0.52)';
  const g = pctx.createRadialGradient(128, 128, 16, 128, 128, 128);
  g.addColorStop(0.0, 'rgba(28,34,42,0.0)');
  g.addColorStop(0.24, 'rgba(24,30,38,0.16)');
  g.addColorStop(0.75, 'rgba(32,38,48,0.18)');
  g.addColorStop(0.86, tipRing);
  g.addColorStop(0.95, tipRing);
  g.addColorStop(1.0, 'rgba(255,224,102,0.0)');
  pctx.fillStyle = g;
  pctx.beginPath();
  pctx.arc(128, 128, 125, 0, Math.PI * 2);
  pctx.fill();

  // Crisp rotating blade spokes baked into disc so prop needs only 1 Draw Call
  pctx.save();
  pctx.translate(128, 128);
  const spokeCount = kind === 'silver' ? 4 : 3;
  for (let i = 0; i < spokeCount; i++) {
    pctx.rotate((Math.PI * 2) / spokeCount);
    pctx.fillStyle = 'rgba(22, 26, 32, 0.42)';
    pctx.beginPath();
    pctx.moveTo(-7, 16);
    pctx.lineTo(7, 16);
    pctx.lineTo(11, 108);
    pctx.lineTo(-11, 108);
    pctx.closePath();
    pctx.fill();
    pctx.strokeStyle = 'rgba(235, 245, 255, 0.28)';
    pctx.lineWidth = 2.5;
    pctx.beginPath();
    pctx.arc(0, 0, 88, -0.32, 0.32);
    pctx.stroke();
  }
  pctx.restore();

  const propBlur = new THREE.CanvasTexture(blurC);
  propBlur.flipY = false;
  propBlur.colorSpace = THREE.SRGBColorSpace;

  return { albedo, bump, propBlur };
}

function buildAlliedEscortF4FBody(kind: Exclude<AlliedLiveryKind, 'silver'>): THREE.BufferGeometry {
  const body = new GeomBuilder();
  const metalCol: RGB = [0.22, 0.25, 0.29];
  const frameCol: RGB = kind === 'gold_ace' ? [0.68, 0.44, 0.08] : kind === 'gold_wing' ? [0.56, 0.42, 0.14] : [0.1, 0.28, 0.42];
  const canopyCol: RGB = [0.48, 0.74, 0.94];
  const spinnerCol: RGB =
    kind === 'gold_ace' ? [0.98, 0.84, 0.32] : kind === 'gold_wing' ? [0.92, 0.82, 0.56] : [0.85, 0.9, 0.95];
  const roundelOuterCol: RGB = kind === 'gold_ace' ? [0.98, 0.92, 0.76] : [0.95, 0.97, 0.99];
  const roundelInnerCol: RGB = kind === 'gold_ace' ? [0.7, 0.14, 0.12] : [0.09, 0.24, 0.46];
  const stripeAccentCol: RGB =
    kind === 'gold_ace' ? [0.78, 0.16, 0.14] : kind === 'gold_wing' ? [0.9, 0.68, 0.18] : [0.24, 0.84, 0.69];
  const whiteStripeCol: RGB = [0.95, 0.96, 0.98];

  const fuseStations: TubeStation[] = [
    { z: -2.56, rx: 0.56, topY: 0.56, botY: -0.56, n: 2.0 },
    { z: -2.44, rx: 0.72, topY: 0.72, botY: -0.72, n: 2.0 },
    { z: -2.1, rx: 0.79, topY: 0.78, botY: -0.8, n: 2.1 },
    { z: -1.55, rx: 0.78, topY: 0.76, botY: -0.83, n: 2.15 },
    { z: -0.92, rx: 0.74, topY: 0.72, botY: -0.82, n: 2.15 },
    { z: -0.15, rx: 0.7, topY: 0.65, botY: -0.79, n: 2.1 },
    { z: 0.75, rx: 0.64, topY: 0.7, botY: -0.71, n: 2.05 },
    { z: 1.65, rx: 0.52, topY: 0.6, botY: -0.56, n: 2.0 },
    { z: 2.55, rx: 0.36, topY: 0.46, botY: -0.37, n: 1.95 },
    { z: 3.45, rx: 0.2, topY: 0.34, botY: -0.22, n: 1.9 },
    { z: 4.08, rx: 0.08, topY: 0.26, botY: -0.12, n: 1.85 },
    { z: 4.24, rx: 0.03, topY: 0.22, botY: -0.06, n: 1.8 },
  ];
  addLoftedTube(body, fuseStations, 22, { capEnd: true });
  addLoftedTube(
    body,
    [
      { z: -2.56, rx: 0.56, topY: 0.56, botY: -0.56, n: 2.0 },
      { z: -2.28, rx: 0.46, topY: 0.46, botY: -0.46, n: 2.0 },
    ],
    14,
    { insideOut: true, capEnd: true, solidColor: metalCol }
  );
  // Merged spinner cone & dorsal spine
  addLatheZ(body, [[0.01, -3.14], [0.13, -2.96], [0.25, -2.74], [0.29, -2.52], [0.01, -2.5]], 12, [0, 0, 0], spinnerCol);
  addLoftedTube(
    body,
    [
      { z: 1.45, rx: 0.14, topY: 0.6, botY: 0.42, n: 1.8 },
      { z: 2.25, rx: 0.12, topY: 0.72, botY: 0.38, n: 1.8 },
      { z: 2.95, rx: 0.11, topY: 0.9, botY: 0.26, n: 1.8 },
    ],
    10,
    { capStart: true, capEnd: true }
  );
  addBox(body, 0, -0.78, -2.02, 0.34, 0.16, 0.52, metalCol);
  addBox(body, 0, 1.05, 0.88, 0.045, 0.6, 0.11, frameCol, -0.22, 0, 0);

  const wingCfg: WingConfig = {
    rootPos: [0.52, -0.02, -1.28],
    span: 4.38,
    rootChord: 2.18,
    tipChord: 1.24,
    sweep: 0.36,
    dihedralDeg: 5.5,
    thickness: 0.145,
    camber: 0.026,
    tipStart: 0.82,
    twistTipDeg: -2.0,
  };
  for (const side of [1, -1]) {
    addAirfoilSurface(body, { ...wingCfg, side, rootPos: [side * 0.52, -0.02, -1.28] });
    for (const gx of [1.85, 2.28]) {
      const gy = 0.04 + (gx - 0.52) * Math.tan(5.5 * DEG2RAD);
      addLatheZ(body, [[0.035, -1.5], [0.035, -0.9], [0.01, -0.9]], 6, [side * gx, gy, 0], metalCol);
    }
    addWingRoundel(body, wingCfg, side, 3.12, -0.26, 0.61, true, 0.014, roundelOuterCol, 16);
    addWingRoundel(body, wingCfg, side, 3.12, -0.26, 0.55, true, 0.021, roundelInnerCol, 16);
    addWingStar(body, wingCfg, side, 3.12, -0.26, 0.44, 0.17, true, 0.028, roundelOuterCol);

    addWingRoundel(body, wingCfg, side, 3.12, -0.26, 0.55, false, 0.014, roundelOuterCol, 16);
    addWingRoundel(body, wingCfg, side, 3.12, -0.26, 0.49, false, 0.021, roundelInnerCol, 16);
    addWingStar(body, wingCfg, side, 3.12, -0.26, 0.39, 0.15, false, 0.028, roundelOuterCol);

    addFuselageRoundel(body, fuseStations, side, 2.05, 0.04, 0.34, 0.016, roundelOuterCol, 16);
    addFuselageRoundel(body, fuseStations, side, 2.05, 0.04, 0.3, 0.022, roundelInnerCol, 16);
    addFuselageStar(body, fuseStations, side, 2.05, 0.04, 0.24, 0.095, 0.028, roundelOuterCol);

    // Merged aileron & horizontal stabilizer
    addAirfoilSurface(body, {
      side,
      rootPos: [side * 2.55, 0.175, 0.44],
      span: 1.72,
      rootChord: 0.28,
      tipChord: 0.19,
      sweep: -0.17,
      dihedralDeg: 5.5,
      thickness: 0.11,
      camber: 0.01,
      tipStart: 0.92,
      twistTipDeg: 0,
      spanSlices: [0, 0.5, 1.0],
      uvBandUpper: [0.58, 0.72],
      uvBandLower: [0.85, 0.98],
    });
    addAirfoilSurface(body, {
      side,
      rootPos: [side * 0.12, 0.16, 3.05],
      span: 1.88,
      rootChord: 0.92,
      tipChord: 0.52,
      sweep: 0.26,
      dihedralDeg: 2.0,
      thickness: 0.11,
      camber: 0.0,
      tipStart: 0.8,
      twistTipDeg: 0,
      spanSlices: [0, 0.45, 0.85, 1.0],
      uvBandUpper: [0.58, 0.72],
      uvBandLower: [0.85, 0.98],
    });
  }

  // Vertical stabilizer & merged striped rudder
  addAirfoilSurface(body, {
    vertical: true,
    rootPos: [0, 0.22, 2.86],
    span: 1.54,
    rootChord: 1.2,
    tipChord: 0.62,
    sweep: 0.42,
    dihedralDeg: 0,
    thickness: 0.11,
    camber: 0.0,
    tipStart: 0.78,
    twistTipDeg: 0,
    spanSlices: [0, 0.4, 0.78, 1.0],
    uvBandUpper: [0.58, 0.72],
    uvBandLower: [0.58, 0.72],
  });
  for (let i = 0; i < 5; i++) {
    const frac = i / 4;
    addBox(body, 0, 0.34 + i * 0.25, 4.0 + frac * 0.09, 0.08, 0.23, 0.34 - frac * 0.07, i % 2 === 0 ? stripeAccentCol : whiteStripeCol);
  }

  // Solid glossy sky-blue canopy dome + frames merged into 1 Draw Call
  addLoftedTube(
    body,
    [
      { z: -1.04, rx: 0.32, topY: 0.82, botY: 0.62, n: 2.2 },
      { z: -0.78, rx: 0.36, topY: 1.08, botY: 0.62, n: 2.2 },
      { z: -0.22, rx: 0.38, topY: 1.15, botY: 0.61, n: 2.2 },
      { z: 0.34, rx: 0.35, topY: 1.09, botY: 0.61, n: 2.2 },
      { z: 0.86, rx: 0.24, topY: 0.86, botY: 0.64, n: 2.1 },
    ],
    14,
    { capStart: true, capEnd: true, solidColor: canopyCol }
  );
  for (const [fz, frx, ftop] of [
    [-0.78, 0.376, 1.1],
    [-0.36, 0.39, 1.16],
    [0.14, 0.372, 1.12],
  ] as const) {
    addLoftedTube(
      body,
      [
        { z: fz - 0.032, rx: frx, topY: ftop, botY: 0.62, n: 2.2 },
        { z: fz + 0.032, rx: frx, topY: ftop, botY: 0.62, n: 2.2 },
      ],
      14,
      { solidColor: frameCol }
    );
  }

  return body.toBufferGeometry(true);
}

function buildAlliedSilverP51Body(): THREE.BufferGeometry {
  const body = new GeomBuilder();
  const metalCol: RGB = [0.22, 0.26, 0.3];
  const noseCheckCol: RGB = [0.16, 0.36, 0.68];
  const canopyCol: RGB = [0.48, 0.74, 0.94];
  const frameCol: RGB = [0.76, 0.81, 0.86];
  const rocketCol: RGB = [0.88, 0.9, 0.86];
  const roundelWhiteCol: RGB = [0.96, 0.97, 0.99];
  const roundelNavyCol: RGB = [0.09, 0.21, 0.42];

  // Sleek inline-engine P-51 Mustang fuselage tapering sharply to spinner
  const fuseStations: TubeStation[] = [
    { z: -2.8, rx: 0.32, topY: 0.3, botY: -0.32, n: 2.0 },
    { z: -2.35, rx: 0.48, topY: 0.45, botY: -0.5, n: 2.05 },
    { z: -1.6, rx: 0.56, topY: 0.58, botY: -0.58, n: 2.1 },
    { z: -0.75, rx: 0.58, topY: 0.62, botY: -0.62, n: 2.15 },
    { z: 0.25, rx: 0.55, topY: 0.58, botY: -0.6, n: 2.1 },
    { z: 1.45, rx: 0.46, topY: 0.48, botY: -0.52, n: 2.0 },
    { z: 2.75, rx: 0.3, topY: 0.36, botY: -0.36, n: 1.95 },
    { z: 3.85, rx: 0.14, topY: 0.26, botY: -0.2, n: 1.9 },
    { z: 4.38, rx: 0.04, topY: 0.2, botY: -0.1, n: 1.8 },
  ];
  addLoftedTube(body, fuseStations, 22, { capEnd: true });
  // Painted blue Mustang nose band & pointed spinner
  addLatheZ(body, [[0.01, -3.38], [0.14, -3.14], [0.28, -2.9], [0.33, -2.76], [0.01, -2.72]], 14, [0, 0, 0], noseCheckCol);
  // Iconic ventral radiator belly scoop
  addLoftedTube(
    body,
    [
      { z: -0.22, rx: 0.24, topY: -0.5, botY: -0.84, n: 2.2 },
      { z: 0.42, rx: 0.32, topY: -0.48, botY: -1.04, n: 2.4 },
      { z: 1.38, rx: 0.26, topY: -0.46, botY: -0.94, n: 2.2 },
      { z: 1.95, rx: 0.1, topY: -0.44, botY: -0.58, n: 2.0 },
    ],
    14,
    { capStart: true, capEnd: true, solidColor: frameCol }
  );
  // Twin exhaust manifold strips
  for (const sx of [-0.52, 0.52]) {
    addBox(body, sx, 0.12, -1.78, 0.09, 0.12, 1.05, metalCol);
  }

  // Laminar low-mounted P-51 wings with underwing rocket rails + 3D US Star roundels
  const wingCfg: WingConfig = {
    rootPos: [0.46, -0.24, -1.16],
    span: 4.86,
    rootChord: 2.1,
    tipChord: 0.96,
    sweep: 0.22,
    dihedralDeg: 5.0,
    thickness: 0.125,
    camber: 0.02,
    tipStart: 0.84,
    twistTipDeg: -1.6,
  };
  for (const side of [1, -1]) {
    addAirfoilSurface(body, { ...wingCfg, side, rootPos: [side * 0.46, -0.24, -1.16] });
    for (const gx of [1.75, 2.02, 2.28]) {
      const gy = -0.2 + (gx - 0.46) * Math.tan(5.0 * DEG2RAD);
      addLatheZ(body, [[0.028, -1.42], [0.028, -0.95], [0.01, -0.95]], 6, [side * gx, gy, 0], metalCol);
    }
    // Single prominent underwing HVAR rocket visual matching Silver Wing entry salvo
    const ry = -0.48 + (2.4 - 0.46) * Math.tan(5.0 * DEG2RAD);
    addBox(body, side * 2.4, ry + 0.12, -0.42, 0.05, 0.14, 0.65, metalCol);
    addLatheZ(body, [[0.01, -1.25], [0.09, -1.0], [0.09, 0.05], [0.05, 0.14], [0.01, 0.16]], 8, [side * 2.4, ry, 0], rocketCol);

    addWingRoundel(body, wingCfg, side, 3.35, -0.22, 0.54, true, 0.014, roundelWhiteCol, 16);
    addWingRoundel(body, wingCfg, side, 3.35, -0.22, 0.49, true, 0.021, roundelNavyCol, 16);
    addWingStar(body, wingCfg, side, 3.35, -0.22, 0.4, 0.155, true, 0.028, roundelWhiteCol);

    addWingRoundel(body, wingCfg, side, 3.35, -0.22, 0.5, false, 0.014, roundelWhiteCol, 16);
    addWingRoundel(body, wingCfg, side, 3.35, -0.22, 0.45, false, 0.021, roundelNavyCol, 16);
    addWingStar(body, wingCfg, side, 3.35, -0.22, 0.36, 0.14, false, 0.028, roundelWhiteCol);

    addFuselageRoundel(body, fuseStations, side, 1.98, 0.02, 0.3, 0.016, roundelWhiteCol, 16);
    addFuselageRoundel(body, fuseStations, side, 1.98, 0.02, 0.26, 0.022, roundelNavyCol, 16);
    addFuselageStar(body, fuseStations, side, 1.98, 0.02, 0.21, 0.082, 0.028, roundelWhiteCol);

    // Horizontal tailplane
    addAirfoilSurface(body, {
      side,
      rootPos: [side * 0.1, 0.12, 3.22],
      span: 1.82,
      rootChord: 0.88,
      tipChord: 0.46,
      sweep: 0.22,
      dihedralDeg: 0,
      thickness: 0.1,
      camber: 0.0,
      tipStart: 0.82,
      twistTipDeg: 0,
      spanSlices: [0, 0.45, 0.85, 1.0],
      uvBandUpper: [0.58, 0.72],
      uvBandLower: [0.85, 0.98],
    });
  }

  // Tall dorsal P-51 fin + blue rudder accent
  addAirfoilSurface(body, {
    vertical: true,
    rootPos: [0, 0.16, 2.75],
    span: 1.66,
    rootChord: 1.48,
    tipChord: 0.68,
    sweep: 0.56,
    dihedralDeg: 0,
    thickness: 0.1,
    camber: 0.0,
    tipStart: 0.76,
    twistTipDeg: 0,
    spanSlices: [0, 0.4, 0.78, 1.0],
    uvBandUpper: [0.58, 0.72],
    uvBandLower: [0.58, 0.72],
  });
  addBox(body, 0, 0.92, 4.18, 0.08, 1.32, 0.34, noseCheckCol);

  // Teardrop P-51 bubble canopy dome merged into 1 Draw Call
  addLoftedTube(
    body,
    [
      { z: -0.96, rx: 0.26, topY: 0.74, botY: 0.54, n: 2.2 },
      { z: -0.62, rx: 0.34, topY: 1.06, botY: 0.54, n: 2.2 },
      { z: -0.05, rx: 0.35, topY: 1.12, botY: 0.52, n: 2.2 },
      { z: 0.6, rx: 0.28, topY: 0.92, botY: 0.5, n: 2.1 },
      { z: 1.12, rx: 0.12, topY: 0.64, botY: 0.48, n: 2.0 },
    ],
    14,
    { capStart: true, capEnd: true, solidColor: canopyCol }
  );
  addLoftedTube(
    body,
    [
      { z: -0.66, rx: 0.352, topY: 1.075, botY: 0.54, n: 2.2 },
      { z: -0.58, rx: 0.352, topY: 1.075, botY: 0.54, n: 2.2 },
    ],
    14,
    { solidColor: frameCol }
  );

  return body.toBufferGeometry(true);
}

/**
 * Cached 2-Draw-Call allied aircraft assets per livery:
 * 1 opaque airframe InstancedMesh + 1 spinning propeller-blur InstancedMesh.
 */
export function getSharedAlliedAssets(kind: AlliedLiveryKind): SharedAlliedVariantAssets {
  const existing = cachedAlliedAssets.get(kind);
  if (existing) return existing;

  const tex = buildAlliedTextures(kind);
  const isSilver = kind === 'silver';
  const bodyGeo = isSilver ? buildAlliedSilverP51Body() : buildAlliedEscortF4FBody(kind);
  const propGeo = new THREE.CircleGeometry(isSilver ? 1.56 : 1.5, 24);

  const bodyMat = new THREE.MeshStandardMaterial({
    map: tex.albedo,
    bumpMap: tex.bump,
    bumpScale: 1.25,
    vertexColors: true,
    roughness: kind === 'gold_ace' ? 0.24 : kind === 'silver' ? 0.26 : kind === 'gold_wing' ? 0.3 : 0.48,
    metalness: kind === 'gold_ace' ? 0.72 : kind === 'silver' ? 0.68 : kind === 'gold_wing' ? 0.56 : 0.26,
    envMapIntensity: kind === 'gold_ace' ? 1.35 : kind === 'silver' ? 1.25 : kind === 'gold_wing' ? 1.2 : 0.95,
  });

  const propMat = new THREE.MeshBasicMaterial({
    map: tex.propBlur,
    transparent: true,
    opacity: 0.88,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const entry: SharedAlliedVariantAssets = {
    bodyGeo,
    propGeo,
    bodyMat,
    propMat,
    propLocalZ: isSilver ? -2.84 : -2.74,
    muzzleOffsets: isSilver
      ? [new THREE.Vector3(-2.0, -0.08, -1.52), new THREE.Vector3(2.0, -0.08, -1.52)]
      : [new THREE.Vector3(-2.06, 0.19, -1.62), new THREE.Vector3(2.06, 0.19, -1.62)],
  };
  cachedAlliedAssets.set(kind, entry);
  return entry;
}

/**
 * Dispose cached A6M2 Zero enemy aircraft geometries, materials, and textures.
 * Call only during global scene/app teardown when no EnemyAircraft instances remain live.
 */
export function disposeSharedZeroAssets(): void {
  const z = cachedZeroAssets;
  if (!z) return;
  z.bodyGeo.dispose();
  z.glassGeo.dispose();
  z.propGeo.dispose();
  z.blurGeo.dispose();
  z.airframeMat.map?.dispose();
  z.airframeMat.bumpMap?.dispose();
  z.airframeMat.dispose();
  z.glassMat.dispose();
  z.propMat.dispose();
  z.blurMat.map?.dispose();
  z.blurMat.dispose();
  cachedZeroAssets = null;
}

/** Dispose all cached allied aircraft geometries, materials, and textures. */
export function disposeSharedAlliedAssets(): void {
  for (const assets of cachedAlliedAssets.values()) {
    assets.bodyGeo.dispose();
    assets.propGeo.dispose();
    assets.bodyMat.map?.dispose();
    assets.bodyMat.bumpMap?.dispose();
    assets.bodyMat.dispose();
    assets.propMat.map?.dispose();
    assets.propMat.dispose();
  }
  cachedAlliedAssets.clear();
}

function isSharedAircraftResource(
  res: THREE.BufferGeometry | THREE.Material | THREE.Texture
): boolean {
  const z = cachedZeroAssets;
  if (
    z &&
    (res === z.bodyGeo ||
      res === z.glassGeo ||
      res === z.propGeo ||
      res === z.blurGeo ||
      res === z.airframeMat ||
      res === z.glassMat ||
      res === z.propMat ||
      res === z.blurMat ||
      res === z.airframeMat.map ||
      res === z.airframeMat.bumpMap ||
      res === z.blurMat.map)
  ) {
    return true;
  }
  for (const a of cachedAlliedAssets.values()) {
    if (
      res === a.bodyGeo ||
      res === a.propGeo ||
      res === a.bodyMat ||
      res === a.propMat ||
      res === a.bodyMat.map ||
      res === a.bodyMat.bumpMap ||
      res === a.propMat.map
    ) {
      return true;
    }
  }
  return false;
}

function isSharedResource(
  res: THREE.BufferGeometry | THREE.Material | THREE.Texture
): boolean {
  return isSharedAircraftResource(res) || isSharedNavalResource(res);
}

/**
 * Recursively dispose non-shared geometries, materials, and textures attached to an Object3D.
 * Shared Zero/Allied/Naval cache entries are preserved so surviving instances remain valid;
 * release shared caches explicitly via disposeShared*Assets() during global teardown.
 */
export function disposeObject3D(obj: THREE.Object3D): void {
  const geos = new Set<THREE.BufferGeometry>();
  const mats = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();

  obj.traverse((child) => {
    const mesh = child as THREE.Mesh;
    if (mesh.geometry && !isSharedResource(mesh.geometry)) {
      geos.add(mesh.geometry);
    }
    if (mesh.material) {
      const list = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const mat of list) {
        if (isSharedResource(mat)) continue;
        mats.add(mat);
        const std = mat as THREE.MeshStandardMaterial;
        if (std.map && !isSharedResource(std.map)) textures.add(std.map);
        if (std.bumpMap && !isSharedResource(std.bumpMap)) textures.add(std.bumpMap);
      }
    }
  });

  for (const g of geos) g.dispose();
  for (const m of mats) m.dispose();
  for (const t of textures) t.dispose();
}
