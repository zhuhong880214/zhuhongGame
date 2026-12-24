import * as THREE from 'three';
import { BALANCE } from '../config/balance';
import { Ship } from './Ship';

/**
 * Creates the Stage 2 Pacific fleet formation positioned ahead of the player
 * for immediate sea-air visibility (matching storyboard img_01 framing).
 */
export function createStage2Fleet(scene: THREE.Scene): Ship[] {
  const shipsCfg = BALANCE.SHIPS;
  return [
    new Ship(scene, {
      id: 'ship-dd-1',
      name: '驱逐舰-1',
      kind: 'destroyer',
      maxHp: shipsCfg.DESTROYER.maxHp,
      score: shipsCfg.DESTROYER.score,
      length: 84,
      width: 14,
      height: 11,
      speed: 4.25,
      startX: -360,
      startZ: -260,
      startYaw: -0.35,
      turretOffsets: [[0, 10, -20]],
      aaRange: 980,
      aaIntervalSec: 2.3,
    }),
    new Ship(scene, {
      id: 'ship-dd-2',
      name: '驱逐舰-2',
      kind: 'destroyer',
      maxHp: shipsCfg.DESTROYER.maxHp,
      score: shipsCfg.DESTROYER.score,
      length: 84,
      width: 14,
      height: 11,
      speed: 4.25,
      startX: 390,
      startZ: -320,
      startYaw: 0.42,
      turretOffsets: [[0, 10, -20]],
      aaRange: 980,
      aaIntervalSec: 2.3,
    }),
    new Ship(scene, {
      id: 'ship-cl-1',
      name: '巡洋舰',
      kind: 'cruiser',
      maxHp: shipsCfg.CRUISER.maxHp,
      score: shipsCfg.CRUISER.score,
      length: 120,
      width: 19,
      height: 14,
      speed: 3.25,
      startX: 165,
      startZ: -640,
      startYaw: 0.18,
      turretOffsets: [
        [0, 13, -34],
        [0, 13, 30],
      ],
      aaRange: 1180,
      aaIntervalSec: 1.75,
    }),
    new Ship(scene, {
      id: 'ship-cv-boss',
      name: '敌军航母',
      kind: 'carrier',
      maxHp: shipsCfg.CARRIER_BOSS.maxHp,
      score: shipsCfg.CARRIER_BOSS.score,
      length: 176,
      width: 28,
      height: 19,
      speed: 2.5,
      startX: -195,
      startZ: -780,
      startYaw: -0.22,
      turretOffsets: [
        [-11, 17, -48],
        [11, 17, 16],
        [-11, 17, 52],
      ],
      aaRange: 1320,
      aaIntervalSec: 1.55,
    }),
  ];
}
