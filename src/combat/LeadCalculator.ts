import * as THREE from 'three';

const tmpR = new THREE.Vector3();
const tmpVRel = new THREE.Vector3();

/**
 * Exact quadratic ballistic intercept solver matching player bullet velocity:
 *   V_bullet = shooterVel + aimDir * bulletSpeed
 *
 * Solves |(P_t + V_t*t) - (P_s + V_s*t)| = bulletSpeed * t
 * => (V_rel·V_rel - s²) * t² + 2*(R·V_rel)*t + (R·R) = 0
 *
 * Returns true if a valid intercept exists within maxRange / bulletSpeed, writing P_lead into `out`.
 */
export function computeLeadPoint(
  shooterPos: THREE.Vector3,
  shooterVel: THREE.Vector3,
  targetPos: THREE.Vector3,
  targetVel: THREE.Vector3,
  bulletSpeed: number,
  maxRange: number,
  out: THREE.Vector3
): boolean {
  tmpR.subVectors(targetPos, shooterPos);
  const distSq = tmpR.lengthSq();
  if (distSq > maxRange * maxRange || distSq < 1) {
    return false;
  }

  tmpVRel.subVectors(targetVel, shooterVel);
  const a = tmpVRel.lengthSq() - bulletSpeed * bulletSpeed;
  const b = 2 * tmpR.dot(tmpVRel);
  const c = distSq;

  const maxTime = maxRange / bulletSpeed;
  let t = -1;

  if (Math.abs(a) < 1e-4) {
    if (Math.abs(b) > 1e-4) {
      const linearT = -c / b;
      if (linearT > 0 && linearT <= maxTime) t = linearT;
    }
  } else {
    const disc = b * b - 4 * a * c;
    if (disc < 0) return false;
    const sqrtDisc = Math.sqrt(disc);
    const t1 = (-b - sqrtDisc) / (2 * a);
    const t2 = (-b + sqrtDisc) / (2 * a);

    if (t1 > 0 && t2 > 0) t = Math.min(t1, t2);
    else if (t1 > 0) t = t1;
    else if (t2 > 0) t = t2;
  }

  if (t <= 0 || t > maxTime) return false;

  out.copy(targetPos).addScaledVector(tmpVRel, t);
  return true;
}
