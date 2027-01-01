import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { SKY_HORIZON_SRGB } from './Sky';
import {
  bakePearlHarborBathy,
  evalPearlHarbor,
  PEARL_BATHY_HALF,
  PearlHarborScene,
  samplePearlHarborHeight,
} from './PearlHarborTerrain';
import {
  bakeMidwayBathy,
  evalMidway,
  MIDWAY_BATHY_HALF,
  MidwayScene,
  sampleMidwayHeight,
} from './MidwayTerrain';
import {
  bakeGuadalcanalBathy,
  evalGuadalcanal,
  GUADALCANAL_BATHY_HALF,
  GuadalcanalScene,
  sampleGuadalcanalHeight,
} from './GuadalcanalTerrain';
import {
  bakeIwoJimaBathy,
  evalIwoJima,
  IWO_JIMA_BATHY_HALF,
  IwoJimaScene,
  sampleIwoJimaHeight,
} from './IwoJimaTerrain';
import {
  bakeOkinawaBathy,
  evalOkinawa,
  OKINAWA_BATHY_HALF,
  OkinawaScene,
  sampleOkinawaHeight,
} from './OkinawaTerrain';

import type { MapId } from '../config/maps';

export type { MapId };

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

interface IslandSpec {
  landmark: IslandLandmark;
  seed: number;
  radScale: number;
  hScale: number;
  halfExtent: number;
  maxWorldRadius: number;
  yawOffset: number;
  phaseX: number;
  phaseZ: number;
  radBaseLUT: Float32Array;
}

type Vec3 = [number, number, number];
type RGB = [number, number, number];

const LUT_N = 360;
const BAY_LOCAL_ANGLE = 0.72;
const SPIT_LOCAL_ANGLE = -2.18;
const HEAD_LOCAL_ANGLE = 2.60;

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
  uniform vec3 uHorizonSrgb;
  uniform float uFogNear;
  uniform float uFogFar;
  uniform float uSimpleOcean;
  uniform sampler2D uBathyAtlas;
  uniform float uBathyMode;
  uniform sampler2D uGlobalBathy;
  uniform float uGlobalBathyHalf;
  uniform vec4 uIsl0; // x, z, halfExtent, radScale
  uniform vec4 uIsl1;
  uniform vec4 uIsl2;
  uniform vec4 uIsl3;

  varying vec3 vWorldPos;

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

  float fbm3(vec2 p) {
    return vnoise(p) * 0.55 + vnoise(p * 2.07 + 4.3) * 0.29 + vnoise(p * 4.3 + 9.1) * 0.16;
  }

  float caustics(vec2 p, float t) {
    float a = abs(vnoise(p * 0.16 + vec2(t * 0.22, -t * 0.14)) - 0.5);
    float b = abs(vnoise(p * 0.21 - vec2(t * 0.18, t * 0.15) + 5.7) - 0.5);
    float c = 1.0 - smoothstep(0.0, 0.16, a + b);
    return c * c;
  }

  float waveField(vec2 p, float t, float midFade, float detailFade) {
    vec2 warp = vec2(
      vnoise(p * 0.011 + vec2(t * 0.08, -t * 0.05)),
      vnoise(p * 0.013 + vec2(-t * 0.06, t * 0.09) + 17.3)
    ) - 0.5;
    vec2 wp = p + warp * 42.0;

    float h = 0.0;
    h += sin(dot(wp, vec2(0.017, 0.011)) + t * 0.92) * 0.42;
    h += sin(dot(wp, vec2(-0.023, 0.029)) - t * 1.18) * 0.28;

    if (midFade > 0.01) {
      vec2 mp1 = wp * 0.041 + vec2(t * 0.22, -t * 0.14);
      vec2 mp2 = vec2(wp.x * 0.78 - wp.y * 0.62, wp.x * 0.62 + wp.y * 0.78) * 0.073 + vec2(-t * 0.18, t * 0.24);
      h += (vnoise(mp1) - 0.5) * 0.78 * midFade;
      h += (vnoise(mp2) - 0.5) * 0.46 * midFade;
    }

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

    float detailFade = uSimpleOcean > 0.5 ? 0.0 : (1.0 - smoothstep(180.0, 1250.0, dist));
    float midFade = 1.0 - smoothstep(650.0, 2700.0, dist);
    vec2 p = vWorldPos.xz;

    // Explicit bathymetry mode switch: 4-island box test vs Pearl Harbor global map
    float inBathy = 0.0;
    vec4 isl = uIsl0;
    float tileIdx = 0.0;
    vec4 bathy = vec4(1.0, 0.0, 0.0, 0.0);
    float sdfBase = 180.0;
    float chopScale = 1.0;

    if (uBathyMode < 0.5) {
      if (abs(p.x - uIsl0.x) < uIsl0.z && abs(p.y - uIsl0.y) < uIsl0.z) {
        inBathy = 1.0;
        isl = uIsl0;
        tileIdx = 0.0;
      } else if (abs(p.x - uIsl1.x) < uIsl1.z && abs(p.y - uIsl1.y) < uIsl1.z) {
        inBathy = 1.0;
        isl = uIsl1;
        tileIdx = 1.0;
      } else if (abs(p.x - uIsl2.x) < uIsl2.z && abs(p.y - uIsl2.y) < uIsl2.z) {
        inBathy = 1.0;
        isl = uIsl2;
        tileIdx = 2.0;
      } else if (abs(p.x - uIsl3.x) < uIsl3.z && abs(p.y - uIsl3.y) < uIsl3.z) {
        inBathy = 1.0;
        isl = uIsl3;
        tileIdx = 3.0;
      }

      if (inBathy > 0.5) {
        vec2 localUv = clamp((p - isl.xy) / (2.0 * isl.z) + 0.5, 0.005, 0.995);
        vec2 tile = vec2(mod(tileIdx, 2.0), floor(tileIdx * 0.5));
        bathy = texture2D(uBathyAtlas, (tile + localUv) * 0.5);
        sdfBase = (bathy.r - 0.5) * 320.0;
        float bayCalm = bathy.a;
        chopScale = mix(1.0, 0.34, smoothstep(90.0, 0.0, sdfBase) * (0.45 + 0.55 * bayCalm));
      }
    } else if (abs(p.x) < uGlobalBathyHalf && abs(p.y) < uGlobalBathyHalf) {
      inBathy = 1.0;
      isl = vec4(0.0, 0.0, uGlobalBathyHalf, 1.0);
      vec2 gUv = clamp(p / (2.0 * uGlobalBathyHalf) + 0.5, 0.002, 0.998);
      bathy = texture2D(uGlobalBathy, gUv);
      sdfBase = bathy.r * 360.0 - 120.0;
      float bayCalm = bathy.a;
      chopScale = mix(1.0, 0.34, clamp(bayCalm * 0.72 + smoothstep(90.0, 0.0, sdfBase) * 0.35, 0.0, 1.0));
    }

    float eps = 1.35 + dist * 0.0035;
    float h0 = waveField(p, uTime, midFade, detailFade);
    float hx = waveField(p + vec2(eps, 0.0), uTime, midFade, detailFade);
    float hz = waveField(p + vec2(0.0, eps), uTime, midFade, detailFade);

    float slopeScale = 3.1 * chopScale;
    vec3 N = normalize(vec3((h0 - hx) * slopeScale / eps, 1.0, (h0 - hz) * slopeScale / eps));
    float NdotV = max(dot(N, V), 0.001);

    // Rich saturated noon Pacific cobalt -> azure water body (+ calm turquoise Pearl Harbor bay)
    float viewDepth = clamp(pow(NdotV, 0.8), 0.0, 1.0);
    vec3 waterBase = mix(uMidColor, uDeepColor, viewDepth * 0.74);
    if (uBathyMode >= 0.5 && inBathy > 0.5) {
      waterBase = mix(waterBase, vec3(0.025, 0.36, 0.50), bathy.a * 0.45);
    }

    // Subtle turquoise subsurface glow on sunlit swells
    float crest = clamp(h0 + 0.12, 0.0, 1.0);
    float sss = crest * 0.20 + pow(max(dot(V, normalize(-uSunDir + N * 0.45)), 0.0), 3.0) * 0.14;
    waterBase += uSubsurfaceColor * sss;

    float reefFoam = 0.0;
    float shallowAtten = 1.0;
    if (inBathy > 0.5 && sdfBase < 155.0) {
      float coralAmt = bathy.g;
      float reefCrest = bathy.b;
      float bayCalm = bathy.a;
      // Offset SDF slightly by 3D macro swell height so swash hugs the dynamic tide line
      float effSdf = sdfBase + (vWorldPos.y * 9.5) / max(isl.w, 0.001);

      float warpN = uSimpleOcean > 0.5
        ? vnoise(p * 0.028 + vec2(uTime * 0.03, -uTime * 0.02))
        : fbm3(p * 0.028 + vec2(uTime * 0.03, -uTime * 0.02));
      float fineN = uSimpleOcean > 0.5
        ? warpN
        : fbm3(p * 0.11 + vec2(-uTime * 0.07, uTime * 0.05));

      float dOff = max(0.0, effSdf + (warpN - 0.5) * 18.0);
      float shelfMask = 1.0 - smoothstep(54.0, 138.0, dOff);
      float ultraShallow = 1.0 - smoothstep(0.0, 26.0, dOff);

      // Linear-space underwater sand & Bora Bora turquoise lagoon absorption
      vec3 shallowSand = vec3(0.32, 0.76, 0.66);
      vec3 turquoise = vec3(0.02, 0.48, 0.62);
      vec3 cerulean = vec3(0.01, 0.27, 0.50);
      vec3 lagoon = mix(cerulean, turquoise, smoothstep(0.0, 0.72, shelfMask));
      lagoon = mix(lagoon, shallowSand, ultraShallow * 0.68);

      // Submerged dark coral bommies visible beneath clear water
      float coralPatch = smoothstep(0.42, 0.78, coralAmt) * (1.0 - ultraShallow * 0.75) * shelfMask;
      lagoon = mix(lagoon, vec3(0.02, 0.22, 0.29), coralPatch * 0.58);

      // Animated sunlit caustics shimmering across sandy shallows (skipped on low tier)
      if (uSimpleOcean < 0.5) {
        float caust = caustics(p, uTime) * smoothstep(0.0, 0.5, shelfMask) * (0.45 + 0.55 * ultraShallow);
        lagoon += vec3(0.28, 0.52, 0.48) * caust * 0.34;
      }

      waterBase = mix(waterBase, lagoon, shelfMask * 0.90);
      shallowAtten = mix(0.42, 1.0, smoothstep(8.0, 88.0, effSdf));

      // 1) Scalloped foaming shoreline swash lace
      float swashWave = sin(uTime * 1.15 + warpN * 8.0) * 2.2;
      float swashEdge = smoothstep(10.5, 0.5, effSdf + swashWave);
      float lace = smoothstep(0.30, 0.76, fineN * 0.8 + warpN * 0.45);
      float shoreFoam = swashEdge * (0.35 + 0.85 * lace) * smoothstep(-3.5, 1.5, effSdf);

      // 2) Intermittent shoreward rolling lagoon wavelets
      float lagoonWaves = 0.0;
      if (uSimpleOcean < 0.5) {
        float roll = fract(effSdf * 0.036 + uTime * 0.14 + warpN * 0.9);
        float swellLine = smoothstep(0.76, 0.90, roll) * (1.0 - smoothstep(0.90, 0.99, roll));
        float swellBreak = smoothstep(0.46, 0.82, fbm3(p * 0.048 - vec2(uTime * 0.06, 0.0)));
        lagoonWaves = swellLine * swellBreak * smoothstep(8.0, 18.0, effSdf) * (1.0 - smoothstep(46.0, 74.0, effSdf)) * 0.62;
      }

      // 3) Patchy white cresting barrier-reef breakers on outer coral shelf
      float breakPulse = 0.55 + 0.45 * sin(uTime * 1.05 + p.x * 0.025 + p.y * 0.018 + warpN * 5.0);
      float breakBreakup = smoothstep(0.42, 0.82, fineN * 0.7 + warpN * 0.55);
      float outerBreaker = reefCrest * breakPulse * breakBreakup * (1.0 - bayCalm * 0.45) * 0.88;

      reefFoam = clamp(shoreFoam * 0.92 + lagoonWaves + outerBreaker, 0.0, 1.0);
    }

    // Fresnel sky reflection (attenuated over crystal shallows so coral pops from afar)
    float fresnel = 0.03 + 0.97 * pow(1.0 - NdotV, 4.0);
    vec3 skyRefl = mix(uSkyZenith, uSkyHorizon, pow(1.0 - NdotV, 1.5));
    vec3 color = mix(waterBase, skyRefl, fresnel * 0.58 * shallowAtten);

    // Organic dual-lobe noon sun glitter
    vec3 H = normalize(uSunDir + V);
    float NdotH = max(dot(N, H), 0.0);
    float broadSheen = pow(NdotH, 38.0) * 0.20;
    float crispGlitter = pow(NdotH, 165.0) * 0.95 * (0.4 + 0.6 * midFade);
    color += uSunColor * (broadSheen + crispGlitter);

    // Open-ocean whitecap seafoam wisps
    float openFoam = smoothstep(0.46, 0.76, h0) * detailFade * 0.18;
    color = mix(color, vec3(0.88, 0.95, 1.0), openFoam);

    // Coral lagoon & shoreline surf foam in linear HDR space
    vec3 surfCol = vec3(0.92, 0.97, 1.0) * (0.62 + 0.42 * max(uSunDir.y, 0.25));
    color = mix(color, surfCol, reefFoam * 0.88);

    gl_FragColor = vec4(color, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uHorizonSrgb, fogFactor);
  }
`;

const ISLAND_VERTEX_SHADER = /* glsl */ `
  attribute vec3 aColor;
  attribute float aKind; // 0 = terrain/rock, 1 = palm frond, 2 = jungle canopy, 3 = architectural concrete/steel, 4 = naval hull/oil dome/glass

  varying vec3 vWorldPos;
  varying vec3 vNorm;
  varying vec3 vColor;
  varying float vKind;

  void main() {
    #ifdef USE_INSTANCING
      mat4 worldMat = modelMatrix * instanceMatrix;
    #else
      mat4 worldMat = modelMatrix;
    #endif
    vec4 worldPos = worldMat * vec4(position, 1.0);
    vWorldPos = worldPos.xyz;
    vNorm = normalize(mat3(worldMat) * normal);
    vColor = aColor;
    vKind = aKind;
    gl_Position = projectionMatrix * viewMatrix * worldPos;
  }
`;

const ISLAND_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uSunDir;
  uniform vec3 uSunColor;
  uniform vec3 uHorizonSrgb;
  uniform float uFogNear;
  uniform float uFogFar;

  varying vec3 vWorldPos;
  varying vec3 vNorm;
  varying vec3 vColor;
  varying float vKind;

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

  void main() {
    vec3 N = normalize(vNorm);
    vec3 L = normalize(uSunDir);
    vec3 V = normalize(cameraPosition - vWorldPos);
    float dist = length(cameraPosition - vWorldPos);

    vec3 albedo = pow(max(vColor, vec3(0.001)), vec3(2.2));
    float ao = 1.0;
    float specPow = 46.0;
    float specAmt = 0.0;

    if (vKind < 0.5) {
      float m1 = vnoise(vWorldPos.xz * 0.11);
      float m2 = vnoise(vWorldPos.xz * 0.31 + 7.4);
      float m3 = vnoise(vWorldPos.xz * 0.72 + 15.1);
      float micro = (m1 * 0.52 + m2 * 0.30 + m3 * 0.18 - 0.5);
      float slope = 1.0 - max(N.y, 0.0);

      if (vWorldPos.y > 3.8 && slope > 0.22) {
        // Horizontal basalt cooling strata + vertical Hawaiian pali erosion chutes
        float strata = sin(vWorldPos.y * 0.78 + m1 * 4.2) * 0.14;
        float fluteA = vnoise(vWorldPos.xz * 0.22 + vec2(vWorldPos.y * 0.04));
        float fluteB = vnoise(vec2((vWorldPos.x - vWorldPos.z) * 0.28, vWorldPos.y * 0.055));
        float paliFlute = (fluteA * 0.65 + fluteB * 0.35 - 0.5) * 0.36;
        albedo *= 1.0 + micro * 0.30 + strata + paliFlute * 0.65;
        N = normalize(N + vec3(m2 - 0.5 + (fluteA - 0.5) * 0.85, 0.0, m1 - 0.5 + (fluteB - 0.5) * 0.85) * 0.44);
        ao = mix(1.0, 0.66, smoothstep(0.24, 0.72, slope));
        ao *= mix(0.84, 1.08, smoothstep(0.22, 0.78, fluteA));
      } else if (vWorldPos.y > 3.2) {
        // Multi-scale rainforest canopy micro-relief + golden-olive ridge-crest grass tint
        albedo *= 1.0 + micro * 0.52;
        if (vWorldPos.y > 72.0) {
          float crestMix = smoothstep(72.0, 118.0, vWorldPos.y) * smoothstep(0.32, 0.08, slope);
          albedo = mix(albedo, albedo * vec3(1.18, 1.10, 0.78), crestMix * 0.45);
        }
        N = normalize(N + vec3(m1 - 0.5, 0.0, m2 - 0.5) * 0.36);
        ao = mix(0.82, 1.08, smoothstep(0.30, 0.85, m1));
      } else {
        // Coral sand subtle wind ripples
        albedo *= 1.0 + micro * 0.12;
      }
      // Wet golden shoreline tide band
      float wet = 1.0 - smoothstep(0.0, 1.7, vWorldPos.y);
      albedo *= mix(1.0, 0.64, wet);
      if (vWorldPos.y < 1.8) {
        specPow = 46.0;
        specAmt = 0.34;
      }
    } else if (vKind > 1.5 && vKind < 2.5) {
      // 3D jungle canopy mounds: leafy mottling + bottom self-AO
      float lf = vnoise(vWorldPos.xz * 0.38 + vWorldPos.y * 0.25);
      float lf2 = vnoise(vWorldPos.xz * 0.45 + 3.1);
      albedo *= 0.84 + lf * 0.36;
      N = normalize(N + vec3(lf - 0.5, 0.15, lf2 - 0.5) * 0.28);
      ao = 0.64 + 0.42 * smoothstep(-0.25, 0.9, N.y);
    } else if (vKind > 2.5 && vKind < 3.5) {
      // Architectural concrete, masonry & corrugated steel ribs (no jungle/wet-sand muddying)
      float g1 = vnoise(vWorldPos.xz * 0.48 + vWorldPos.y * 0.32);
      float g2 = vnoise(vec2(vWorldPos.x * 1.1, vWorldPos.z * 1.1) + vWorldPos.y * 0.6);
      float grain = (g1 * 0.65 + g2 * 0.35 - 0.5) * 0.12; // ±6%
      float rib = sin((vWorldPos.x + vWorldPos.z) * 3.1 + vWorldPos.y * 1.8) * 0.045;
      albedo *= 1.0 + grain + rib;
      ao = mix(0.86, 1.02, smoothstep(-0.35, 0.85, N.y));
      specPow = 28.0;
      specAmt = 0.16;
    } else if (vKind > 3.5) {
      // Naval hull steel, turrets, oil tank domes & glass cabins
      float p1 = vnoise(vec2((vWorldPos.x + vWorldPos.z) * 0.55, vWorldPos.y * 0.9));
      float seam = (p1 - 0.5) * 0.08; // ±4% hull plate variation
      albedo *= 1.0 + seam;
      float saltBand = 1.0 - smoothstep(0.2, 1.6, vWorldPos.y);
      albedo *= mix(1.0, 0.78, saltBand);
      ao = mix(0.84, 1.04, smoothstep(-0.3, 0.85, N.y));
      specPow = 56.0;
      specAmt = 0.40;
    }

    float NdotL = max(dot(N, L), 0.0);
    vec3 skyHemi = vec3(0.56, 0.79, 1.0);
    vec3 oceanBounce = vec3(0.09, 0.32, 0.42);
    vec3 amb = mix(oceanBounce, skyHemi, N.y * 0.5 + 0.5) * 0.58 * ao;
    vec3 sunLight = uSunColor * 2.15;

    vec3 H = normalize(L + V);
    float spec = specAmt > 0.0 ? pow(max(dot(N, H), 0.0), specPow) * specAmt : 0.0;
    float sssLeaf = (vKind > 0.5 && vKind < 1.5) ? pow(max(dot(V, -L), 0.0), 3.0) * 0.30 : 0.0;

    vec3 hdr =
      albedo * (amb + sunLight * NdotL * 0.64 + vec3(0.62, 0.90, 0.32) * sssLeaf) +
      uSunColor * spec;

    gl_FragColor = vec4(hdr * 0.94, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    float fogFactor = smoothstep(uFogNear, uFogFar, dist);
    gl_FragColor.rgb = mix(gl_FragColor.rgb, uHorizonSrgb, fogFactor);
  }
`;

function createRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function clamp(x: number, lo: number, hi: number): number {
  return x < lo ? lo : x > hi ? hi : x;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
}

function mix(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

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

function hash2(ix: number, iy: number): number {
  const n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function vnoise2(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  const ab = a + (b - a) * ux;
  const cd = c + (d - c) * ux;
  return ab + (cd - ab) * uy;
}

function fbm2(x: number, y: number, oct: number): number {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  let norm = 0;
  let cx = x;
  let cy = y;
  for (let i = 0; i < oct; i++) {
    sum += amp * vnoise2(cx * f, cy * f);
    norm += amp;
    const nx = cx * 0.8 - cy * 0.6;
    const ny = cx * 0.6 + cy * 0.8;
    cx = nx + 13.7;
    cy = ny + 7.1;
    f *= 2.04;
    amp *= 0.5;
  }
  return sum / (norm || 1);
}

function ridged2(x: number, y: number, oct: number): number {
  let sum = 0;
  let amp = 0.5;
  let f = 1;
  let norm = 0;
  let cx = x;
  let cy = y;
  for (let i = 0; i < oct; i++) {
    const n = 1.0 - Math.abs(vnoise2(cx * f, cy * f) * 2.0 - 1.0);
    sum += amp * n * n;
    norm += amp;
    const nx = cx * 0.8 - cy * 0.6;
    const ny = cx * 0.6 + cy * 0.8;
    cx = nx + 5.2;
    cy = ny + 9.4;
    f *= 2.08;
    amp *= 0.5;
  }
  return sum / (norm || 1);
}

function createIslandSpec(landmark: IslandLandmark, index: number): IslandSpec {
  const radScale = landmark.radius / 212.0;
  const hScale = landmark.height / 112.0;
  const yawTweaks = [-0.12, 0.14, -0.15, 0.11];
  const bayWorldAngle = Math.atan2(-landmark.z, -landmark.x) + yawTweaks[index % yawTweaks.length];
  const yawOffset = bayWorldAngle - BAY_LOCAL_ANGLE;
  const phaseX = index * 11.7 + 1.3;
  const phaseZ = index * 7.9 + 2.1;

  const radBaseLUT = new Float32Array(LUT_N);
  let maxBaseR = 0;
  for (let i = 0; i < LUT_N; i++) {
    const lt = (i / LUT_N) * Math.PI * 2;
    let r = 212.0;
    r += Math.sin(lt * 2.0 + 0.55 + index * 0.35) * 30.0;
    r += Math.cos(lt * 3.0 - 0.92 - index * 0.25) * 18.0;
    r += (fbm2(Math.cos(lt) * 1.9 + 4.1 + phaseX, Math.sin(lt) * 1.9 + 2.3 + phaseZ, 4) - 0.5) * 52.0;

    // Sheltered crescent lagoon bay oriented toward central battlefield
    const bayDiff = Math.atan2(Math.sin(lt - BAY_LOCAL_ANGLE), Math.cos(lt - BAY_LOCAL_ANGLE));
    r -= Math.exp(-(bayDiff * bayDiff) / 0.25) * 74.0;
    // Curving coral sandbar spit on far flank
    const spitDiff = Math.atan2(Math.sin(lt - SPIT_LOCAL_ANGLE), Math.cos(lt - SPIT_LOCAL_ANGLE));
    r += Math.exp(-(spitDiff * spitDiff) / 0.085) * 62.0;
    // Rocky windward basalt headland
    const headDiff = Math.atan2(Math.sin(lt - HEAD_LOCAL_ANGLE), Math.cos(lt - HEAD_LOCAL_ANGLE));
    r += Math.exp(-(headDiff * headDiff) / 0.09) * 34.0;

    radBaseLUT[i] = r;
    if (r > maxBaseR) maxBaseR = r;
  }

  return {
    landmark,
    seed: 1942 + index * 313,
    radScale,
    hScale,
    halfExtent: Math.ceil(landmark.radius * 1.45 + 165),
    maxWorldRadius: maxBaseR * radScale,
    yawOffset,
    phaseX,
    phaseZ,
    radBaseLUT,
  };
}

function islandRadiusBaseAt(spec: IslandSpec, localTheta: number): number {
  let t = localTheta / (Math.PI * 2);
  t = (t - Math.floor(t)) * LUT_N;
  const i0 = Math.floor(t) % LUT_N;
  const i1 = (i0 + 1) % LUT_N;
  return mix(spec.radBaseLUT[i0], spec.radBaseLUT[i1], t - Math.floor(t));
}

function islandRadiusWorldAt(spec: IslandSpec, worldTheta: number): number {
  return islandRadiusBaseAt(spec, worldTheta - spec.yawOffset) * spec.radScale;
}

/**
 * World-space asymmetric twin-peak volcanic heightfield shared by mesh builder & collision.
 */
function islandHeightAt(spec: IslandSpec, u: number, localTheta: number): number {
  const rBase = u * islandRadiusBaseAt(spec, localTheta);
  const wx = Math.cos(localTheta) * rBase;
  const wz = Math.sin(localTheta) * rBase;

  if (u >= 1.0) {
    if (u <= 1.25) return mix(0.0, -2.0, (u - 1.0) / 0.25);
    return mix(-2.0, -10.0, clamp((u - 1.25) / 0.16, 0, 1));
  }

  const beach =
    smoothstep(1.0, 0.78, u) * 4.5 +
    (fbm2(wx * 0.018 + 2.1 + spec.phaseX, wz * 0.018 + 6.4 + spec.phaseZ, 2) - 0.5) *
      0.65 *
      (1.0 - smoothstep(0.95, 1.0, u));
  if (u >= 0.84) return Math.max(0.0, beach);

  const spitDiff = Math.atan2(Math.sin(localTheta - SPIT_LOCAL_ANGLE), Math.cos(localTheta - SPIT_LOCAL_ANGLE));
  const spitMask = 1.0 - Math.exp(-(spitDiff * spitDiff) / 0.15) * smoothstep(0.42, 0.72, u);

  const qx = wx * 0.0085 + (fbm2(wx * 0.011 + 1.3 + spec.phaseX, wz * 0.011 + 4.7 + spec.phaseZ, 3) - 0.5) * 0.85;
  const qz = wz * 0.0085 + (fbm2(wx * 0.011 + 8.2 + spec.phaseX, wz * 0.011 + 2.1 + spec.phaseZ, 3) - 0.5) * 0.85;

  const d1 = Math.hypot((wx + 24) * 0.92, (wz + 22) * 1.18) / 148.0;
  const peak1 = Math.pow(clamp(1.0 - d1, 0.0, 1.0), 1.55) * 98.0;

  const d2 = Math.hypot((wx - 44) * 1.12, (wz + 38) * 0.94) / 118.0;
  const peak2 = Math.pow(clamp(1.0 - d2, 0.0, 1.0), 1.62) * 74.0;

  const d3 = Math.hypot(wx + 95, wz - 68) / 86.0;
  const headKnoll = Math.pow(clamp(1.0 - d3, 0.0, 1.0), 1.65) * 32.0;

  const edgeFade = smoothstep(0.84, 0.42, u);
  const erosion = ridged2(qx * 1.55 + 3.2, qz * 1.55 + 1.8, 4);
  const fineGully = ridged2(qx * 3.1 + 9.4, qz * 3.1 + 5.1, 3);
  const valleyCarve = Math.pow(clamp(fbm2(qx * 1.2 + 6.1, qz * 1.2 + 3.3, 3), 0, 1), 1.4);

  const bayDiff = Math.atan2(Math.sin(localTheta - BAY_LOCAL_ANGLE), Math.cos(localTheta - BAY_LOCAL_ANGLE));
  const bayFlatten = 1.0 - Math.exp(-(bayDiff * bayDiff) / 0.22) * smoothstep(0.32, 0.78, u) * 0.68;

  const baseMass = Math.max(peak1, peak2 * 0.94 + peak1 * 0.14) + headKnoll * 0.68;
  const ridgeDetail = edgeFade * (erosion * 32.0 + fineGully * 12.0 - valleyCarve * 18.0);
  const mountain = Math.max(0.0, (baseMass + ridgeDetail) * edgeFade * bayFlatten * spitMask) * spec.hScale;
  return beach + mountain;
}

function evalIslandHeightWorld(spec: IslandSpec, worldX: number, worldZ: number): number {
  const lx = worldX - spec.landmark.x;
  const lz = worldZ - spec.landmark.z;
  const worldTheta = Math.atan2(lz, lx);
  const localTheta = worldTheta - spec.yawOffset;
  const shoreR = islandRadiusBaseAt(spec, localTheta) * spec.radScale;
  const u = Math.hypot(lx, lz) / Math.max(shoreR, 1);
  return islandHeightAt(spec, u, localTheta);
}

/**
 * Bakes all 4 islands into a single 512x512 2x2 RGBA bathymetry DataTexture:
 * R = normalized signed distance outside shoreline [-160..+160] base meters
 * G = submerged coral bommie density
 * B = organic outer barrier-reef wave-trip ridge
 * A = calm crescent lagoon bay shelter mask
 */
function bakeBathyAtlas(specs: readonly IslandSpec[]): THREE.DataTexture {
  const S = 512;
  const TILE = 256;
  const data = new Uint8Array(S * S * 4);

  for (let k = 0; k < specs.length; k++) {
    const spec = specs[k];
    const tx = k % 2;
    const ty = Math.floor(k / 2);
    const halfExt = spec.halfExtent;
    const invRadScale = 1.0 / spec.radScale;
    const phaseX = spec.phaseX;
    const phaseZ = spec.phaseZ;

    for (let py = 0; py < TILE; py++) {
      const lz = ((py + 0.5) / TILE - 0.5) * 2.0 * halfExt;
      const gy = ty * TILE + py;
      for (let px = 0; px < TILE; px++) {
        const lx = ((px + 0.5) / TILE - 0.5) * 2.0 * halfExt;
        const rWorld = Math.hypot(lx, lz);
        const worldTheta = Math.atan2(lz, lx);
        const localTheta = worldTheta - spec.yawOffset;
        const shoreBase = islandRadiusBaseAt(spec, localTheta);
        const sdfBase = rWorld * invRadScale - shoreBase;

        const rByte = Math.round(clamp(0.5 + sdfBase / 320.0, 0, 1) * 255);

        const coral =
          fbm2(lx * 0.026 + 3.1 + phaseX, lz * 0.026 + 7.4 + phaseZ, 3) * 0.65 +
          fbm2(lx * 0.072 + 1.8 + phaseX, lz * 0.072 + 5.2 + phaseZ, 2) * 0.35;
        const gByte = Math.round(clamp(coral, 0, 1) * 255);

        const reefOffset =
          72.0 +
          (fbm2(Math.cos(localTheta) * 2.4 + 9.2 + phaseX, Math.sin(localTheta) * 2.4 + 1.7 + phaseZ, 3) - 0.5) *
            38.0;
        const distToCrest = (sdfBase - reefOffset) / 14.0;
        const bByte = Math.round(clamp(Math.exp(-distToCrest * distToCrest), 0, 1) * 255);

        const bayDiff = Math.atan2(Math.sin(localTheta - BAY_LOCAL_ANGLE), Math.cos(localTheta - BAY_LOCAL_ANGLE));
        const aByte = Math.round(clamp(Math.exp(-(bayDiff * bayDiff) / 0.42), 0, 1) * 255);

        const gx = tx * TILE + px;
        const o = (gy * S + gx) * 4;
        data[o] = rByte;
        data[o + 1] = gByte;
        data[o + 2] = bByte;
        data[o + 3] = aByte;
      }
    }
  }

  const tex = new THREE.DataTexture(data, S, S, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.colorSpace = THREE.NoColorSpace;
  tex.flipY = false;
  tex.generateMipmaps = false;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds one merged volcanic island BufferGeometry (terrain + 40 curved coconut palms
 * + 52 deeply sunk rainforest canopy mounds + 16 basalt coastal boulders) -> 1 Draw Call!
 */
function buildIslandGeometry(spec: IslandSpec): THREE.BufferGeometry {
  const NA = 52;
  const NR = 20;
  const pos: number[] = [];
  const norm: number[] = [];
  const col: number[] = [];
  const kind: number[] = [];
  const idx: number[] = [];
  const stride = NR + 1;

  const uVals = new Float32Array(NR + 1);
  for (let ir = 0; ir <= NR; ir++) {
    const t = ir / NR;
    uVals[ir] = t <= 0.80 ? (t / 0.80) * 1.0 : 1.0 + ((t - 0.80) / 0.20) * 0.36;
  }

  const centerY = islandHeightAt(spec, 0.01, 0);
  pos.push(0, centerY, 0);
  norm.push(0, 1, 0);
  col.push(0.24, 0.35, 0.16);
  kind.push(0);

  for (let ia = 0; ia <= NA; ia++) {
    const worldTheta = (ia / NA) * Math.PI * 2;
    const localTheta = worldTheta - spec.yawOffset;
    const rad = islandRadiusWorldAt(spec, worldTheta);
    const ct = Math.cos(worldTheta);
    const st = Math.sin(worldTheta);
    for (let ir = 0; ir <= NR; ir++) {
      const u = uVals[ir];
      const r = u * rad;
      const x = ct * r;
      const z = st * r;
      const y = ir === 0 ? centerY : islandHeightAt(spec, u, localTheta);
      pos.push(x, y, z);
      norm.push(0, 0, 0);
      col.push(0.2, 0.45, 0.18);
      kind.push(0);
    }
  }

  const pushUp = (a: number, b: number, c: number): void => {
    const ax = pos[a * 3], az = pos[a * 3 + 2];
    const bx = pos[b * 3], bz = pos[b * 3 + 2];
    const cx = pos[c * 3], cz = pos[c * 3 + 2];
    const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    if (ny < 0) idx.push(a, c, b);
    else idx.push(a, b, c);
  };
  for (let ia = 0; ia < NA; ia++) {
    for (let ir = 0; ir < NR; ir++) {
      const a = 1 + ia * stride + ir;
      const b = a + 1;
      const c = 1 + (ia + 1) * stride + ir;
      const d = c + 1;
      pushUp(a, c, d);
      pushUp(a, d, b);
    }
  }

  // Area-weighted smooth vertex normals for terrain
  for (let i = 0; i < idx.length; i += 3) {
    const a = idx[i], b = idx[i + 1], c = idx[i + 2];
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
    const cx = pos[c * 3], cy = pos[c * 3 + 1], cz = pos[c * 3 + 2];
    const fn = cross3([bx - ax, by - ay, bz - az], [cx - ax, cy - ay, cz - az]);
    norm[a * 3] += fn[0]; norm[a * 3 + 1] += fn[1]; norm[a * 3 + 2] += fn[2];
    norm[b * 3] += fn[0]; norm[b * 3 + 1] += fn[1]; norm[b * 3 + 2] += fn[2];
    norm[c * 3] += fn[0]; norm[c * 3 + 1] += fn[1]; norm[c * 3 + 2] += fn[2];
  }

  const terrainVerts = pos.length / 3;
  for (let v = 0; v < terrainVerts; v++) {
    const o = v * 3;
    const len = Math.hypot(norm[o], norm[o + 1], norm[o + 2]) || 1;
    const nx = norm[o] / len;
    const ny = norm[o + 1] / len;
    const nz = norm[o + 2] / len;
    norm[o] = nx;
    norm[o + 1] = ny;
    norm[o + 2] = nz;

    const x = pos[o];
    const y = pos[o + 1];
    const z = pos[o + 2];
    const slope = 1.0 - Math.max(0, ny);
    const mot = fbm2(x * 0.028 + 3.7 + spec.phaseX, z * 0.028 + 1.2 + spec.phaseZ, 3);
    const mot2 = fbm2(x * 0.065 + 8.1 + spec.phaseX, z * 0.065 + 4.3 + spec.phaseZ, 2);

    let rC: number, gC: number, bC: number;
    if (y < 0.25) {
      rC = 0.76; gC = 0.70; bC = 0.56;
    } else if (y < 4.1) {
      const t = smoothstep(0.25, 2.3, y);
      rC = mix(0.75, 0.94, t);
      gC = mix(0.66, 0.89, t);
      bC = mix(0.47, 0.74, t);
    } else if (y < 11.5) {
      const t = smoothstep(4.1, 10.2, y);
      rC = mix(0.90, 0.24, t);
      gC = mix(0.84, 0.49, t);
      bC = mix(0.68, 0.19, t);
    } else {
      rC = mix(0.09, 0.26, mot);
      gC = mix(0.27, 0.48, mot * 0.7 + mot2 * 0.3);
      bC = mix(0.11, 0.18, mot);
    }

    const rockMask =
      smoothstep(0.28, 0.50, slope) * smoothstep(5.5, 16.0, y) +
      smoothstep(74.0 * spec.hScale, 104.0 * spec.hScale, y) * 0.62;
    const rm = clamp(rockMask, 0, 1);
    col[o] = mix(rC, mix(0.27, 0.43, mot), rm);
    col[o + 1] = mix(gC, mix(0.26, 0.39, mot), rm);
    col[o + 2] = mix(bC, mix(0.23, 0.33, mot), rm);
  }

  const addVert = (x: number, y: number, z: number, nx: number, ny: number, nz: number, rgb: RGB, k: number): number => {
    pos.push(x, y, z);
    norm.push(nx, ny, nz);
    col.push(rgb[0], rgb[1], rgb[2]);
    kind.push(k);
    return pos.length / 3 - 1;
  };

  const pushOutCenter = (a: number, b: number, c: number, cx: number, cy: number, cz: number): void => {
    const ax = pos[a * 3], ay = pos[a * 3 + 1], az = pos[a * 3 + 2];
    const bx = pos[b * 3], by = pos[b * 3 + 1], bz = pos[b * 3 + 2];
    const ex = pos[c * 3], ey = pos[c * 3 + 1], ez = pos[c * 3 + 2];
    const n = cross3([bx - ax, by - ay, bz - az], [ex - ax, ey - ay, ez - az]);
    const mid: Vec3 = [(ax + bx + ex) / 3 - cx, (ay + by + ey) / 3 - cy, (az + bz + ez) / 3 - cz];
    if (dot3(n, mid) < 0) idx.push(a, c, b);
    else idx.push(a, b, c);
  };

  const rng = createRng(spec.seed);

  // 1) 40 curved 3D coconut palms clustered in coastal groves (4-sided 2-seg trunk + 5 double-sided fronds)
  const addPalm = (bx: number, by: number, bz: number, h: number, leanDirX: number, leanDirZ: number): void => {
    const lean = 0.20 + rng() * 0.30;
    const midX = bx + leanDirX * h * lean * 0.46;
    const midY = by + h * 0.52;
    const midZ = bz + leanDirZ * h * lean * 0.46;
    const topX = bx + leanDirX * h * lean;
    const topY = by + h;
    const topZ = bz + leanDirZ * h * lean;

    const segs = 4;
    const addTrunkSeg = (
      x0: number, y0: number, z0: number,
      x1: number, y1: number, z1: number,
      r0: number, r1: number, cRGB: RGB
    ): void => {
      const ring0: number[] = [];
      const ring1: number[] = [];
      for (let i = 0; i < segs; i++) {
        const a = (i / segs) * Math.PI * 2;
        const ca = Math.cos(a);
        const sa = Math.sin(a);
        ring0.push(addVert(x0 + ca * r0, y0, z0 + sa * r0, ca, 0.2, sa, cRGB, 0));
        ring1.push(addVert(x1 + ca * r1, y1, z1 + sa * r1, ca, 0.2, sa, cRGB, 0));
      }
      const mx = (x0 + x1) * 0.5;
      const my = (y0 + y1) * 0.5;
      const mz = (z0 + z1) * 0.5;
      for (let i = 0; i < segs; i++) {
        const j = (i + 1) % segs;
        pushOutCenter(ring0[i], ring0[j], ring1[j], mx, my, mz);
        pushOutCenter(ring0[i], ring1[j], ring1[i], mx, my, mz);
      }
    };

    addTrunkSeg(bx, by - 0.8, bz, midX, midY, midZ, 0.58, 0.40, [0.40, 0.30, 0.20]);
    addTrunkSeg(midX, midY, midZ, topX, topY, topZ, 0.40, 0.25, [0.48, 0.37, 0.25]);

    const fLen = h * 0.60;
    const baseYaw = rng() * Math.PI * 2;
    for (let f = 0; f < 5; f++) {
      const a = baseYaw + (f / 5) * Math.PI * 2 + (rng() - 0.5) * 0.24;
      const dx = Math.cos(a);
      const dz = Math.sin(a);
      const sx = -dz;
      const sz = dx;
      const lift = 0.17 + (f % 3) * 0.08;
      const leafCol: RGB = f % 2 === 0 ? [0.19, 0.49, 0.15] : [0.29, 0.58, 0.19];
      const tipCol: RGB = [0.34, 0.63, 0.21];
      const pMx = topX + dx * fLen * 0.56;
      const pMy = topY + fLen * lift;
      const pMz = topZ + dz * fLen * 0.56;
      const pTx = topX + dx * fLen;
      const pTy = topY - fLen * 0.26;
      const pTz = topZ + dz * fLen;
      const w = 1.24 + (rng() - 0.5) * 0.24;
      const v0 = addVert(topX, topY, topZ, 0, 1, 0, leafCol, 1);
      const vML = addVert(pMx + sx * w, pMy, pMz + sz * w, dx * 0.2, 0.9, dz * 0.2, leafCol, 1);
      const vMR = addVert(pMx - sx * w, pMy, pMz - sz * w, dx * 0.2, 0.9, dz * 0.2, leafCol, 1);
      const vTip = addVert(pTx, pTy, pTz, dx * 0.5, 0.4, dz * 0.5, tipCol, 1);
      idx.push(v0, vML, vMR, v0, vMR, vML, vML, vTip, vMR, vML, vMR, vTip);
    }
  };

  let palmsPlaced = 0;
  const groveLocalCenters = [0.28, 0.72, 1.18, 1.82, -0.50, -1.35, -2.08, 2.30];
  for (const glc of groveLocalCenters) {
    const targetInGrove = 5 + Math.floor(rng() * 2);
    for (let k = 0; k < targetInGrove && palmsPlaced < 40; k++) {
      const localTheta = glc + (rng() - 0.5) * 0.46;
      const worldTheta = localTheta + spec.yawOffset;
      const u = 0.70 + rng() * 0.22;
      const y = islandHeightAt(spec, u, localTheta);
      if (y < 1.9 || y > 13.5 * spec.hScale + 4) continue;
      const r = islandRadiusBaseAt(spec, localTheta) * spec.radScale * u;
      const px = Math.cos(worldTheta) * r;
      const pz = Math.sin(worldTheta) * r;
      const outA = worldTheta + (rng() - 0.5) * 0.6;
      addPalm(px, y, pz, (10.5 + rng() * 7.5) * Math.max(0.9, spec.radScale), Math.cos(outA), Math.sin(outA));
      palmsPlaced++;
    }
  }

  // 2) 52 deeply sunk 7-sided rainforest canopy mounds (cy - 4.2 -> zero floating skirts)
  const addCanopyMound = (cx: number, cy: number, cz: number, rx: number, ry: number, rz: number, rgb: RGB): void => {
    const N = 7;
    const top = addVert(cx, cy + ry, cz, 0, 1, 0, [rgb[0] * 1.14, rgb[1] * 1.16, rgb[2] * 1.04], 2);
    const midRing: number[] = [];
    const botRing: number[] = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const jit = 0.86 + rng() * 0.28;
      midRing.push(addVert(cx + ca * rx * 0.80 * jit, cy + ry * 0.54, cz + sa * rz * 0.80 * jit, ca * 0.62, 0.76, sa * 0.62, rgb, 2));
      botRing.push(
        addVert(
          cx + ca * rx * jit,
          cy - 4.2,
          cz + sa * rz * jit,
          ca * 0.86,
          0.24,
          sa * 0.86,
          [rgb[0] * 0.66, rgb[1] * 0.70, rgb[2] * 0.66],
          2
        )
      );
    }
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      pushOutCenter(top, midRing[i], midRing[j], cx, cy - 1.0, cz);
      pushOutCenter(midRing[i], botRing[i], botRing[j], cx, cy - 1.0, cz);
      pushOutCenter(midRing[i], botRing[j], midRing[j], cx, cy - 1.0, cz);
    }
  };

  let moundsPlaced = 0;
  for (let attempt = 0; attempt < 260 && moundsPlaced < 52; attempt++) {
    const localTheta = rng() * Math.PI * 2;
    const worldTheta = localTheta + spec.yawOffset;
    const u = 0.30 + rng() * 0.50;
    const y = islandHeightAt(spec, u, localTheta);
    if (y < 4.5 || y > 54.0 * spec.hScale) continue;
    const r = islandRadiusBaseAt(spec, localTheta) * spec.radScale * u;
    const px = Math.cos(worldTheta) * r;
    const pz = Math.sin(worldTheta) * r;
    const rad = (7.2 + rng() * 8.2) * spec.radScale;
    const hueShift = rng();
    const rgb: RGB = [mix(0.10, 0.23, hueShift), mix(0.28, 0.45, hueShift), mix(0.11, 0.17, hueShift)];
    addCanopyMound(px, y, pz, rad * (0.85 + rng() * 0.3), rad * (0.42 + rng() * 0.24), rad * (0.85 + rng() * 0.3), rgb);
    moundsPlaced++;
  }

  // 3) 16 dark weathered volcanic basalt boulders & sea stacks around headland and reef edge
  const addBoulder = (cx: number, cy: number, cz: number, rx: number, ry: number, rz: number): void => {
    const N = 5;
    const top = addVert(cx + (rng() - 0.5) * rx * 0.2, cy + ry, cz + (rng() - 0.5) * rz * 0.2, 0, 1, 0, [0.30, 0.28, 0.26], 0);
    const mid: number[] = [];
    const bot: number[] = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * Math.PI * 2 + (rng() - 0.5) * 0.35;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const j = 0.72 + rng() * 0.52;
      mid.push(addVert(cx + ca * rx * 0.76 * j, cy + ry * 0.54, cz + sa * rz * 0.76 * j, ca * 0.7, 0.6, sa * 0.7, [0.24, 0.23, 0.21], 0));
      bot.push(addVert(cx + ca * rx * j, cy - 2.0, cz + sa * rz * j, ca, 0.1, sa, [0.18, 0.17, 0.16], 0));
    }
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      pushOutCenter(top, mid[i], mid[j], cx, cy - 0.5, cz);
      pushOutCenter(mid[i], bot[i], bot[j], cx, cy - 0.5, cz);
      pushOutCenter(mid[i], bot[j], mid[j], cx, cy - 0.5, cz);
    }
  };

  for (let i = 0; i < 16; i++) {
    const isHead = i < 11;
    const localTheta = isHead ? HEAD_LOCAL_ANGLE + (rng() - 0.5) * 1.15 : rng() * Math.PI * 2;
    const worldTheta = localTheta + spec.yawOffset;
    const u = 0.94 + rng() * (isHead ? 0.18 : 0.10);
    const r = islandRadiusBaseAt(spec, localTheta) * spec.radScale * u;
    const bx = Math.cos(worldTheta) * r;
    const bz = Math.sin(worldTheta) * r;
    const by = Math.max(-0.5, islandHeightAt(spec, Math.min(u, 0.99), localTheta) * (u > 1.0 ? 0.0 : 0.65));
    const s = (isHead ? 4.0 + rng() * 7.4 : 2.8 + rng() * 4.4) * spec.radScale;
    addBoulder(bx, by, bz, s * (0.9 + rng() * 0.5), s * (0.45 + rng() * 0.65), s * (0.9 + rng() * 0.5));
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(norm, 3));
  geo.setAttribute('aColor', new THREE.Float32BufferAttribute(col, 3));
  geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 1));
  geo.setIndex(new THREE.Uint16BufferAttribute(idx, 1));
  geo.computeBoundingSphere();
  return geo;
}

export class Ocean {
  readonly mesh: THREE.Mesh;
  readonly islandsGroup: THREE.Group;

  private readonly scene: THREE.Scene;
  private readonly oceanMaterial: THREE.ShaderMaterial;
  private readonly islandMaterial: THREE.ShaderMaterial;
  private readonly bathyAtlasTex: THREE.DataTexture;
  private readonly islandSpecs: IslandSpec[];
  private readonly tileSize: number;

  private mapMode: MapId = 'classic_fleet';
  private pearlHarbor: PearlHarborScene | null = null;
  private pearlBathyTex: THREE.DataTexture | null = null;
  private midwayAtoll: MidwayScene | null = null;
  private midwayBathyTex: THREE.DataTexture | null = null;
  private guadalcanal: GuadalcanalScene | null = null;
  private guadalcanalBathyTex: THREE.DataTexture | null = null;
  private iwoJima: IwoJimaScene | null = null;
  private iwoJimaBathyTex: THREE.DataTexture | null = null;
  private okinawa: OkinawaScene | null = null;
  private okinawaBathyTex: THREE.DataTexture | null = null;

  constructor(scene: THREE.Scene, sunDirection: THREE.Vector3, sunColor: THREE.Color) {
    this.scene = scene;
    const segments = 60;
    this.tileSize = BALANCE.WORLD.oceanSize / segments;

    this.islandSpecs = ISLANDS.map((isl, i) => createIslandSpec(isl, i));
    this.bathyAtlasTex = bakeBathyAtlas(this.islandSpecs);

    const geo = new THREE.PlaneGeometry(
      BALANCE.WORLD.oceanSize,
      BALANCE.WORLD.oceanSize,
      segments,
      segments
    );
    geo.rotateX(-Math.PI / 2);

    const makeIslVec = (spec: IslandSpec): THREE.Vector4 =>
      new THREE.Vector4(spec.landmark.x, spec.landmark.z, spec.halfExtent, spec.radScale);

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
        uHorizonSrgb: { value: SKY_HORIZON_SRGB.clone() },
        uFogNear: { value: 1450.0 },
        uFogFar: { value: 4150.0 },
        uSimpleOcean: { value: 0.0 },
        uBathyAtlas: { value: this.bathyAtlasTex },
        uBathyMode: { value: 0.0 },
        uGlobalBathy: { value: this.bathyAtlasTex },
        uGlobalBathyHalf: { value: PEARL_BATHY_HALF },
        uIsl0: { value: makeIslVec(this.islandSpecs[0]) },
        uIsl1: { value: makeIslVec(this.islandSpecs[1]) },
        uIsl2: { value: makeIslVec(this.islandSpecs[2]) },
        uIsl3: { value: makeIslVec(this.islandSpecs[3]) },
      },
      fog: false,
      lights: false,
      toneMapped: true,
    });

    this.mesh = new THREE.Mesh(geo, this.oceanMaterial);
    this.mesh.position.y = 0;
    scene.add(this.mesh);

    // Shared custom ShaderMaterial for volcanic islands & Pearl Harbor terrain/fortifications
    this.islandMaterial = new THREE.ShaderMaterial({
      vertexShader: ISLAND_VERTEX_SHADER,
      fragmentShader: ISLAND_FRAGMENT_SHADER,
      uniforms: {
        uSunDir: { value: sunDirection.clone().normalize() },
        uSunColor: { value: sunColor.clone() },
        uHorizonSrgb: { value: SKY_HORIZON_SRGB.clone() },
        uFogNear: { value: 1450.0 },
        uFogFar: { value: 4150.0 },
      },
      side: THREE.FrontSide,
      fog: false,
      lights: false,
      toneMapped: true,
    });

    this.islandsGroup = new THREE.Group();
    for (let i = 0; i < this.islandSpecs.length; i++) {
      const spec = this.islandSpecs[i];
      const islGeo = buildIslandGeometry(spec);
      const mesh = new THREE.Mesh(islGeo, this.islandMaterial);
      mesh.position.set(spec.landmark.x, 0, spec.landmark.z);
      mesh.rotation.set(0, 0, 0);
      this.islandsGroup.add(mesh);
    }
    scene.add(this.islandsGroup);
  }

  get currentMap(): MapId {
    return this.mapMode;
  }

  get elapsedTime(): number {
    return this.oceanMaterial.uniforms.uTime.value as number;
  }

  setMapMode(mapId: MapId): void {
    this.mapMode = mapId;
    if (mapId === 'pearl_harbor' && !this.pearlHarbor) {
      this.pearlBathyTex = bakePearlHarborBathy();
      this.pearlHarbor = new PearlHarborScene(this.islandMaterial);
      this.scene.add(this.pearlHarbor.group);
    }
    if (mapId === 'midway_atoll' && !this.midwayAtoll) {
      this.midwayBathyTex = bakeMidwayBathy();
      this.midwayAtoll = new MidwayScene(this.islandMaterial);
      this.scene.add(this.midwayAtoll.group);
    }
    if (mapId === 'guadalcanal' && !this.guadalcanal) {
      this.guadalcanalBathyTex = bakeGuadalcanalBathy();
      this.guadalcanal = new GuadalcanalScene(this.islandMaterial);
      this.scene.add(this.guadalcanal.group);
    }
    if (mapId === 'iwo_jima' && !this.iwoJima) {
      this.iwoJimaBathyTex = bakeIwoJimaBathy();
      this.iwoJima = new IwoJimaScene(this.islandMaterial);
      this.scene.add(this.iwoJima.group);
    }
    if (mapId === 'okinawa' && !this.okinawa) {
      this.okinawaBathyTex = bakeOkinawaBathy();
      this.okinawa = new OkinawaScene(this.islandMaterial);
      this.scene.add(this.okinawa.group);
    }

    const isPearl = mapId === 'pearl_harbor';
    const isMidway = mapId === 'midway_atoll';
    const isGuadalcanal = mapId === 'guadalcanal';
    const isIwoJima = mapId === 'iwo_jima';
    const isOkinawa = mapId === 'okinawa';
    this.islandsGroup.visible = !isPearl && !isMidway && !isGuadalcanal && !isIwoJima && !isOkinawa;
    if (this.pearlHarbor) {
      this.pearlHarbor.group.visible = isPearl;
    }
    if (this.midwayAtoll) {
      this.midwayAtoll.group.visible = isMidway;
    }
    if (this.guadalcanal) {
      this.guadalcanal.group.visible = isGuadalcanal;
    }
    if (this.iwoJima) {
      this.iwoJima.group.visible = isIwoJima;
    }
    if (this.okinawa) {
      this.okinawa.group.visible = isOkinawa;
    }

    if (isPearl && this.pearlBathyTex) {
      this.oceanMaterial.uniforms.uGlobalBathy.value = this.pearlBathyTex;
      this.oceanMaterial.uniforms.uGlobalBathyHalf.value = PEARL_BATHY_HALF;
    } else if (isMidway && this.midwayBathyTex) {
      this.oceanMaterial.uniforms.uGlobalBathy.value = this.midwayBathyTex;
      this.oceanMaterial.uniforms.uGlobalBathyHalf.value = MIDWAY_BATHY_HALF;
    } else if (isGuadalcanal && this.guadalcanalBathyTex) {
      this.oceanMaterial.uniforms.uGlobalBathy.value = this.guadalcanalBathyTex;
      this.oceanMaterial.uniforms.uGlobalBathyHalf.value = GUADALCANAL_BATHY_HALF;
    } else if (isIwoJima && this.iwoJimaBathyTex) {
      this.oceanMaterial.uniforms.uGlobalBathy.value = this.iwoJimaBathyTex;
      this.oceanMaterial.uniforms.uGlobalBathyHalf.value = IWO_JIMA_BATHY_HALF;
    } else if (isOkinawa && this.okinawaBathyTex) {
      this.oceanMaterial.uniforms.uGlobalBathy.value = this.okinawaBathyTex;
      this.oceanMaterial.uniforms.uGlobalBathyHalf.value = OKINAWA_BATHY_HALF;
    }
    this.oceanMaterial.uniforms.uBathyMode.value = mapId === 'classic_fleet' ? 0.0 : 1.0;
  }

  getFriendlyAAPositions(): readonly [number, number, number][] {
    if (this.mapMode === 'pearl_harbor' && this.pearlHarbor) {
      return this.pearlHarbor.aaPositions;
    }
    if (this.mapMode === 'midway_atoll' && this.midwayAtoll) {
      return this.midwayAtoll.aaPositions;
    }
    if (this.mapMode === 'guadalcanal' && this.guadalcanal) {
      return this.guadalcanal.aaPositions;
    }
    if (this.mapMode === 'iwo_jima' && this.iwoJima) {
      return this.iwoJima.aaPositions;
    }
    if (this.mapMode === 'okinawa' && this.okinawa) {
      return this.okinawa.aaPositions;
    }
    return [];
  }

  setQuality(simpleOcean: boolean): void {
    this.oceanMaterial.uniforms.uSimpleOcean.value = simpleOcean ? 1.0 : 0.0;
  }

  getTerrainHeightAt(worldX: number, worldZ: number): number {
    if (this.mapMode === 'pearl_harbor') {
      return samplePearlHarborHeight(worldX, worldZ);
    }
    if (this.mapMode === 'midway_atoll') {
      return sampleMidwayHeight(worldX, worldZ);
    }
    if (this.mapMode === 'guadalcanal') {
      return sampleGuadalcanalHeight(worldX, worldZ);
    }
    if (this.mapMode === 'iwo_jima') {
      return sampleIwoJimaHeight(worldX, worldZ);
    }
    if (this.mapMode === 'okinawa') {
      return sampleOkinawaHeight(worldX, worldZ);
    }
    let maxH = -10;
    for (let i = 0; i < this.islandSpecs.length; i++) {
      const spec = this.islandSpecs[i];
      const dx = worldX - spec.landmark.x;
      const dz = worldZ - spec.landmark.z;
      const maxR = spec.maxWorldRadius + 2;
      if (dx * dx + dz * dz <= maxR * maxR) {
        const h = evalIslandHeightWorld(spec, worldX, worldZ);
        if (h > maxH) maxH = h;
      }
    }
    return maxH;
  }

  isOpenWater(worldX: number, worldZ: number): boolean {
    if (this.mapMode === 'pearl_harbor') {
      return evalPearlHarbor(worldX, worldZ).coastD > 6.0;
    }
    if (this.mapMode === 'midway_atoll') {
      return evalMidway(worldX, worldZ).coastD > 6.0;
    }
    if (this.mapMode === 'guadalcanal') {
      return evalGuadalcanal(worldX, worldZ).coastD > 6.0;
    }
    if (this.mapMode === 'iwo_jima') {
      return evalIwoJima(worldX, worldZ).coastD > 6.0;
    }
    if (this.mapMode === 'okinawa') {
      return evalOkinawa(worldX, worldZ).coastD > 6.0;
    }
    for (let i = 0; i < this.islandSpecs.length; i++) {
      const spec = this.islandSpecs[i];
      const dx = worldX - spec.landmark.x;
      const dz = worldZ - spec.landmark.z;
      const maxR = spec.maxWorldRadius + 2;
      if (dx * dx + dz * dz <= maxR * maxR) {
        return evalIslandHeightWorld(spec, worldX, worldZ) <= 0.15;
      }
    }
    return true;
  }

  update(dt: number, playerPos: THREE.Vector3): void {
    (this.oceanMaterial.uniforms.uTime.value as number) += dt;

    // Snap ocean plane in exact 150m vertex increments for zero vertex popping
    const snapX = Math.floor(playerPos.x / this.tileSize) * this.tileSize;
    const snapZ = Math.floor(playerPos.z / this.tileSize) * this.tileSize;
    this.mesh.position.x = snapX;
    this.mesh.position.z = snapZ;

    if (this.mapMode === 'pearl_harbor' && this.pearlHarbor) {
      this.pearlHarbor.update(dt);
    } else if (this.mapMode === 'midway_atoll' && this.midwayAtoll) {
      this.midwayAtoll.update(dt);
    } else if (this.mapMode === 'guadalcanal' && this.guadalcanal) {
      this.guadalcanal.update(dt);
    } else if (this.mapMode === 'iwo_jima' && this.iwoJima) {
      this.iwoJima.update(dt);
    } else if (this.mapMode === 'okinawa' && this.okinawa) {
      this.okinawa.update(dt);
    }
  }

  checkIslandCollision(pos: THREE.Vector3, entityRadius: number): IslandLandmark | null {
    if (this.mapMode === 'pearl_harbor') {
      if (this.pearlHarbor) {
        const structHit = this.pearlHarbor.checkStructureCollision(pos, entityRadius);
        if (structHit) return structHit;
      }
      if (Math.abs(pos.x) <= 1760 && Math.abs(pos.z) <= 1760 && pos.y <= 145 + entityRadius) {
        const terrainY = samplePearlHarborHeight(pos.x, pos.z);
        if (terrainY > 0.45 && pos.y <= terrainY + entityRadius + 2.2) {
          return { x: pos.x, z: pos.z, radius: 40, height: terrainY };
        }
      }
      return null;
    }
    if (this.mapMode === 'midway_atoll') {
      if (this.midwayAtoll) {
        const structHit = this.midwayAtoll.checkStructureCollision(pos, entityRadius);
        if (structHit) return structHit;
      }
      if (Math.abs(pos.x) <= 1760 && Math.abs(pos.z) <= 1760 && pos.y <= 75 + entityRadius) {
        const terrainY = sampleMidwayHeight(pos.x, pos.z);
        if (terrainY > 0.45 && pos.y <= terrainY + entityRadius + 2.2) {
          return { x: pos.x, z: pos.z, radius: 36, height: terrainY };
        }
      }
      return null;
    }
    if (this.mapMode === 'guadalcanal') {
      if (this.guadalcanal) {
        const structHit = this.guadalcanal.checkStructureCollision(pos, entityRadius);
        if (structHit) return structHit;
      }
      if (Math.abs(pos.x) <= 1760 && Math.abs(pos.z) <= 1760 && pos.y <= 310 + entityRadius) {
        const terrainY = sampleGuadalcanalHeight(pos.x, pos.z);
        if (terrainY > 0.45 && pos.y <= terrainY + entityRadius + 2.2) {
          return { x: pos.x, z: pos.z, radius: 42, height: terrainY };
        }
      }
      return null;
    }
    if (this.mapMode === 'iwo_jima') {
      if (this.iwoJima) {
        const structHit = this.iwoJima.checkStructureCollision(pos, entityRadius);
        if (structHit) return structHit;
      }
      if (Math.abs(pos.x) <= 1760 && Math.abs(pos.z) <= 1760 && pos.y <= 255 + entityRadius) {
        const terrainY = sampleIwoJimaHeight(pos.x, pos.z);
        if (terrainY > 0.45 && pos.y <= terrainY + entityRadius + 2.2) {
          return { x: pos.x, z: pos.z, radius: 42, height: terrainY };
        }
      }
      return null;
    }
    if (this.mapMode === 'okinawa') {
      if (this.okinawa) {
        const structHit = this.okinawa.checkStructureCollision(pos, entityRadius);
        if (structHit) return structHit;
      }
      if (Math.abs(pos.x) <= 1760 && Math.abs(pos.z) <= 1760 && pos.y <= 175 + entityRadius) {
        const terrainY = sampleOkinawaHeight(pos.x, pos.z);
        if (terrainY > 0.45 && pos.y <= terrainY + entityRadius + 2.2) {
          return { x: pos.x, z: pos.z, radius: 40, height: terrainY };
        }
      }
      return null;
    }

    for (let i = 0; i < this.islandSpecs.length; i++) {
      const spec = this.islandSpecs[i];
      const isl = spec.landmark;
      if (pos.y > isl.height + 16 + entityRadius) continue;
      const dx = pos.x - isl.x;
      const dz = pos.z - isl.z;
      const maxR = spec.maxWorldRadius + entityRadius;
      if (dx * dx + dz * dz > maxR * maxR) continue;
      const terrainY = evalIslandHeightWorld(spec, pos.x, pos.z);
      if (terrainY > 0.4 && pos.y <= terrainY + entityRadius + 2.5) {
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
    this.bathyAtlasTex.dispose();

    scene.remove(this.islandsGroup);
    const disposedGeos = new Set<THREE.BufferGeometry>();
    this.islandsGroup.traverse((child) => {
      const mesh = child as THREE.Mesh;
      if (mesh.geometry && !disposedGeos.has(mesh.geometry)) {
        mesh.geometry.dispose();
        disposedGeos.add(mesh.geometry);
      }
    });

    if (this.pearlHarbor) {
      scene.remove(this.pearlHarbor.group);
      this.pearlHarbor.dispose();
      this.pearlHarbor = null;
    }
    if (this.pearlBathyTex) {
      this.pearlBathyTex.dispose();
      this.pearlBathyTex = null;
    }
    if (this.midwayAtoll) {
      scene.remove(this.midwayAtoll.group);
      this.midwayAtoll.dispose();
      this.midwayAtoll = null;
    }
    if (this.midwayBathyTex) {
      this.midwayBathyTex.dispose();
      this.midwayBathyTex = null;
    }
    if (this.guadalcanal) {
      scene.remove(this.guadalcanal.group);
      this.guadalcanal.dispose();
      this.guadalcanal = null;
    }
    if (this.guadalcanalBathyTex) {
      this.guadalcanalBathyTex.dispose();
      this.guadalcanalBathyTex = null;
    }
    if (this.iwoJima) {
      scene.remove(this.iwoJima.group);
      this.iwoJima.dispose();
      this.iwoJima = null;
    }
    if (this.iwoJimaBathyTex) {
      this.iwoJimaBathyTex.dispose();
      this.iwoJimaBathyTex = null;
    }
    if (this.okinawa) {
      scene.remove(this.okinawa.group);
      this.okinawa.dispose();
      this.okinawa = null;
    }
    if (this.okinawaBathyTex) {
      this.okinawaBathyTex.dispose();
      this.okinawaBathyTex = null;
    }
    this.islandMaterial.dispose();
  }
}
