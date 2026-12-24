export type EnemyAIState =
  | 'PATROL'
  | 'DETECT'
  | 'INTERCEPT'
  | 'ATTACK'
  | 'DOGFIGHT'
  | 'DISENGAGE'
  | 'DAMAGED'
  | 'DESTROYED';

export interface EnemyAIDecision {
  targetX: number;
  targetY: number;
  targetZ: number;
  desiredSpeedFactor: number; // multiplier on base combat speed
  shouldFire: boolean;
}
