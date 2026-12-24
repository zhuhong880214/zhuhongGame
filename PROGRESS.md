# 开发进度记录 · Pacific Skies 1942

> 仓库采用**按阶段里程碑同步**策略：每完成并通过验收一个阶段，更新本文件并提交推送至 GitHub，确保需求、进度与代码可随时续接。完整规范见 [docs/SPEC_V3.md](docs/SPEC_V3.md)。

## 四阶段总览

| 阶段 | 目标 | 状态 |
| :--- | :--- | :--- |
| **阶段 1** | 飞行核心与基础空战 MVP（海天、F4F、飞行模型、触控/键盘、机枪/提前量、敌机 FSM、暂停/重开） | ✅ 已完成，待用户验收 |
| 阶段 2 | 完整战斗系统（Heading-Up 雷达、三向观察视角、无制导火箭弹、燃油与降落伞补给、舰船与 Flak 防空） | ⏳ 未开始 |
| 阶段 3 | 战役与长期游玩（三波战役、无尽模式、Boss 航母、无线电提示、Web Audio 音效、多机型与 `localStorage` 存档） | ⏳ 未开始 |
| 阶段 4 | 视觉深化、移动端性能优化、多设备兼容性测试与部署 | ⏳ 未开始 |

## 阶段 1 模块结构

- `src/config/balance.ts` — 统一数值基线（包含 V3 §14 全部阶段参数，方便后续增量开发）
- `src/config/controls.ts` — 桌面键位映射与操控说明数据
- `src/core/` — `EventBus.ts`、`ObjectPool.ts`、`AssetManager.ts`（程序化低多边形 F4F 与零式模型）
- `src/world/` — `World.ts`、`Lighting.ts`、`Sky.ts`、`Ocean.ts`、`BattlefieldBounds.ts`
- `src/aircraft/` — `FlightModel.ts`、`AircraftController.ts`、`PlayerAircraft.ts`、`AircraftCamera.ts`、`EnemyAI.ts`、`EnemyAircraft.ts`
- `src/combat/` — `Projectile.ts`、`MachineGun.ts`、`LeadCalculator.ts`、`EffectsSystem.ts`、`DamageSystem.ts`、`WeaponSystem.ts`
- `src/ui/` — `KeyboardControls.ts`、`TouchControls.ts`、`HUD.ts`、`Menus.ts`、`ResultsScreen.ts`
- `src/app/` — `GameState.ts`、`GameLoop.ts`、`Game.ts`
- `src/styles/main.css` — `100dvh` 横屏适配、安全区、分镜对齐圆形方向盘与 `飞行信息` 面板、竖屏锁定遮罩

## 阶段 1 实际验证记录

- **环境**：Linux VM，Node `v22.23.5`，npm `12.2.2`，Three.js `^0.172.0`，Vite `^6.0.7`，TypeScript `^5.7.3`。
- **静态检查与构建**：
  - `npm run typecheck`（`tsc --noEmit`，开启 `strict` / `noUnusedLocals` / `noUnusedParameters`）：通过，0 错误。
  - `npm run build`：通过（`dist/` 打包完成）。
- **实机浏览器测试（远端沙盒 Chromium，`http://127.0.0.1:5173`）**：
  - 桌面横屏 `1280×720`：标题页正常渲染于 3D 海天画面上方；点击「开始出击」进入空战（初始 `90 m/s`、`145 m`、`5/5` 敌机、`HP 100`）；持续按住 `W+D+Shift+Space` 后速度升至 `141–145 m/s`、高度上升、机身右侧倾、翼尖拉出尾迹、机枪曳光弹与过热环正常响应；`Esc` 暂停/继续与「重新开始」彻底重置数值与输入。
  - 手机横屏 `844×390`：HUD 与触控按钮无裁剪、无横向溢出；指针按下/松开 `.wheel-left` 与 `.fire-btn` 高亮与释放正常，无卡键。
  - 手机竖屏 `390×844`：「请将手机横过来」遮罩正常弹出并暂停；恢复 `844×390` 后自动解除遮罩并恢复模拟。
  - 测试中发现并已修复：补充内联 SVG favicon 消除 `/favicon.ico` 404；调整离屏红色方向三角边距，避免左下角提示被方向盘遮挡；微调追尾相机距离（`16.5 -> 13.5`）提升战机辨识度。
  - **阶段 1 交互微调（复测通过）**：
    - 确认保留**方案 A** 桌面键位（`W/S/A/D` + 兼容 `↑/↓/←/→`、`Shift` 加速、`Space` 机枪、`Esc` 暂停）。
    - 在画面所有激活按钮上增加内嵌键位提示徽章（`W` / `S` / `A` / `D` / `Shift` / `Space` / `Esc`），并将键盘方向/加速/射击输入同步高亮到方向盘与机枪按钮。
    - 手机横屏 `844×390` 左下角方向盘向中间上方移动（实测 `left: 52px`、`bottom: 46px`），同步平衡右下角 `机枪` 按钮并增加离屏红三角水平防重叠间距。
    - 复测 `http://127.0.0.1:5173`：控制台错误 `0`；所有键位提示无裁剪、无重叠。

## 阶段 1 已知限制 / 有意延后项

- **未在真实物理手机（iOS Safari / Android Chrome）上实测**，仅在远端无头浏览器 `844×390` / `390×844` 视口下完成交互与布局验证。
- 画面采用轻量程序化低多边形资产与简化海面波浪（按“先功能、后画面”原则控制开销），高质量材质、动态水面着色器与爆炸表现留待阶段 4。
- 无声效、无雷达、无三向观察视角、无火箭弹、无燃油消耗与补给、无舰船/防空（均为 V3 阶段 2–3 范围，阶段 1 未放置假按钮）。
- 补上方向键联动高亮与离屏红三角水平防重叠间距后已通过 `typecheck + build`，未再额外二次截图复跑。

## 下一阶段（阶段 2）计划

等待用户验收阶段 1 后启动：
1. 左上角 `看左 / 看右 / 看后` 三向观察视角切换与 Heading-Up 圆形动态高度差雷达。
2. 右下角无制导火箭弹按钮（6 发、1.2s 间隔、6s 装填、范围伤害）。
3. 燃油系统（巡航 `0.35/s`、加速 `1.2/s`、15s 紧急滑翔）与降落伞补给包磁吸。
4. 驱动舰队（驱逐舰、巡洋舰、航母）与带 `0.8s` 预警的 Flak 防空炮火。
