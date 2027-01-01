# 开发进度记录 · Pacific Skies 1942

> 仓库采用**按阶段里程碑同步**策略：每完成并通过验收一个阶段，更新本文件并提交推送至 GitHub，确保需求、进度与代码可随时续接。完整规范见 [docs/SPEC_V3.md](docs/SPEC_V3.md)。

## 四阶段总览

| 阶段 | 目标 | 状态 |
| :--- | :--- | :--- |
| **阶段 1** | 飞行核心与基础空战 MVP（海天、F4F、飞行模型、触控/键盘、机枪/提前量、敌机 FSM、暂停/重开） | ✅ 已完成 |
| **阶段 2** | 完整战斗系统（Heading-Up 雷达、三向观察视角、无制导火箭弹、燃油与降落伞补给、舰船与 Flak 防空） | ✅ 已完成，待用户验收 |
| 阶段 3 | 战役与长期游玩（三波战役、无尽模式、Boss 航母、无线电提示、Web Audio 音效、多机型与 `localStorage` 存档） | ⏳ 未开始 |
| 阶段 4 | 视觉深化、移动端性能优化、多设备兼容性测试与部署 | ⏳ 未开始 |

## 阶段 2 新增模块

- `src/ui/Radar.ts` — 左上角 `看左 (Q)` / `看后 (C)` / `看右 (E)` 三向弧形按钮 + Heading-Up 圆形动态 Canvas 雷达（高度差 `▲/▼/●`、敌机/敌舰/补给、尾追红圈告警）。
- `src/aircraft/AircraftCamera.ts` — 扩展临时环绕视角（`front / left / right / back`），只改相机方向不影响飞行物理，松开平滑回追尾视角。
- `src/combat/Rocket.ts` + `WeaponSystem.ts` — 无制导火箭弹发射器与弹道池（初始 6 发、1.2s 间隔、空仓 6s 自动装填、120 伤害、25m 爆炸范围、900m 射程、烟迹拖尾）。
- `src/gameplay/FuelSystem.ts` — 巡航 `0.35/s`、加速 `1.2/s` 耗油，`<20%` 低油闪烁告警，归零进入 `15s` 紧急滑翔（禁加速、缓降、机枪射速减半）。
- `src/gameplay/PickupSystem.ts` — 降落伞燃油补给包（击落 `25%` 掉落 + 每 `45s` 保底空投、`40m` 磁吸、回油 `+35` / 回血 `+10` / 火箭 `+2` / `+50` 分，限同屏数量）。
- `src/ships/AntiAircraftTurret.ts`、`Ship.ts`、`CarrierBoss.ts` — 2 驱逐舰（`HP 400`）+ 1 巡洋舰（`HP 700`）+ 1 航母（`HP 1200`），含独立旋转防空炮塔、起火冒烟、舰体受击与阶段性沉没动画。
- `src/combat/FlakSystem.ts` — 舰船触发的防空爆烟（`1.8–2.5s` 间隔、`0.8s` 半透明预警烟环与烟团、`22m` 半径、`10` 伤害，已移除调试线框球体，不在玩家机身内部无提示生成）。
- `src/core/Fullscreen.ts`、`public/manifest.webmanifest`、`index.html` — 跨浏览器全屏与横屏锁定辅助函数、PWA 清单（`display: fullscreen`、`orientation: landscape`）及 `apple-mobile-web-app-capable` 元信息。
- `src/ui/TouchControls.ts`、`HUD.ts`、`Menus.ts`、`ResultsScreen.ts`、`src/styles/main.css` —
  - 左侧升级为 `34vmin` **360° 模拟圆摇杆**（独立 `pointerId`、死区 `0.12`、键盘 `W/S/A/D` 联动摇杆头）；**加速键（`加速` / `Shift`）**独立移至右上 `飞行信息` 面板左侧。
  - 全屏与 PWA：标题页提供 `⛶ 全屏并开始`、`飞行信息` 顶栏与暂停菜单提供 `⛶` 切换，非独立全屏模式显示「添加到主屏幕」提示（区分 iOS Safari 与 Android Chrome）。
  - 相对单位与安全区：HUD 统一采用 `vmin` + `clamp()`（摇杆 `34vmin`、机枪 `18vmin`、火箭 `14vmin`、信息面板 `30vmin`），`#hud-layer` 添加 `env(safe-area-inset-*)`。
  - 移动端精简与触控去键帽：`max-height: 500px` / `max-width: 900px` 下隐藏 `敌机 / 敌舰` 行，仅保留速度/高度/得分/燃油四行 + 细血条；`@media (hover: none) and (pointer: coarse)` 下自动隐藏全部 `.key-hint` 键盘键帽。
  - 目标标签防重叠：按距离排序，仅最近 **6** 个可见目标显示文字标签（其余仅菱形/圆点），超过 `1500m` 的舰船隐藏名称仅显距离，字号随距离缩放，并做最多 3 轮纵向错开松弛。
  - 超矮横屏适配（`@media (max-height: 360px)`）：兼容 iPhone Safari 带地址栏视口，开始界面免滚动完整显示。

## 阶段 2 实际验证记录

- **静态检查与生产构建**：
  - `npm run typecheck`（`tsc --noEmit`）：通过，0 错误。
  - `npm run build`：通过（`dist/assets/index-DOTkVyVO.js` 589.03 kB / gzip 150.53 kB，`dist/assets/index-Cz5iFshq.css` 19.58 kB，`dist/manifest.webmanifest` 354 B，耗时 `3.77s`）。
- **实机浏览器测试（远端沙盒 Chromium，`http://127.0.0.1:5175`）**：
  - **iPhone 横屏验收 `852×393`**：**0 条控制台错误**；`manifest.webmanifest` 与 `apple-mobile-web-app-capable` 生效；6 个 HUD 控件**零重叠、零裁剪**；左侧 HUD 最大右边界 `168.97px`（`19.83%`），右侧 HUD 宽度 `213.61px`（`25.07%`），均远低于 `35%` 阈值；摇杆不遮挡中心 `30%` 飞机区域；`飞行信息` 仅显示四行核心数据 + 细血条（`敌机 / 敌舰` 已隐藏）；无红黄调试线框球；开局前视 9 个目标中仅最近 **6** 个显示文字标签，其余 3 个为纯菱形/圆点标记；后视极密集编队时存在 1 处轻微近距标签交叠（`537m vs 533m`）。
  - **超矮横屏 `760×265`（模拟带地址栏 Safari）**：标题页卡片 `214px` 高，标题、触控说明、「添加到主屏幕」提示、`⛶ 全屏并开始` 与 `开始出击` 全部免滚动完整呈现（零裁切、零重叠）；局内 6 个 HUD 控件零重叠、零裁剪。
  - **桌面横屏 `1280×720`**：0 条控制台错误；11 个 `.key-hint` 键帽提示正常显示，`敌机 / 敌舰` 行正常可见；模拟摇杆拖动位移 `+43.8px / -32.5px` 且松开精确回中 `(0, 0)`。

## 阶段 2 已知限制 / 有意延后项

- **未在真实物理手机（iOS Safari / Android Chrome）实测**；桌面无头 Chromium 下 `pointer: fine`，`.key-hint` 触屏隐藏规则需在真机确认。
- **iOS Safari 限制**：苹果禁止普通网页调用 `requestFullscreen()`，iPhone 上需通过「分享 → 添加到主屏幕」后启动 PWA 才能获得无地址栏真全屏。
- 当前为单场海空联合作战验证关卡（同时存在 5 架敌机与 4 艘舰船）；**三波战役流程、无尽生存模式、无线电文字提示、Web Audio 音效、多机型选择与 `localStorage` 存档**均属 V3 阶段 3 范围。
- 画面与特效保持轻量化低多边形表现（待阶段 4 统一做视觉深化与性能优化）。

## 下一阶段（阶段 3）计划

1. 默认 **三波战役**（第 1 波制空 5 架敌机 → 第 2 波破交 2 驱逐舰 + 4 护航敌机 → 第 3 波决战 1 航母 + 增援敌机）及过渡提示。
2. **无尽生存模式** + 最高波次/得分本地存档（`SaveManager.ts`，含版本号与异常恢复）。
3. **Web Audio 合成音效**（引擎/加速音调变化、机枪、火箭、命中、爆炸、防空预警、无线电提示与静音开关）。
4. 3 架可选战机（F4F 野猫 / F4U 海盗 / F6F 地狱猫）及参数差异与解锁成长。

## 视觉优化批次 A1（光影管线 + GLSL 正午太平洋海面）

> 规范已归档至 [docs/VISUAL_OPT_PROMPT.md](docs/VISUAL_OPT_PROMPT.md)（独立提交 `b7d33ef`）。按要求将批次 A 拆为 A1 与 A2，每步单独提交与验收。

- **改动范围（严格保留 `Sky.ts`、岛屿与全部玩法/HUD 不动）**：
  - `src/app/Game.ts`：启用 `THREE.ACESFilmicToneMapping`（`toneMappingExposure = 1.05`）；暴露只读 `renderer.info` 统计到 `window.__GAME_DEBUG__()` 并以 `0.5s` 节流写入 `#game-canvas` 的 `data-render-stats`。
  - `src/world/Lighting.ts`：重构为正午高角度斜前上方太阳光 + 天海双色半球光，启动时用 `PMREMGenerator` 烘焙一次性程序化正午太平洋天空环境贴图（`scene.environmentIntensity = 0.65`），立即释放临时场景资源。
  - `src/world/Ocean.ts`：替换为 `60×60` 分段（`7,200` 三角面，1 Draw Call）轻量自定义 GLSL 正午太平洋海面；使用域扭曲 + 旋转双八度程序化值噪声打破条纹感，含深湛蓝/青蓝次表面散射、菲涅尔天空反射、柔和双瓣太阳闪点与远景雾融合；按 `150m` 精确网格步进跟随无顶点跳变；保留岛屿几何体供 A2 重塑。
  - `src/world/World.ts`：向 `Lighting` 传入 `renderer`，向 `Ocean` 传入太阳方向与颜色。
- **构建与远端 Chromium 实测（`http://127.0.0.1:5176`）**：
  - `npm run typecheck && npm run build`：通过，0 错误（`dist/assets/index-Bu4u26pG.js` 595.50 kB / gzip 152.95 kB）。
  - 控制台 / 页面 / WebGL 编译错误：**0**。
  - `852×393`（iPhone 横屏视口）：`calls: 252`、`triangles: 15260`、`geometries: 147`、`textures: 7`（注：`calls` 偏高主要源于尚未合并/实例化的 A2 云层 `~100` 个球团、B 机舰部件与 C 独立粒子池，将在后续批次逐步压低至 `<= 90`）。
  - 视觉复核：初版纯线性正弦波右侧高光带存在规则条纹，已改为域扭曲噪声波浪并复核截图；条纹完全消除，海面呈现自然深湛蓝波浪与碎钻式正午反光，机身金属与座舱明暗对比清晰。
- **真机门槛说明**：**未在真实 iPhone Safari / Android Chrome 上实测帧率与发热**；等待用户真机确认流畅后，再进入 **批次 A2（大气天空 + 柔边广告牌云 + 火山岛屿）**。

## 视觉优化批次 B1（F4F-4 野猫 + A6M2 零战 3D 重建模接入）

- **改动范围（先完成独立 3D 预览并获用户确认后再接入，未改玩法/HUD/数值）**：
  - `src/core/AssetManager.ts`：替换为经确认的程序化工业建模：
    - `28` 段超椭圆平滑放样机身（野猫粗壮桶形→刀锋尾柱，零战修长雪茄流线造型）+ `NACA` 弯度翼型（圆润翼尖、野猫 `5.5°` / 零战 `6.0°` 上反角、前掠后缘）。
    - 格栅透明座舱盖 + 飞行员/护甲头靠、星形发动机气缸、3 叶螺旋桨 + 径向模糊光盘、翼下 6 枚 HVAR 火箭弹（野猫） / 亮黑整流罩与机腹副油箱（零战）。
    - `512×512` 程序化蒙皮接缝/铆钉凹凸贴图（`flipY: false`，右侧留白条带承载顶点色纯色件）+ 严丝合缝贴合曲面的 3D 实体美军白星蓝徽与鲜红日之丸（修正左右镜像面法线朝向，确保双翼与机身徽章对称受光）。
    - **合批与缓存**：静态机体合并为 `1` 个 textured+vertexColor 网格 Draw Call；5 架敌机零战共享同一套缓存几何体/材质/贴图，`disposeObject3D` 去重释放并清理缓存。
  - `src/aircraft/PlayerAircraft.ts`：接入可动副翼、升降舵、方向舵（含红白条纹）随俯仰/转向平滑偏转动画；静止时隐藏翼尖涡流尾迹（省 2 个无效 Draw Call）。
- **构建与远端 Chromium 实测（`http://127.0.0.1:5178`）**：
  - `npm run typecheck && npm run build`：通过，0 错误（`dist/assets/index-CLlKklZX.js` `616.61 kB` / gzip `160.68 kB`，仅较 A1 增加 `+7.73 kB` gzip）。
  - 控制台 / 页面 / WebGL 编译错误：**0**（含 `KeyC` 向后看机头正面视图校验）。
  - `852×393`（iPhone 横屏前视含野猫 + 5 零战 + 4 舰 + 岛屿/云）：**`calls: 149`（较 A1 的 `252` 直降 `-103` Draw Calls / `-40.9%`）**、`triangles: 37660`（远低于 `60,000` 上限）、`geometries: 72`（较 A1 `147` 减半）、`textures: 7`。
  - `1280×720`（桌面端 `KeyC` 后视收起瞬时）：`calls: 30`、`triangles: 14590`、`geometries: 74`、`textures: 7`。
  - 四角 HUD 零重叠，追尾视角下双翼星徽、红白方向舵、座舱框、HVAR 火箭与黄尖桨盘均清晰无穿模。
- **真机门槛说明**：**未在真实 iPhone Safari / Android Chrome 上实测帧率与发热**；等待用户真机试飞确认后，再继续 **A2（大气天空 + 柔边云层 + 火山岛屿）** 或 **B2（舰队精修）**。

## 视觉特效专项：实例化 GLSL 体积 FBM 烟雾重做（防遮挡视线）

- **问题根因**：原 `EffectsSystem.ts` 使用 20 面低多边形球体（`IcosahedronGeometry(1, 0)`）直接从机身中心生成并向上浮起，在追尾视角中容易形成大块灰球遮挡机尾与瞄准线。
- **改动范围（未改 `balance.ts` 数值、方案 A 键位与手机端 HUD 布局）**：
  - `src/combat/EffectsSystem.ts`：替换为 **单次 Draw Call（1 Draw Call）的 `InstancedBufferGeometry` + GLSL 4 八度域扭曲 FBM 体积烟雾着色器**（预分配 `MAX_SMOKE = 260` 对象池，零 GC 从后向前排序）；支持真实太阳方向 3D 自阴影、生命周期丝缕消散侵蚀、重伤排气口微弱余烬辉光、远景雾融合，以及近镜头淡出（`4.2m–12.5m`）与中心准星视线避让（`<28m`）；新增 `spawnEngineDamageSmoke(...)`，细化 `spawnSmoke(...)`（`<2.6` 轻量尾烟 / `>=2.6` 舰船与高炮浓烟），`spawnExplosion(...)` 联动 7 团体积烟羽。
  - `src/aircraft/PlayerAircraft.ts`：受伤烟雾改为从整流罩下侧排气口 `(0.68, -0.32, -1.48)` 按 `0.032s` 连续释放（`severity01 > 0.52` 时交替开启左侧 `(-0.68, -0.32, -1.48)`），受螺旋桨下洗流影响向后下方散开；任意非致命命中（`>40% HP`）也会触发 `0.55s` 轻烟提示。
  - `src/combat/FlakSystem.ts`：高炮炸点烟雾缩放由 `4.8` 降至 `2.6`。
  - `src/app/Game.ts`：向 `EffectsSystem` 注入太阳方向与相机位置，接通排气口烟雾回调；非致命碰撞弹开爆炸缩放由 `0.85` 降至 `0.55`；增加仅显式传参时生效的 `?debugHp=` 调试查询参数（正常 URL 不受影响）。
- **构建与远端 Chromium 实测（`http://127.0.0.1:5178`）**：
  - `npm run typecheck && npm run build`：通过，0 错误（`dist/assets/index-gilJAtj9.js` `627.29 kB`，`gzip -c` 约 `163.51 kB`；`dist/assets/index-Cz5iFshq.css` `19.58 kB`）。
  - 控制台 / 页面 / WebGL 编译错误：**0**。
  - `1280×720`（正常 URL `/`）：血量保持 `100`（`?debugHp` 未生效），`calls: 137`、`triangles: 37048`、`geometries: 72`、`textures: 7`。
  - `852×393`（`/?debugHp=16` 重伤冒烟实飞）：双侧排气口拉出半透明细腻烟带向机尾下方自然散开，野猫机体、中心白准星与海面目标完全无遮挡；**`calls: 142`（较 B1 的 `149` 再降 `7` 个 Draw Calls）**、`triangles: 37558`、`geometries: 78`、`textures: 7`。
  - **既有待优化项**：截图中雷达旁左上角天空偶见 1 块深色小矩形，系旧版高炮爆炸残留的 `debrisGeo` 方块碎片，计划在批次 C 特效实例化时统一清理。
- **真机门槛说明**：**未在真实 iPhone Safari / Android Chrome 上实测帧率与发热**；等待用户通过 GitHub Pages 真机确认（重伤冒烟可直接附加 `?debugHp=16` 复测）后再决定进入 **A2（天空/柔边云/火山岛）**、**B2（舰队精修）** 或 **阶段 3**。

## 操控稳定性修复：方向键 / 虚拟摇杆防锁死

- **排查定位的三类根因**：
  1. **手机端多点触控 `pointerId` 僵死与 `lostpointercapture` 断触**：原 `TouchControls.ts` 与 `Radar.ts` 对摇杆/按钮调用了 `setPointerCapture`，且 `pointermove`/`pointerup`/`pointercancel` 仅绑在摇杆元素上；WebKit 多点触控时可能触发 `lostpointercapture` 导致按住途中失灵，或漏掉 `pointerup`/`pointercancel` 致使 `joystickPointerId` 卡在旧 ID 上，此后 `if (this.joystickPointerId !== null) return;` 会永久拒绝所有新触控。
  2. **桌面端 `Shift` 触发中文输入法吞键、反向按键抵消与按钮抢焦点**：`KeyboardControls.ts` 原使用 `Set` 并以 `(up?1:0)-(down?1:0)` 计算轴向，输入法/全屏/`Meta`/失焦吞掉 `keyup` 后会卡死并让方向键与 `WASD` 相互抵消归零；点击 HTML 按钮后焦点未回到 `#game-canvas`。
  3. **15s 燃油紧急滑翔锁死爬升 & 战区边界硬拉满**：原 `FlightModel.ts` 在紧急滑翔时强制 `Math.min(pitchCmd, -0.14)` 导致无法抬机头；`BattlefieldBounds.ts` 宽限期后 `turnBias = ±1.0` 会与玩家反向转向完全抵消。
- **改动范围**：
  - `src/ui/TouchControls.ts` & `src/ui/Radar.ts`：移除 `setPointerCapture`/`lostpointercapture` 与 `role="application"`；摇杆允许新 `pointerdown` 直接接管防死锁；监听提升至 `window`（含 `pointermove`/`pointerup`/`pointercancel`、基于 W3C `Touch.target` 的 `touchstart`/`touchend`/`touchcancel` 对账、`blur`/`pagehide`/`contextmenu`/`visibilitychange`/`fullscreenchange`），并增加有限坐标保护与 `pad = 24` 按钮容差。
  - `src/styles/main.css`：全局禁用 `-webkit-touch-callout` / `user-select`，`#game-canvas` 与 `#hud-layer` 补齐 `touch-action: none` 与 `#game-canvas:focus` 去边框，增加 `.flight-joystick::before` `14px` 隐形触控外扩热区（不改变视觉与测量尺寸）。
  - `src/ui/KeyboardControls.ts`：新增 `resolveKeyCode`（`e.code` 优先 + `e.key` 兜底）；改用 `Map<code, { seq, lastEventMs, composing }>` 并实现**后按优先（Last-Input-Wins）**防反向抵消；对 IME 组合键（`isComposing`/`Process`/`229`）在 `compositionend` 或 `>380ms` 自动清理（普通长按不超时，防止副键打断系统 repeat）；补齐 `Meta` 松开清键与全屏/失焦/页面隐藏清键。
  - `src/app/Game.ts`：设置 `#game-canvas` `tabIndex = -1`，新增 `focusCanvas()` 并在开局、继续与全屏切换后自动归还焦点。
  - `src/aircraft/FlightModel.ts`：紧急滑翔期间允许玩家按 `0.55` 权重抬升机头，仅在无俯仰输入时轻度低头 `-0.08`，并以恒定 `3.2 m/s` 缓慢掉高。
  - `src/world/BattlefieldBounds.ts`：宽限期柔和提示转向权重降至 `0.25`，超时后改为 `0.72`，保留玩家反向机动余量。
- **构建与远端 Chromium 实测（`http://127.0.0.1:5178`）**：
  - `npm run typecheck && npm run build`：通过，0 错误（`dist/assets/index-BbaJl3Nf.js` `632.57 kB` / gzip `165.40 kB`，`dist/assets/index-CmI3g6zz.css` `19.84 kB` / gzip `5.00 kB`，耗时 `2.59s`）。
  - 控制台 / 页面 / WebGL 错误：**0**。
  - **桌面 `1280×720`**：开局后焦点落在 `#game-canvas`（非按钮）；`WASD` 与 `↑↓←→` 四向均正常联动 `.joy-dir-*` 与 `.joy-knob` 且高度随 `W`/`S` 变化；`ShiftLeft + D + W` 加速升至 `36 m/s`；**Last-Input-Wins** 实测（按住 `KeyW` 再按 `ArrowDown` 立即转为下俯，松开 `ArrowDown` 后立即恢复上爬，全松开精准归零）。
  - **手机横屏 `852×393`**：六控件零重叠零裁剪（左侧最大右边界 `168.97px` = `19.83%`，右侧宽度 `213.61px` = `25.07%`，`.flight-joystick::before` 未撑大布局框）；单指拖动四向正常，**拖出摇杆外侧 `(262.2, 388)` 仍持续跟踪并在外侧松手后准确回中，二次拖动响应正常无锁死**；`#game-canvas` 统计 `calls: 113`、`triangles: 28862`、`geometries: 78`、`textures: 7`。
- **验证边界说明**：远端隔离浏览器禁止 `dispatchEvent`/`page.evaluate`，因此双指合成并发 `PointerEvent` 与空 `touches` 的 `touchend` 对账尚未在脚本中模拟执行；**真实 iPhone Safari / Android Chrome 多指并发与边界拖出仍需真机实测确认**。

## 视觉优化批次 B2（敌方舰队三型战舰 + 双联防空炮塔 + 贴海 V 形泡沫航迹）

- **改动范围（先完成独立 3D 预览 `ships_3d_preview.html` 并获用户确认后再接入，未改 `balance.ts`、碰撞盒、炮位坐标与 HUD）**：
  - `src/ships/ShipModels.ts`（新建）：
    - 移植经确认且修正 CCW 绕序的三型日军轮廓战舰（翔鹤级航母 Boss `176m`、高雄级重巡洋舰 `120m`、阳炎级驱逐舰 `84m`）以及共享双联防空炮塔底座/炮管几何体；全舰队复用共享几何体、材质与纹理。
    - `512×512` 程序化船壳钢板接缝/舷窗凹凸贴图（`flipY = false`）与按 `22m × 172m` 真实长宽比校正的航母柚木甲板贴图（等比例圆形日之丸、3 个八角升降机、中线虚线、尾部红白着舰标线、拦阻索）。
    - **贴海 V 形泡沫航迹**：`6×14` 细分网格自定义 GLSL 着色器，顶点直接复用 `Ocean.ts` 的宏观涌浪公式 `(w1 + w2) * swellFade + 0.20` 与 `ocean.elapsedTime` 同步，避免波峰穿帮，并融合雾效与 ACES/sRGB 输出。
  - `src/ships/Ship.ts` & `src/ships/AntiAircraftTurret.ts`：替换为共享视觉组件；健康状态排烟改为从各舰真实烟囱口（按航向 `yaw` 旋转）轮流冒出；沉船下沉至 `y <= -0.45` 或 `sinkTimer >= 1.2s` 时自动隐藏航迹，避免随船体侧倾翘出海面。
  - `src/core/AssetManager.ts`：`disposeObject3D` 接入 `invalidateSharedNavalCacheIfTouched(geos, mats)`。
  - `src/world/Ocean.ts` & `src/app/Game.ts`：暴露 `Ocean.elapsedTime`，并在 `TITLE` 与 `PLAYING` 帧循环同步 `updateNavalWakeTime(...)`。
- **构建与远端 Chromium 实测（`http://127.0.0.1:5178`）**：
  - `npm run typecheck && npm run build`：通过，0 错误（`dist/assets/index-Bv2Yo8S1.js` `656.99 kB` / gzip `172.95 kB`，仅较上版增加 `+7.55 kB` gzip；`dist/assets/index-CmI3g6zz.css` `19.84 kB` / gzip `5.00 kB`）。
  - 控制台 / 页面 / WebGL 编译错误：**0**。
  - `1280×720`：`calls: 106`、`triangles: 45268`、`geometries: 29`、`textures: 10`。
  - `852×393`（iPhone 横屏加速逼近全舰队）：
    - 初始 `5s` 加速逼近：`calls: 119`、`triangles: 46030`、`geometries: 33`、`textures: 10`。
    - 近景全舰同屏（`79m` 高度）：**`calls: 103`（较 A1 `252` 降 `-149` / `-59.1%`，较上版 `142` 再降 `-39`）**、**`geometries: 36`（较上版 `78` 降 `-53.8%`）**、`triangles: 36846`、`textures: 10`（远低于 `60,000` 三角面上限）。
  - 视觉复核：四舰轮廓清晰辨识，航母甲板与右舷舰岛鲜明，V 形泡沫航迹平稳贴合涌浪无破面；剩余 Draw Call 主要来自尚未合批/重塑的 **A2 低多边形云层与圆锥岛屿**。
- **真机门槛说明**：**未在真实 iPhone Safari / Android Chrome 上实测帧率与发热**；等待用户通过 GitHub Pages 真机确认后，再进入 **批次 A2（大气天空 + 柔边广告牌云 + 火山岛屿）**、**批次 C（特效实例化 + 三档画质）** 或 **阶段 3**。

## 引擎升级：Three.js `0.172.0` → `0.188.0`（最新稳定版）

- **版本查询与升级**：npm `latest` 为 `0.188.0`，已将 `three` 与 `@types/three` 均升级至 `0.188.0`。
- **迁移适配（[src/world/Lighting.ts](src/world/Lighting.ts)）**：
  - `r186 → r187`（`#34585`）：`PMREMGenerator.fromScene()` 改为返回立方体渲染目标，将 `envRT` 与 `buildProceduralEnvironment` 返回类型改为 `ReturnType<THREE.PMREMGenerator['fromScene']>`，并移除未使用的 `pmrem.compileEquirectangularShader()` 调用。
  - `r187 → r188`（`#35580`）：`HemisphereLight` 现在会为 `MeshStandardMaterial` 增加镜面反射贡献，将 `hemiLight` 强度由 `0.72` 微调为 `0.58`，保持战机与舰船材质饱满不过曝。
- **构建与远端 Chromium 实测（`http://127.0.0.1:5178`）**：
  - `npm run typecheck && npm run build`：通过，0 错误（`dist/assets/index-jcZBF8o5.js` `721.22 kB` / gzip `188.38 kB`，较 `0.172.0` 增加 `+15.43 kB` gzip）。
  - `852×393`（iPhone 横屏开局）：**0 条控制台 / WebGL / 着色器 / 弃用警告**；`calls: 114`、`triangles: 45868`、`geometries: 30`、`textures: 11`。
  - 视觉复核：ACES + 新版立方体 PMREM + `HemisphereLight(0.58)` 质感清晰自然，无过曝泛白。
- **下一步**：已完成批次 A2（火山海岛 + 椰林 + 珊瑚礁浪花 + 立体花椰菜积云）独立预览，待用户审阅通过后再接入 `Sky.ts` / `Ocean.ts`。

## 视觉优化批次 A2：大气天空 + 1-DC 体积感积云 + 双峰火山海岛与珊瑚环礁

- **变更文件**：
  - [src/world/Sky.ts](src/world/Sky.ts)：导出统一地平线色常量 `SKY_HORIZON_HEX`（`0xb5e2f9`）/ `SKY_HORIZON_SRGB`；将天空球升级为轻量 GLSL 正午太平洋大气着色器（瑞利渐变 + 柔和海雾带 + 高空卷云丝 + 米氏太阳光晕，`depthTest: false, renderOrder: -100`）；预烘焙 `512×512` `2×2` 无缝体积感积云 `DataTexture`（多尺度穹顶/翻卷法线 + 光学厚度 + 柔边 Alpha），以 `InstancedBufferGeometry` **1 个 Draw Call** 渲染 28 组云团（约 300+ 团，含按相机移动 `>18m` 触发的零分配从远到近排序、比尔-朗伯粉体阴影与逆光银边）。
  - [src/world/Ocean.ts](src/world/Ocean.ts)：保持 `OCEAN_VERTEX_SHADER` 宏观涌浪公式不变（确保舰船 V 形航迹严格贴浪）；为 4 座火山岛建立共享世界空间非对称双峰高度场（新月形避风潟湖湾朝向主战场），预烘焙 `512×512` `2×2` 多岛水深/珊瑚丛/外礁脊/港湾遮蔽 `DataTexture`，在海面片元着色器中仅对岛屿周围像素采样（开阔海面零贴图开销），呈现松石绿潟湖、动态水下焦散、蕾丝状拍岸浪与外礁断续碎浪；将地形 + 40 棵弯曲 3D 椰子树 + 52 团深嵌 7 边雨林树冠 + 16 块玄武岩礁石合并为单岛 1 个 Draw Call（`Uint16` 索引），并启用精确解析地形碰撞检测 `checkIslandCollision`。
  - [src/world/World.ts](src/world/World.ts)、[src/app/Game.ts](src/app/Game.ts)：向 `Sky` 传入 `sunDirection`，并在 `TITLE` / `PLAYING` 循环中透传 `dt`、`cameraPos` 与统一地平线雾色 `world.sky.fogColor` 给 `updateNavalWakeTime`。
- **构建结果**：`npm run typecheck && npm run build` 0 错误通过（`dist/index.html` `1.19 kB` / gzip `0.64 kB`，`dist/assets/index-CmI3g6zz.css` `19.84 kB` / gzip `5.00 kB`，`dist/assets/index-i5LwKl4R.js` `745.56 kB` / gzip `196.98 kB`，较 `fbef671` `+8.60 kB` gzip）。
- **远端无头 Chromium 实测（`http://127.0.0.1:5179`）**：
  - 控制台 / 页面 / WebGL / 着色器警告与报错：**`0`**。
  - `852×393`（iPhone 横屏开局）：`calls: 63`（较 `fbef671` `114` 降 **`-51` / `-44.7%`**，较 A1 `252` 降 **`-189` / `-75.0%`**）、`triangles: 52,686`（`< 60,000`）、`geometries: 25`、`textures: 13`。
  - `852×393`（转向东侧火山岛激战 `10s` 后）：`calls: 103`、`triangles: 53,552`、`geometries: 31`、`textures: 13`（增长的 `~40` calls 来自当前尚未实例化的敌机/舰船曳光弹、防空炮火与火花网格，已列入 **批次 C** 实例化重构）。
  - `1280×720`（桌面端开局）：`calls: 63`、`triangles: 52,686`、`geometries: 25`、`textures: 13`。
  - 视觉复核：海天雾色平滑无接缝、无灰蒙蒙与死白过曝，双峰火山海岛、珊瑚礁浅海、积云立体阴影与舰队/敌机/HUD 均清晰辨识。
- **真机门槛说明**：**未在物理 iPhone Safari / Android Chrome 上实测帧率与发热**；等待用户通过 GitHub Pages 真机确认后，再进入 **批次 C（特效/曳光弹实例化 + 三档画质自适应）**。

## 视觉优化批次 C：战斗特效/曳光弹全实例化 + 海面水柱与掠海水雾 + 三档画质自适应

> 至此 [docs/VISUAL_OPT_PROMPT.md](docs/VISUAL_OPT_PROMPT.md) 全部批次（A1 / A2 / B1 / B2 / C）均已实施完毕，未改 `src/config/balance.ts`、方案 A 键位与手机 `vmin` 安全区 HUD 布局。

- **变更文件**：
  - [src/core/QualityManager.ts](src/core/QualityManager.ts)（新建）& [src/app/GameLoop.ts](src/app/GameLoop.ts)：实现 `低 / 中 / 高` 三档画质预设（`localStorage` 持久化键 `pacific_skies_quality_v1`，支持 `?quality=` 覆盖，移动端默认 `中`、桌面默认 `高`），结合游玩态滑动窗口 `rawDt` FPS 监控平滑缩放 `renderScale`（`<35 FPS` 持续 `3s` 缓慢下调至最低 `0.70`，`>52 FPS` 持续 `6s` 回升，不影响 `deltaTime` 物理模拟）。
  - [src/combat/EffectsSystem.ts](src/combat/EffectsSystem.ts)：彻底移除旧版 188 个独立粒子 `Mesh` 对象池，重构为 **5 层零 GC GPU 实例化图层**（无活跃粒子时自动 `visible = false` 零开销）：① 1-DC 体积 FBM 烟雾（含防遮挡淡出）；② 1-DC `Additive` 湍流火球与冲击光晕（替代移动端全屏 Bloom）；③ 1-DC 速度对齐发光火花曳丝；④ 1-DC `InstancedMesh` 不规则翻滚合金破片（消除旧版矩形残骸）；⑤ 1-DC 太平洋落海白色水柱（含浪花冠）与低空掠海水雾喷溅。
  - [src/combat/FlakSystem.ts](src/combat/FlakSystem.ts)：将 8 组 16 个高炮预警网格重构为 **1-DC** GPU 实例化着色器（同 Quad 绘制收缩预警环 + FBM 爆烟团，空闲 0 DC）。
  - [src/combat/Projectile.ts](src/combat/Projectile.ts) & [src/combat/WeaponSystem.ts](src/combat/WeaponSystem.ts)：所有机枪/舰载防空曳光弹重构为 **1-DC** 高对比度速度对齐 `Additive` 光束（友军金黄白芯 / 敌军鲜红白芯）；12 枚火箭弹共享 3 组静态几何体与材质（从 36 降为 3）；新增弹丸与火箭弹落海白色水柱触发。
  - [src/world/Ocean.ts](src/world/Ocean.ts)、[src/world/Sky.ts](src/world/Sky.ts)、[src/world/World.ts](src/world/World.ts)：`Ocean` 增加 `uSimpleOcean` 低画质省电分支（跳过细波纹八度、浅水焦散与额外泡沫层）与 `isOpenWater` 岛岸判定；`Sky` 将积云改为按云簇轮询交错排列以保证 `40% / 75% / 100%` 三档切片仍均匀覆盖 360° 海空，低画质关闭高空卷云丝。
  - [src/ui/Menus.ts](src/ui/Menus.ts)、[src/styles/main.css](src/styles/main.css)、[src/app/Game.ts](src/app/Game.ts)：标题页与暂停菜单新增同步的「画质：低 / 中 / 高」切换条（含超矮横屏 `@media (max-height: 360px)` 紧凑适配）；接通低空掠海（`<24m`）翼尖水雾、玩家擦海与低空击毁敌机水柱特效，并在 `data-render-stats` 与 `__GAME_DEBUG__()` 暴露 `quality` 字段。
- **构建结果**：`npm run typecheck && npm run build` 0 错误通过（`dist/index.html` `1.19 kB` / gzip `0.64 kB`，`dist/assets/index-iBuD15wj.css` `21.10 kB` / gzip `5.21 kB`，`dist/assets/index-CMGNSqz1.js` `777.78 kB` / gzip `204.74 kB`，较 A2 `+7.76 kB` gzip，耗时 `3.20s`）。
- **远端无头 Chromium 实测（`http://127.0.0.1:5180`）**：
  - 控制台 / 页面 / WebGL / 着色器警告与报错：**`0`**。
  - **`852×393`（iPhone 横屏）**：
    - 画质默认 `中`（`medium`），切换 `低 → 高 → 中` 并刷新页面验证 `localStorage` 持久化正常。
    - 俯冲低空发射机枪 + 火箭弹激战中：**`calls: 74–75`**（较 A2 激战 `103` 直降 **`-28` / `-27.2%`**，较 A1 `252` 累计直降 **`-177` / `-70.2%`**，满足 `<= 90` 红线）、`triangles: 52,744–52,780`（`< 60,000`）、`geometries: 35`、`textures: 13`。
    - 动态降级验证：远端软件 SwiftShader 仅 `6 fps` 时，`renderScale` 自动平滑下调 `0.92 → 0.84 → 0.80`。
  - **`760×265`（模拟带地址栏 Safari 超矮横屏）**：标题页卡片实测 `228.16px` 高（`top: 18.42px, bottom: 246.58px`），画质条、全屏提示与两枚按钮全部完整居中，零滚动条、零裁切。
  - **`1280×720`（桌面端）**：标题页与暂停菜单切换 `高 ↔ 低` 实时生效（`high: 1.0x / low: 0.8x`）；开局 `high` 为 `calls: 66`，激战发射机枪 + 火箭弹时 **`calls: 74`**、`triangles: 52,954`、`geometries: 34`、`textures: 13`（注：隔离浏览器沙盒拦截了 `Escape` 键，暂停菜单通过右上 `⏸ Esc` 按钮测得，`KeyboardControls.ts` 的 `Escape` 映射本身未改动）。
- **真机门槛说明**：**未在物理 iPhone Safari / Android Chrome 上实测帧率、发热与 `pointer: coarse` 表现**；请通过 GitHub Pages 真机确认流畅度与三档画质切换效果后，进入 **V3 阶段 3（三波战役 + 无尽模式 + Web Audio 合成音效 + 无线电提示 + 多机型选择与本地存档）**。

## 玩法扩展：无线电呼叫友军支援系统（本地模拟 + 支付接口预留）

> 未改动既有飞行物理、武器数值、敌舰参数及已有 HUD 控件尺寸布局；所有可调支援参数统一收口在 [src/config/balance.ts](src/config/balance.ts) 的 `BALANCE.SUPPORT`。

- **新增 / 改动文件**：
  - [src/config/balance.ts](src/config/balance.ts)：追加 `BALANCE.SUPPORT`（长按 `0.8s`、触发慢动作 `0.5s` / `0.35×`、金色边缘光晕 `1.4s`、友军击毁计半分 `0.5`、俯冲入场/护航/拉起离场、防撞 `24m` 与 `16°` 准星避让锥、本地初始库存 `银翼 ×2 / 金翼 ×1` 及三档参数）。
  - [src/core/AssetManager.ts](src/core/AssetManager.ts)：复用现有程序化放样与翼型建模构建 4 套涂装缓存（`free` 海军蓝绿 F4F、`silver` 裸铝拉丝+入侵条纹 P-51、`gold_ace` 24K 金翼王牌、`gold_wing` 香槟金僚机），每套涂装仅 **1 个机身 + 1 个旋转桨盘 `InstancedMesh`（2 DC/涂装）**。
  - [src/gameplay/SupportInventory.ts](src/gameplay/SupportInventory.ts)（新建）：`localStorage` 持久化（键 `pacific_skies_support_v1`），支持 `?supportTier=` 与 `?supportStock=` 查询参数测试；预留支付接口 stub **`requestSupportPackPurchaseStub`**（含下单 / SDK 拉起 / 服务端验单接入点注释）。
  - [src/audio/RadioSfx.ts](src/audio/RadioSfx.ts)（新建）：纯 Web Audio 合成 WWII VHF 无线电按键咔嗒声、带通静电底噪与档位确认和弦（无外部音频文件）。
  - [src/gameplay/AlliedSupportSystem.ts](src/gameplay/AlliedSupportSystem.ts)（新建）：完整实现长按判定、冷却、慢动作时间缩放、双肩云层俯冲入场、银翼 4 机入场齐射火箭（每架 1 发）、三档差异化索敌 AI（免费优先清尾追敌机 / 银翼分散集火 / 金翼自动锁定最近敌机 + 无线电台词字幕）、防撞与准星锥避让以及结束拉起离场。
  - [src/combat/Projectile.ts](src/combat/Projectile.ts)、[src/core/EventBus.ts](src/core/EventBus.ts)、[src/combat/DamageSystem.ts](src/combat/DamageSystem.ts)、[src/combat/WeaponSystem.ts](src/combat/WeaponSystem.ts)：新增 `'ally'` 弹道阵营（复用同 1-DC 曳光弹着色器并渲染青白友军弹道），不计入玩家命中率统计；友军击落敌机/击沉敌舰计 **50% 得分**（`byAlly: true`）且正常计入关卡胜负推进；火箭弹池升级为 **3 个共享 `InstancedMesh`**（同时齐射多枚火箭仍上限 `+3` DC）。
  - [src/config/controls.ts](src/config/controls.ts)、[src/ui/KeyboardControls.ts](src/ui/KeyboardControls.ts)、[src/ui/TouchControls.ts](src/ui/TouchControls.ts)、[src/ui/HUD.ts](src/ui/HUD.ts)、[src/ui/Radar.ts](src/ui/Radar.ts)、[src/ui/Menus.ts](src/ui/Menus.ts)、[src/styles/main.css](src/styles/main.css)、[src/app/Game.ts](src/app/Game.ts)：
    - HUD 右侧在机枪/火箭键上方新增 `.support-cluster`（支持多点触控 + 键盘 `T` 长按 `0.8s`），含环形进度/冷却环、档位状态与 `×0` 置灰态（护航中消耗完最后一张卡仍保持绿色/金色激活态，护航结束才切换为 `×0` 置灰）。
    - 新增屏幕边缘金色光晕 `.support-gold-glow`、底部居中王牌无线电台词字幕 `.radio-subtitle`、Heading-Up 雷达友军绿色/金色三角图标及标题页并排「画质 + 支援档位 + `+补给`（本地模拟）」设置条。
- **构建结果**：`npm run typecheck && npm run build` 0 错误通过（`dist/index.html` `1.19 kB` / gzip `0.64 kB`，`dist/assets/index-B1CAWelB.css` `26.18 kB` / gzip `6.16 kB`，`dist/assets/index-DwLBBRwI.js` `823.22 kB` / gzip `217.34 kB`，耗时 `7.54s`）。
- **远端无头 Chromium 实测（`http://127.0.0.1:5181`）**：
  - 控制台 / 页面 / WebGL 警告与报错：**`0`**。
  - **`852×393`（iPhone 横屏）**：
    - 布局零重叠：`.support-cluster`（`784.03..837.08 × 238.95..292.00`，`53.05×53.05px`）距 `.fire-cluster` 上沿 `16.52px`、距 `.flight-info-panel` 下沿 `121.57px`；右侧 HUD 总宽 `213.61px = 25.07%`（`≤ 35%`）。
    - **金翼王牌（`gold`）**：触发后 `activePlanes: 3`、`stockGold: 1 → 0`，按钮保持 `escorting` 高亮（不再误变灰），金色光晕与字幕正常弹出；峰值 `calls: 63 → 72`（**`+9 ≤ 10`**），护航期 3 架金机自主锁定击落 3 架敌机（得分 **`150 = 3 × +50` 半分**，掉落补给包），此时 `calls: 66` / `triangles: 49,468`。
    - **银翼编队（`silver`）**：触发后 `activePlanes: 4`、`stockSilver: 2 → 1`，发射入场火箭齐射，峰值 `calls: 63 → 72`（**`+9 ≤ 10`**）、`triangles: 62,774`。
    - **`0` 库存与模拟补给**：`?supportTier=gold&supportStock=0` 下按钮呈现 `exhausted ×0` 置灰，长按 `T` 不召唤编队并弹出提示；返回标题点击 `+补给` 后 `金翼 ×0 → ×2`。
  - **`760×265`（超矮横屏）**：标题页 `.menu-card` 实测 `202.31px` 高（`top: 31.34, bottom: 233.66`），画质与支援并排完整无滚动；局内 `.support-cluster`（`696..746 × 121..171`）与四周控件零重叠。
  - **`1280×720`（桌面端）**：免费僚机（`free`）`T` 键帽提示正常可见，触发后 `activePlanes: 2`、`calls: 63 → 66`（**`+3 ≤ 10`**）、`triangles: 58,098`。
- **已知问题与真机门槛说明**：
  - 全舰队 + 岛屿 + 300 团积云 + 4 架银翼 P-51 与多枚火箭同屏瞬间三角面峰值达 `62,774`（略高于原 `60k` 软参考，Draw Call 增量严格满足 `≤ +10`）；后续可在真机确认后再决定是否微调僚机机身放样段数。
  - 隔离浏览器沙盒下 Web Audio 仅验证无异常抛出，且尚未在**真实物理 iPhone Safari / Android Chrome** 实测触屏长按 `0.8s` 手感、音频解锁、帧率与发热；**等待用户真机确认后再推进阶段 3**。

## 飞行手感修复与批次 M1 第二步：俯仰自动配平 + 珍珠港 3D 关卡与 6 类工事接入

> 在用户确认独立 3D 预览 `m1_pearl_harbor_3d_preview.html` 后正式接入 `zhuhongGame`，并同步修复用户反馈的「松开方向键后飞机不会自动配平、继续爬升/俯冲」问题。

- **改动文件**：
  - **俯仰自动配平与摇杆防卡加固**：
    - [src/config/balance.ts](src/config/balance.ts)：新增 `pitchReturnRate: 2.8` 与 `bounceTrimHoldSec: 0.65`，并追加 `BALANCE.STAGES`（`PEARL_HARBOR` / `CLASSIC_FLEET`）。
    - [src/aircraft/FlightModel.ts](src/aircraft/FlightModel.ts)：松开俯仰输入（`|pitch| <= 0.05`）时快速阻尼角速度并平滑指数配平回平飞 `0°`（燃油耗尽紧急滑翔时配平至 `-0.06 rad`），碰撞弹跳后保留 `0.65s` 抬头保护窗口。
    - [src/aircraft/PlayerAircraft.ts](src/aircraft/PlayerAircraft.ts)：支持按关卡出生点重置，并将中立杆时的升降舵反馈绑定到配平角。
    - [src/ui/TouchControls.ts](src/ui/TouchControls.ts)：在 `touchend/touchcancel` 中补充零触点强制回中保护（`e.touches.length === 0` 时无条件复位虚拟摇杆）。
  - **批次 M1 珍珠港 3D 地形、6 类工事与三波关卡**：
    - [src/world/Fortifications.ts](src/world/Fortifications.ts)（新建）：移植经审核的外向 CCW 绕序几何构建器（`addOutQuad`/`outTri`，顶点超 `65535` 自动切 `Uint32` 索引）与 6 类可复用工事模型（① 机库/塔台/停放野猫、② 环形防空炮台与双联炮管、③ 混凝土碉堡、④ 旋转 SCR-270 预警雷达站、⑤ 白色储油罐、⑥ 倾斜半沉沉船），以及战列舰泊位与 `04/22` 跑道程序化贴图。
    - [src/world/PearlHarborTerrain.ts](src/world/PearlHarborTerrain.ts)（新建）：移植共享笛卡尔高度场（开阔海域 O(1) 早退）、`512×512` 全局水深贴图（浅海珊瑚礁、内湾平缓水面与外礁碎浪）、**严格 4 Draw Call** 的 `PearlHarborScene`（地形+树冠+椰树+礁石 / 跑道 `polygonOffset` 防闪烁 / 合批工事与舰列 / 旋转雷达盘）、建筑碰撞盒、8 座岸防炮位，以及复用同高度场的响应式 **2D 战情简报海图**（含矮横屏自适应行距图例）。
    - [src/world/Ocean.ts](src/world/Ocean.ts) & [src/world/World.ts](src/world/World.ts)：着色器新增 `uBathyMode` / `uGlobalBathy` 分支与内湾青蓝染色，支持 `pearl_harbor` ↔ `classic_fleet` 热切换、地形高度查询、建筑碰撞与开阔水域判定。
    - [src/gameplay/StageManager.ts](src/gameplay/StageManager.ts)（新建）、[src/aircraft/EnemyAircraft.ts](src/aircraft/EnemyAircraft.ts)、[src/ships/Ship.ts](src/ships/Ship.ts)、[src/gameplay/AlliedSupportSystem.ts](src/gameplay/AlliedSupportSystem.ts)、[src/core/EventBus.ts](src/core/EventBus.ts)：实现珍珠港 **3 波防空与反击**（第 1 波港内防空 4 机 → 第 2 波南口破袭 4 机 + 2 驱逐舰 → 第 3 波北外海 4 机 + 巡洋舰 + 航母 Boss）、港内基地血量与友军岸防高炮示踪弹（复用 `ally` 弹池 0 额外 DC）；敌机/友军新增地形防撞高度净空，敌舰新增岸线避让转向。
    - [src/ui/Menus.ts](src/ui/Menus.ts)、[src/ui/HUD.ts](src/ui/HUD.ts)、[src/ui/Radar.ts](src/ui/Radar.ts)、[src/ui/ResultsScreen.ts](src/ui/ResultsScreen.ts)、[src/styles/main.css](src/styles/main.css)、[src/app/Game.ts](src/app/Game.ts)：标题页新增 `战役`（`M1 珍珠港` / `经典海战` + `🗺️ 海图` 弹窗），顶部中央新增基地/波次胶囊（既有 6 个触控 HUD 尺寸位置完全未改动），雷达叠加福特岛跑道/油罐/雷达地标；并在 `data-render-stats` 暴露 `stage` 与 `player.pitchDeg/pitchRate`。
- **构建结果**：`npm run typecheck && npm run build` 0 错误通过（`dist/index.html` `1.19 kB` / gzip `0.64 kB`，`dist/assets/index-B5ChXlF2.css` `28.84 kB` / gzip `6.58 kB`，`dist/assets/index-CttC2Tk9.js` `869.79 kB` / gzip `233.78 kB`，耗时 `3.40s`）。
- **远端无头 Chromium 实测（`http://127.0.0.1:5182`）**：
  - 控制台 / 页面 / WebGL 报错：**`0`**。
  - **俯仰自动配平实测（`1280×720`，读取 `#game-canvas` `data-render-stats`）**：
    - 初始：`pitchDeg = 0`、`pitchRate = 0`、`altitude = 145 m`。
    - 长按 `KeyW`：`pitchDeg = +38.1°`、`pitchRate = +1.0765`、`altitude = 150.4 m` → 松开后稳定回归 **`pitchDeg = +1.3°`、`pitchRate = 0`**。
    - 长按 `KeyS`：`pitchDeg = -34.5°`、`pitchRate = -1.1131`、`altitude = 152.5 m` → 松开后稳定回归 **`pitchDeg = -1.5°`、`pitchRate = -0.0001`**。
  - **M1 珍珠港渲染与布局实测（`852×393` & `760×265`）**：
    - `852×393` 出生：**`calls: 36`、`triangles: 51,916`、`geometries: 19`、`textures: 12`**；呼叫免费僚机俯冲入场中（`phase: "DIVING"`, `activePlanes: 2`, `slowMo: 0.5`）：**`calls: 41`（`≤ 90`）、`triangles: 57,322`（`≤ 60,000`）**。
    - 六个 HUD 控件 + 顶部中央胶囊两两 **`0px` 重叠**；左宽 `19.83%`、右宽 `25.07%`（均 `≤ 35%`）；首轮截图中 `⏸ Esc` 右缘裁切、`852×393` 标题页滚动条及 `760×265`/`852×393` 2D 海图右侧图例文字重叠均已修复并复核通过。
- **真机门槛说明**：**尚未在真实物理 iPhone Safari / Android Chrome 上实测 M1 关卡帧率、发热及配平手感**；待用户真机确认后再推进 **批次 M2（中途岛双岛）**。

## 飞控手感重构：方案 A（即松即停 + 姿态保持 + `±7°` 方向性水平磁吸 + 一键回平飞）

> 按用户试玩反馈（无条件弹簧回 `0°` 在俯冲瞄准时抢准星），参考《皇牌空战 Ace Combat》简易模式与《太平洋空战英雄》街机模式重构为 **方案 A**，保留原有左右滚转自动回平及既有 6 个 HUD 控件尺寸布局。

- **改动文件**：
  - [src/config/balance.ts](src/config/balance.ts)：将旧 `pitchReturnRate: 2.8` 替换为 `pitchAccel: 6.2`、`pitchBrakeDamping: 22.0`、`horizonSnapDeg: 7.0`、`horizonOvershootDeg: 4.5`、`horizonIdleSnapDeg: 1.8`、`horizonSnapRate: 4.8`、`autoLevelRate: 6.5`（保留 `pitchDamping: 4.8` 仅供碰撞弹跳恢复窗口使用）。
  - [src/aircraft/FlightModel.ts](src/aircraft/FlightModel.ts)：松开俯仰输入瞬间将 `pitchRate` 削减至 `15%` 并以高阻尼 `22.0` 刹停；战斗俯仰角松手后**完全保持当前姿态**；仅在「从爬升/俯冲主动推回地平线且落入 `±7°`（允许微过冲 `4.5°`）」或处于 `±1.8°` 平飞死区内才平滑吸平至 `0°`；新增 `levelOff` 一键配平状态（手动操纵立即解除），并在到达 `600m` 硬升限压机头时联动水平锁存。
  - [src/aircraft/PlayerAircraft.ts](src/aircraft/PlayerAircraft.ts)：仅在主动俯仰或 `isTrimmingLevel`（水平磁吸/一键回平）期间偏转升降舵，姿态保持期间保持中立舵面。
  - [src/config/controls.ts](src/config/controls.ts)、[src/ui/KeyboardControls.ts](src/ui/KeyboardControls.ts)、[src/ui/TouchControls.ts](src/ui/TouchControls.ts)、[src/aircraft/AircraftController.ts](src/aircraft/AircraftController.ts)、[src/app/Game.ts](src/app/Game.ts)：
    - 新增键盘 `F` 一键回平飞（保持菜单说明总行数不变）；虚拟摇杆补充 `PITCH_AXIS_DEADZONE = 0.10` 防止纯左右转向误带俯仰漂移，并新增**双击摇杆**一键回平飞（窗口 `340ms` / 点击时长 `≤250ms` / 位移 `≤18px`，配平触发时弹出 `✈️ 自动配平平飞` 轻提示）。
    - `data-render-stats` 刷新节流缩短至 `0.15s`，并补充 `rollDeg`、`autoLevelActive`、`horizonLatchActive`。
- **构建结果**：`npm run typecheck && npm run build` 0 错误通过（`dist/assets/index-CA1EOHKL.js` `874.05 kB` / gzip `234.82 kB`，`dist/assets/index-B5ChXlF2.css` `28.84 kB` / gzip `6.58 kB`，耗时 `5.05s`；`src/` 无残留 `pitchReturnRate` 引用）。
- **远端无头 Chromium 实测（`http://127.0.0.1:5183`）**：
  - 控制台 / 页面 / WebGL 报错：**`0`**。
  - **桌面 `1280×720` 即松即停与姿态保持**：
    - `KeyW` 爬升松开后：`pitchDeg: 21.5°`、`pitchRate: 0.0157 → 0`，静置 `1.8s` 后仍稳停 **`21.5°`**；
    - `KeyS` 俯冲松开后：`pitchDeg: -17.5°`、`pitchRate: -0.0557 → 0`，静置 `1.8s` 后仍稳停 **`-17.6°`**。
  - **方向性水平磁吸**：从 `-17.6°` 俯冲轻按 `KeyW` 推回地平线附近松开（`pitchDeg: 3.6°`），`horizonLatchActive: true` 自动触发并平滑吸平至 **`0.0°`**（`pitchRate: 0`）。
  - **`KeyF` 一键回平飞**：爬升 `18.2°` + 侧倾 `13.4°` 下点按 `KeyF`，触发 `autoLevelActive: true` 与提示 `✈️ 自动配平平飞`，收敛至 **`pitchDeg: 0° / rollDeg: 0°`**。
  - **手机横屏 `852×393` & `760×265`**：
    - 标题卡片高度 `334.77px`（`852×393`）与 `214.31px`（`760×265`），均无滚动条；局内 6 个触控控件与顶部中央胶囊 **`0px` 重叠**；
    - 虚拟摇杆上推至 `32°` 松手后静置 `1.5s` 稳停 **`32°`**；双击摇杆中心触发 `autoLevelActive: true` 与 `自动配平平飞` 提示，平滑收敛至 **`pitchDeg: 0° / rollDeg: 0°`**。
- **真机门槛说明**：**尚未在真实物理 iPhone Safari / Android Chrome 上实测方案 A 的即松即停、摇杆横向死区、双击判定窗口及帧率发热**；请在真机确认手感后再决定是否微调 `horizonSnapDeg` / `pitchBrakeDamping` 或进入 **批次 M2（中途岛双岛）**。

## 批次 M1 细节深化（山体断崖 / 战列舰与辅助舰 / 机场与储油区建筑群）

> 按用户要求在推进 M2 之前进一步完善珍珠港地图的山体、舰船与建筑细节，全程保持 `PearlHarborScene` 严格 **4 Draw Call（`+0` DC）**。

- **改动文件**：
  - [src/world/Ocean.ts](src/world/Ocean.ts)：扩展 `ISLAND_FRAGMENT_SHADER` `aKind` `0–4` 分支——`0`（地形玄武岩水平层理、夏威夷 pali 纵向侵蚀槽、山脊顶部橄榄金草色、湿润海岸带）、`1`（椰叶透光）、`2`（3D 雨林树冠自遮蔽）、`3`（建筑混凝土/波纹钢肋理与高光 `pow(NdotH, 28)*0.16`，隔离丛林噪声）、`4`（舰体钢板缝隙、吃水线盐斑与金属高光 `pow(NdotH, 56)*0.40`）。
  - [src/world/Fortifications.ts](src/world/Fortifications.ts)：新增外向 CCW 原语 `addRodXf`、`addLoftedHullXf`、`addGableBuildingXf`，并全面精修 6 类工事及基地/舰队资产——拱顶瓦楞机库（4 道加强肋、天窗带、3 通风帽、防撞红白条、附房、滑门凹槽）、红白格塔台（八角平台、反射玻璃观测舱与窗框、信标灯）、营房与仓库、战机土垒掩体与停放野猫、环形防空炮台（豁口/弹药箱/防盾/消焰锥炮管）、碉堡（斜沿遮阳帽/侧翼防爆墙/入口迂回墙/穹顶观测塔）、真实 X 交叉斜撑钢桁架雷达塔与 `7×4` 偶极子天线阵、14/16 段储油罐（钢箍/锥顶/盘旋扶梯/防渗围堰/架空输油管）、栈桥与门座式吊车、断裂倾覆沉船（中段撕裂、倾覆三联炮塔与三角桅杆），以及 6/7 站放样舰体战列舰（红水线、柚木甲板、4 座背负三联主炮）、驱逐舰与油船，并升级 `512×1024` 跑道纹理。
  - [src/world/PearlHarborTerrain.ts](src/world/PearlHarborTerrain.ts)：地形网格加密至 `N = 148`，雕刻夏威夷 pali 褶皱山脊与玄武岩台阶（西北峰 `155.5m`、北峰 `132.9m`、东峰 `138.3m`、东北雷达台地 `74.0m`），补充多带植被与红棕火山土着色、135 处山谷树冠、48 棵弯曲椰树与 56 处岩礁峭壁；新增 4 片水泥停机坪；完整布置福特岛机场（3 机库/塔台/2 营房/2 仓库/6 掩体野猫）、西岸机场（塔台/3 机库/2 营房/2 仓库/8 掩体野猫）、东南油库区（8 油罐/2 围堰/仓库/营房/2 栈桥/吊车/3 输油管/2 油船）、战列舰泊位（3 栈桥/2 吊车/6 战列舰）与西锚地（1 栈桥/4 驱逐舰）；所有 **12 艘停泊舰船**中心及首尾均通过离岸水深审计（`coastD >= 17.6`）；调整旋转雷达盘挂装高度为 `elev + 32.3` 贴合平台顶面；`renderTacticalBriefingMap` 增加方向太阳晕渲与舰船微缩图标。
- **三角面与构建结果**：
  - `PearlHarborScene`（严格 **4 DC**，esbuild + Node 离线审计）：地形 `22,542` + 跑道停机坪 `90` + 合批工事与舰列 `30,332` + 旋转雷达盘 `316` = **`53,280` Tris**。
  - `npm run typecheck && npm run build`：0 错误通过（`dist/index.html` `1.19 kB` / gzip `0.64 kB`，`dist/assets/index-B5ChXlF2.css` `28.84 kB` / gzip `6.58 kB`，`dist/assets/index-Bukn2LEv.js` `893.18 kB` / gzip `241.68 kB`，耗时 `8.27s`）。
- **远端无头 Chromium 实测（`http://127.0.0.1:5184`）**：
  - 独立 3D 预览器 `m1_pearl_harbor_3d_preview.html`（`800×450` 全 8 视角 + `375×420` 窄屏）：**`0` 控制台/WebGL 错误**，`widgetHeight: 380 <= 450`；`overview`/`fleet` `drawCalls: 7`、`worldTris: 59,636`；`showcase` `drawCalls: 5`、`showcaseTris: 4,058`、6 标签 **`0` 重叠**；`quad` `drawCalls: 28`；2D 海图晕渲与舰船图标清晰，窄屏 `375×420` 底部图例无裁切且工具栏单行横向滚动。
  - 实机 M1 珍珠港关卡：**`0` 控制台/WebGL 错误**；`852×393` 出生 **`calls: 37`、`triangles: 83,016`**（远低于 `45` 软线 / `90` 红线与 `95k` 预算），HUD 7 控件两两 **`0px` 重叠**；`1280×720` 向福特岛与战列舰排飞近 **`calls: 40`、`triangles: 83,022`**；截图复核确认雷达盘贴合底座、无搁浅舰船、无反面或黑块着色异常。
- **真机门槛说明**：**尚未在真实物理 iPhone Safari / Android Chrome 上实测本轮 M1 细节升级后的帧率、发热与手感**；待用户确认满意并真机验收后，再启动 **批次 M2（中途岛双岛）**。

## 批次 M2：中途岛双岛航母决战（双岛机场 / 黑礁与中央浅滩 / 补给船队 / 三波航母决战）

> 对标 `photo-4.jpg`（「中途岛双岛航母决战」）正式接入 `midway_atoll` 关卡，全程保持 `MidwayScene` 严格 **4 Draw Call**，零影响既有 M1 珍珠港与经典海战模式。

- **改动与新增文件**：
  - [src/world/Fortifications.ts](src/world/Fortifications.ts)：新增自由轮货船建造器 `addMooredCargoShip`（6 站放样船体、3 层舰桥与驾驶室暗窗、斜置烟囱、4 货舱盖、2 门架主桅 + 4 吊杆、尾防空炮座）。
  - [src/world/MidwayTerrain.ts](src/world/MidwayTerrain.ts)（新建）：共享高度场与珊瑚礁距离场 `evalMidway`（O(1) 边界早退）、`512×512` `bakeMidwayBathy` 水深贴图、严格 **4 Draw Call** 的 `MidwayScene`（① `N = 148` 裁边地形 + 96 树冠 + 54 椰树 + 44 玄武岩尖岩/礁石；② 砂岛东西跑道 + 东岛东北-西南跑道及水泥停机坪；③ 双机场塔台/机库/营房/仓库/11 架掩体野猫、4 座围堰油罐 + 栈桥吊车输油管、10 座岸防炮台、4 座碉堡、2 座 X 撑雷达塔基座、4 艘友军补给船队（货轮×2 + 油船 + 护航驱逐舰）、4 处沉船残骸；④ `InstancedMesh` 双旋转 SCR-270 雷达天线），以及共享高度场的 2D 战情海图 `drawMidwayBriefingMap`。
  - [src/world/Ocean.ts](src/world/Ocean.ts) & [src/world/PearlHarborTerrain.ts](src/world/PearlHarborTerrain.ts)：`MapId` 扩展 `'midway_atoll'`；`ISLAND_VERTEX_SHADER` 增加 `USE_INSTANCING` 与 `mat3(worldMat)` 法线旋转支持；`Ocean` 惰性初始化并代理中途岛地形、碰撞、水深贴图、炮位与更新销毁；`renderTacticalBriefingMap` 路由至 `drawMidwayBriefingMap`。
  - [src/config/balance.ts](src/config/balance.ts)、[src/gameplay/PickupSystem.ts](src/gameplay/PickupSystem.ts)、[src/gameplay/StageManager.ts](src/gameplay/StageManager.ts)、[src/app/Game.ts](src/app/Game.ts)：新增 `BALANCE.STAGES.MIDWAY_ATOLL`（`baseAttackCenter` 泛化、3 波 / `14` 敌机 / `6` 敌舰）、公开 `spawnSupplyDropAt`；实现中途岛 3 波战役（第 1 波双岛防空 4 零战 + 补给船队空投 → 第 2 波中央浅滩 5 零战 + 东南驱逐舰×2 + 二次空投 → 第 3 波东北机动航母主力编队 `航母 + 巡洋舰 + 驱逐舰×2` + 5 护航零战）；`Game.ts` 接入动态波次总数。
  - [src/ui/Menus.ts](src/ui/Menus.ts)、[src/ui/HUD.ts](src/ui/HUD.ts)、[src/ui/Radar.ts](src/ui/Radar.ts)、[src/ui/ResultsScreen.ts](src/ui/ResultsScreen.ts)、[src/styles/main.css](src/styles/main.css)：新增 `M2 中途岛` 切换按钮、海图弹窗初始标题动态同步、顶部中途岛防线进度胶囊、雷达双跑道/双雷达/浅滩圆环/补给船标记、结算文案及超矮横屏（`760×265` / `852×393`）单行三栏设置紧凑适配。
- **离线审计与构建结果**：
  - `MidwayScene`（严格 **4 DC**，esbuild + Node 审计）：地形 `7,058` + 跑道停机坪 `76` + 合批工事与补给船队 `18,898` + 双实例雷达盘 `316×2 = 632` = **`26,664` Tris**；友军补给船队 4 舰离岸净空 `coastD = 105.3–312.0 >= 18`，波次敌舰 6 艘出生净空 `coastD = 651.0–1024.6 >= 120`；两座栈桥两端分别落岸入海（`SandPier: -42.3..85.8`，`EastPier: -21.9..53.6`）；10 座炮台与 2 座雷达均在干地（已将 `AA-4` 移离油罐围堰），4 处沉船均在水中。
  - `npm run typecheck && npm run build`：0 错误通过（`dist/index.html` `1.19 kB` / gzip `0.64 kB`，`dist/assets/index-kHYZMoTK.css` `29.05 kB` / gzip `6.61 kB`，`dist/assets/index-Cv70Zbiu.js` `923.16 kB` / gzip `251.07 kB`，耗时 `3.88s`）。
- **远端无头 Chromium 实测（`http://127.0.0.1:5185`）**：
  - 独立 3D 预览器 `m2_midway_3d_preview.html`（`800×450` 全 7 视角 + `375×420` 窄屏）：**`0` 控制台/WebGL 错误**，`widgetHeight: 380 <= 450`；`overview` **`7 DC / 26,889 Tris`**，`quad` `28 DC`，`375×420` 单行滚动工具栏与 3×2 底部图例无裁切。
  - 实机 M2 中途岛关卡：**`0` 控制台/WebGL 错误**；标题页 `760×265`（`744×209.70`）与 `852×393`（`785×329.42`）三栏设置单行无溢出无滚动条；`M1 珍珠港` 切换回归正常；海图弹窗初始标题修复复核显示「中途岛双岛 · 2D 战情简报」；`852×393` 出生 **`calls: 32`、`triangles: 52,530`**（`0px` HUD 重叠），`1280×720` 飞近 **`calls: 36`、`triangles: 52,536`**（均远低于 `45` DC / `95k` Tris 预算）。
- **真机门槛说明**：**尚未在真实物理 iPhone Safari / Android Chrome 上实测 M2 关卡帧率、发热与手感**；待用户真机试飞确认后，再启动 **批次 M3（瓜岛丛林峡谷低空穿梭关）**。

## 批次 M3：瓜岛丛林峡谷低空穿梭（隆加河大峡谷 / 240m 防空限高 / 亨德森机场 / 东岸补给站与三波战役）

> 对标 `photo-3.jpg`（「瓜岛丛林峡谷低空穿梭关」）正式接入 `guadalcanal` 关卡，全程保持 `GuadalcanalScene` 严格 **4 Draw Call**，并复用既有 1-DC `FlakSystem`（`+0` DC）实现 `240m` 低空峡谷防空限高机制，零影响既有 M1 珍珠港、M2 中途岛与经典海战模式。

- **新增 / 改动文件**：
  - [src/world/GuadalcanalTerrain.ts](file:///home/antigravity/zhuhong880214/zhuhongGame/src/world/GuadalcanalTerrain.ts)（新建）：共享高度场与水深距离场 `evalGuadalcanal`（O(1) 边界早退）、`512×512` `bakeGuadalcanalBathy` 水深贴图（松石绿隆加河水面与 SW/NW 外礁碎浪）、严格 **4 Draw Call** 的 `GuadalcanalScene`（① `N = 156` 裁边火山雨林山体 + 8 段主河谷与 2 条支谷 + 160 团树冠 + 56 棵椰树 + 52 处玄武岩礁崖；② 亨德森机场主跑道与 2 片 Marston-mat 停机坪；③ 亨德森基地塔台/2 机库/4 营房/2 仓库/2 油罐/6 掩体野猫/4 友军防空炮/2 碉堡、宝塔山雷达塔基座、东岸补给站 3 围堰油罐/3 仓库/碉堡/栈桥/吊车/输油管/停泊货轮与油船、5 座山脊敌军防空阵地、3 处礁岩沉船；④ 宝塔山旋转 SCR-270 雷达天线），以及共享高度场的 2D 战情海图 `drawGuadalcanalBriefingMap`。离线审计发现 `RidgeAA-2`（原 `[205,-325]` `coastD=+5.7` 贴近支谷岸线）与 `RidgeAA-5`（原 `[380,535]` `coastD=-23.3` 近岸）后，已迁至高地干岸 `[340,-210]`（`h=224.3m`）与 `[360,410]`（`h=26.8m`）。
  - [src/world/Ocean.ts](file:///home/antigravity/zhuhong880214/zhuhongGame/src/world/Ocean.ts) & [src/world/PearlHarborTerrain.ts](file:///home/antigravity/zhuhong880214/zhuhongGame/src/world/PearlHarborTerrain.ts)：`MapId` 扩展 `'guadalcanal'`；惰性构建 `GuadalcanalScene` 与水深贴图，代理 `setMapMode`、`getFriendlyAAPositions`、`getTerrainHeightAt`、`isOpenWater`、`update`、`checkIslandCollision`（高度早退提高至 `pos.y <= 310 + entityRadius` 覆盖 `~294m` 主峰）及销毁；`renderTacticalBriefingMap` 路由至 `drawGuadalcanalBriefingMap`。
  - [src/config/balance.ts](file:///home/antigravity/zhuhong880214/zhuhongGame/src/config/balance.ts)、[src/combat/FlakSystem.ts](file:///home/antigravity/zhuhong880214/zhuhongGame/src/combat/FlakSystem.ts)、[src/gameplay/StageManager.ts](file:///home/antigravity/zhuhong880214/zhuhongGame/src/gameplay/StageManager.ts)、[src/app/Game.ts](file:///home/antigravity/zhuhong880214/zhuhongGame/src/app/Game.ts)：新增 `BALANCE.STAGES.GUADALCANAL`（出生 `[-1180,120,860]` / `yaw=-0.82`、限高 `240m` / 防空穹顶中心 `[-120,-20]` / 半径 `1260m` / 宽限 `1.4s`、3 波 / `14` 敌机 / `5` 敌舰）；`FlakSystem.update` 增加可选 `ridgeFlakActive` 参数复用 1-DC 高炮池；`StageManager` 实现 `evaluateCeiling`、`isRidgeFlakFiring` 与三波战役（第 1 波峡谷低空 4 零战 + 谷内空投 → 第 2 波东岸 5 零战 + “东京快车”驱逐舰×2 + 河口空投 → 第 3 波北岸铁底湾 `航母 + 巡洋舰 + 驱逐舰` + 5 护航零战）；`Game.ts` 接入标题页 4 架零战编组、限高评估与 `data-render-stats` / `__GAME_DEBUG__` `aboveCeiling` 字段。
  - [src/ui/Menus.ts](file:///home/antigravity/zhuhong880214/zhuhongGame/src/ui/Menus.ts)、[src/ui/HUD.ts](file:///home/antigravity/zhuhong880214/zhuhongGame/src/ui/HUD.ts)、[src/ui/Radar.ts](file:///home/antigravity/zhuhong880214/zhuhongGame/src/ui/Radar.ts)、[src/ui/ResultsScreen.ts](file:///home/antigravity/zhuhong880214/zhuhongGame/src/ui/ResultsScreen.ts)、[src/styles/main.css](file:///home/antigravity/zhuhong880214/zhuhongGame/src/styles/main.css)：新增 `M3 瓜岛` 按钮与直达 `?stage=guadalcanal` 初始化文案；顶部目标胶囊支持正常状态（`🌴 亨德森机场 100% · 限高240m · 波次 1/3`）与 `.crit` 超高警告（`⚠️ 超高防空锁定 (>240m)！压低进峡谷`）；雷达叠加青色隆加河峡谷折线、亨德森跑道条、宝塔山金点与东岸补给站方块；结算页补齐胜负文案；紧凑横屏（`max-height: 440px / 360px`）微调 padding/gap/字号确保 4 按钮战役栏与画质/支援栏单行完整呈现。
- **离线审计与构建结果**：
  - `GuadalcanalScene`（严格 **4 DC**，esbuild + Node 离线审计 `ALL PASSED`）：地形 `15,914` + 跑道停机坪 `38` + 合批工事/补给舰/山脊高炮/沉船 `14,498` + 旋转雷达盘 `316` = **`30,766` Tris**；隆加河峡谷中心线 40/40 点连续通航（`h = -12.00..-6.20m`、`minCoastD = 51.52`、`y=120m` 最小通航宽度 `300m >= 150m`、峡谷两侧峰值 `111.8–284.0m`、全岛最高峰 `293.7m < 310m`）；东岸栈桥落岸入海（`-32.3..+58.4`）；补给船队 `coastD = 101.7 / 129.2`、第 2/3 波 5 艘敌舰 `coastD = 243.2–581.5`；亨德森机场（`h = 7.60m` 平直）、宝塔山雷达（`24.0m`）、东岸补给站（`6.5m`）与 5 座山脊高炮（`h = 26.8–224.3m`, `coastD <= -85.7`）均位于干地；全部 17 处玩家/敌机/空投出生点地形净空 `>= 62.4m`。
  - `npm run typecheck && npm run build`：0 错误通过（`dist/index.html` `1.19 kB` / gzip `0.64 kB`，`dist/assets/index-CvBvy5QR.css` `29.25 kB` / gzip `6.65 kB`，`dist/assets/index-BLOvhlaW.js` `950.06 kB` / gzip `258.22 kB`，耗时 `5.48s`）。
- **远端无头 Chromium 实测（`http://127.0.0.1:5186`）**：
  - 控制台 / 页面 / WebGL 报错：**`0`**。
  - 独立 3D 预览器 `m3_guadalcanal_3d_preview.html`（`800×450` 全 7 标签 + `375×420` 窄屏）：`widgetHeight: 380 <= 450`；单视图 **`6 DC / 31,100 Tris`**、`quad` `24 DC`；`375×420` 工具栏单行横向滚动，底部 3×2 图例无裁切。
  - 实机 M3 瓜岛关卡：标题页 `760×265`（`744×204.86`）与 `852×393`（`812×328.81`）下 4 按钮战役栏 + 画质 + 支援三栏保持单行、零溢出、零滚动条（`760×265` 沿用现有矮屏规则隐藏眉标）；海图弹窗标题正确显示「瓜岛峡谷 · 2D 战情简报」；`M1 ↔ M2 ↔ M3` 热切换回归正常。
  - **`852×393` 出生 HUD**：7 控件两两 **`0px` 重叠**；4 架零战 + 峡谷空投箱同屏时 `calls: 46`、`triangles: 60,842`（`< 95k`，早期爬升仰视地形峰值 `50 DC`，均远低于 `<= 90` 红线）。
  - **`1280×720` 限高与入峡实测**：爬升至 `>240m`（`249.6–265m`）成功触发 `stage.aboveCeiling: true`、顶部红色警报与无线电提醒；俯冲压低至 `174–175m` 飞入隆加河峡谷后恢复 `stage.aboveCeiling: false`、`calls: 37`、`triangles: 56,342`（`GuadalcanalScene` 始终严格 `4 DC`）。
- **真机门槛说明**：**尚未在真实物理 iPhone Safari / Android Chrome 上实测 M3 瓜岛关卡帧率、发热、240m 限高躲防空体验与触控手感**；不虚构真机数据，等待用户真机试飞确认后再启动 **批次 M4（硫磺岛·火山环形炮台关）**。

## V4 架构演进、岸基拆分隔离、WorkBuddy 协作与批次 M4 / M5

- **V4 最小增量架构（方案 A）与资源安全**：
  - `68d8964` 修复共享 GPU 资源缓存销毁冲突（保护 `Zero` / `Allied` / `Naval` 共享几何与材质不被单实例 `dispose()` 误释放）。
  - `13cd31f` 新增 [src/config/maps.ts](src/config/maps.ts)，分离 `GameMode` 与 `MapId`。
  - `aa6d3fa` 抽离 `ModeRuntime` 与 `AircraftMode`，`Game.ts` 收敛为轻量宿主壳。
- **岸基模式拆分与完全隔离**：
  - `64e5948` 拆分为纯防空 `coastal_aa` 与抢滩防御 `beach_defense`，并暂时隐藏驱逐舰模式入口（保留 `src/modes/DestroyerMode.ts`）。
  - `77fc36e` 新增 [src/config/modeBalance.ts](src/config/modeBalance.ts) 与 [src/modes/coastal/ModeProgress.ts](src/modes/coastal/ModeProgress.ts)，实现三套独立 `localStorage` 存档键、独立 NPC 血量/分值与独立实体池（空战 / 防空 / 抢滩零共享）。
- **WorkBuddy 外包验收合并（`08daad2` → `291bfd9`）**：
  - 新增纯 Web Audio 音效 [src/audio/CoastalSfx.ts](src/audio/CoastalSfx.ts)（6 种合成音、节流、静音切换与释放）。
  - 标题页与岸基 HUD 展示各自独立战绩；岸防重炮初始仰角由 `0.18` 调至 `0.08 rad`；目标标记按宽度纵向避让。
- **批次 M4（硫磺岛 `iwo_jima`，`2651153`）**：
  - 新增 [src/world/IwoJimaTerrain.ts](src/world/IwoJimaTerrain.ts)（`6 DC`：中央火山锥与熔岩湖、两条流动熔岩裂隙、`InstancedMesh` 火山灰烟柱、东北机场、地下指挥所、7 座环形防空炮台与 2D 战情海图）。
  - 3 波战役（14 敌机 / 5 敌舰）与火山口高温区警示（半径 `215m`、`<= 255m`）。
- **批次 M5（冲绳群岛 `okinawa`，`5dd2160`）**：
  - 新增 [src/world/OkinawaTerrain.ts](src/world/OkinawaTerrain.ts)（`4 DC`：庆良间群岛→冲绳主岛→伊江岛跳岛地形、读谷/嘉手纳/伊江三机场、首里山雷达、那霸港、6 座防空炮台与 2D 战情海图）。
  - 3 波跳岛战役（15 敌机 / 6 敌舰，第 3 波决战太平洋航母主力编队）。
- **构建分包优化**：
  - `vite.config.ts` 新增 `manualChunks`，拆分 `three-vendor` 与 `world-terrains`，消除单包 `>900 kB` 告警。
- **空战音效（WorkBuddy `debabe0` → `3a92e11` + `e57c7ac`）**：
  - 新增程序化 Web Audio 音效 [src/audio/AircraftSfx.ts](src/audio/AircraftSfx.ts)（螺旋桨/引擎底噪 + 武器/命中/爆炸/低油告警/节流）与 HUD 静音按钮；暂停时静默引擎底噪，并保证补给包高于地形表面。
- **启动页 C 版「场景热点」与 BGM（`9974f78` / `decaa91` / `08395c2` / `59f44d1`）**：
  - 新增 [src/ui/TitleStage.ts](src/ui/TitleStage.ts)（复用 `world.scene`，零额外 `WebGLRenderer`，战机/高射炮/登陆艇三热点射线拾取与平滑镜头过渡）；[src/ui/Menus.ts](src/ui/Menus.ts) 重构为左上海报标题、右上 `? 帮助 / 设置 / 声音`、底部轮盘式地图滑动条 + `🗺️ 海图` 按钮与右下单个 `开始出击` 按钮，帮助/设置收纳进弹窗。
  - 新增 [src/audio/MenuBgm.ts](src/audio/MenuBgm.ts)（`public/audio/menu-bgm.mp3`，Kevin MacLeod《At Launch》CC BY 4.0，`1.01 MB`，首尾环绕交叉淡化，首次手势 1.5s 淡入循环、音量 `0.42`、进局淡出/切后台暂停不叠音）与 `pacific_skies_sound_v1` 持久化声音双向同步。
- **岸基精细建模与启动页升级（WorkBuddy `76233cd` → `41e9f72`）**：
  - 新增 [src/modes/coastal/CoastalModels.ts](src/modes/coastal/CoastalModels.ts)，将高射炮/岸防重炮/沙袋机枪阵地/LCVP 登陆艇/抢滩步兵升级为合批顶点色精细二战程序化模型，并同步升级启动页 `buildTitleAAGunRig()` 与 `buildLandingCraftGeometry()`。
- **三模式独立战绩与结果页新纪录提示**：
  - 新增 [src/gameplay/AircraftProgress.ts](src/gameplay/AircraftProgress.ts)（独立存档键 `pacific_skies_aircraft_progress_v1`，与岸基存档完全隔离）；空战模式下轮盘地图卡显示金标 `✓` 已通关徽章与单图战绩胶囊；[src/ui/ResultsScreen.ts](src/ui/ResultsScreen.ts) 为空战/高射炮/抢滩三种模式统一展示 `历史最高` 与 `★ 新纪录！` 提示。
- **真机门槛说明**：**物理 iPhone Safari / Android Chrome 的帧率、发热、外放音效/BGM 听感与触控手感仍属未实测**。
