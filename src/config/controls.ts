export interface ControlGuideItem {
  keys: string;
  action: string;
}

/**
 * Scheme A (V3 default):
 * - Left hand / right hand friendly: W/S/A/D (also supports Arrow keys)
 * - Shift: Boost, Space: Machine Gun, Esc: Pause
 * Stage 2 reserved keys: Q/E/C (look left/right/back), R (rockets)
 */
export const KEYBOARD_MAP = {
  pitchUp: ['KeyW', 'ArrowUp'],
  pitchDown: ['KeyS', 'ArrowDown'],
  turnLeft: ['KeyA', 'ArrowLeft'],
  turnRight: ['KeyD', 'ArrowRight'],
  boost: ['ShiftLeft', 'ShiftRight'],
  fire: ['Space'],
  pause: ['Escape'],
} as const;

export const DESKTOP_CONTROL_GUIDE: readonly ControlGuideItem[] = [
  { keys: 'W / S', action: '爬升 / 俯冲（兼容 ↑ / ↓）' },
  { keys: 'A / D', action: '左转侧倾 / 右转侧倾（兼容 ← / →）' },
  { keys: 'Shift', action: '按住加速 (BOOST)' },
  { keys: 'Space', action: '按住机枪扫射' },
  { keys: 'Esc', action: '暂停 / 继续' },
];

export const MOBILE_CONTROL_GUIDE: readonly ControlGuideItem[] = [
  { keys: '左下方向盘', action: '上升 / 下降 / 左转 / 右转' },
  { keys: '方向盘中心', action: '按住加速 (BOOST)' },
  { keys: '右下角按钮', action: '按住机枪（支持双手同时操作）' },
  { keys: '右上角暂停', action: '暂停 / 重开 / 返回标题' },
];
