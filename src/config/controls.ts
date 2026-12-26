export interface ControlGuideItem {
  keys: string;
  action: string;
}

/**
 * Scheme A (V3 default, Stage 2 complete):
 * - W/S/A/D (also supports Arrow keys)
 * - Shift: Boost, Space: Machine Gun, R: Unguided Rockets
 * - Q / E / C: Hold to look Left / Right / Back (camera-only)
 * - Esc: Pause
 */
export const KEYBOARD_MAP = {
  pitchUp: ['KeyW', 'ArrowUp'],
  pitchDown: ['KeyS', 'ArrowDown'],
  turnLeft: ['KeyA', 'ArrowLeft'],
  turnRight: ['KeyD', 'ArrowRight'],
  levelOff: ['KeyF'],
  boost: ['ShiftLeft', 'ShiftRight'],
  fire: ['Space'],
  rocket: ['KeyR'],
  support: ['KeyT'],
  lookLeft: ['KeyQ'],
  lookRight: ['KeyE'],
  lookBack: ['KeyC'],
  pause: ['Escape'],
} as const;

export const DESKTOP_CONTROL_GUIDE: readonly ControlGuideItem[] = [
  { keys: 'W / S · F', action: '爬升 / 俯冲（松手稳姿态 · F 回平飞）' },
  { keys: 'A / D', action: '左转 / 右转（松手自动回正机翼）' },
  { keys: 'Shift', action: '按住加速 (BOOST)' },
  { keys: 'Space', action: '按住机枪扫射' },
  { keys: 'R', action: '发射无制导火箭弹' },
  { keys: 'T (长按)', action: '呼叫友军编队支援' },
  { keys: 'Q / E / C', action: '按住看左 / 看右 / 看后' },
  { keys: 'Esc', action: '暂停 / 继续' },
];

export const MOBILE_CONTROL_GUIDE: readonly ControlGuideItem[] = [
  { keys: '左上弧形键', action: '按住看左 / 看后 / 看右' },
  { keys: '左侧圆摇杆', action: '转向/俯仰（松手稳准星 · 双击回平）' },
  { keys: '右上加速键', action: '按住加速 (BOOST)' },
  { keys: '右侧呼叫键', action: '长按 0.8s 呼叫友军支援' },
  { keys: '右下双键', action: '机枪扫射 / 火箭弹发射' },
  { keys: '右上角暂停', action: '暂停 / 重开 / 返回标题' },
];
