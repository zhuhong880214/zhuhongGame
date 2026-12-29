# 《太平洋长空1942》V4 第一阶段：现有项目只读审计报告

> 审计模式：**READ-ONLY AUDIT（只读审计）**  
> 唯一新增文件：`docs/V4_AUDIT.md`（未修改、删除、移动或重命名任何其他文件；未执行 `npm install`、`npm run build`、`npm run dev` 或任何 Git 写操作）  
> 只读类型检查：确认 `tsconfig.json` 已配置 `"noEmit": true` 后，执行 `./node_modules/.bin/tsc --noEmit --incremental false`，结果：**退出码 0（`TSC_OK`，0 错误，未生成文件）**。

---

### 1. 审计基线

| 项目 | 审计结果 |
| :--- | :--- |
| 当前 Git 分支 | `main`（跟踪 `origin/main`） |
| HEAD Commit | `6263e203e1cb00d9dd0a0069dc1c18805f20f04f`（短 hash：`6263e20`） |
| 工作区状态 | 审计前完全干净（`## main...origin/main`） |
| 未提交修改 | 无（0 个） |
| 未跟踪文件 | 无（0 个） |
| 本地未合并分支 | 无（`git branch --no-merged` 输出为空） |
| 代码归属说明 | 本次审计所引用源码全部来自 `HEAD (6263e20)` |

最近 5 次提交记录：

1. `6263e20` (2026-12-28 10:02:32 +0000) `feat(stage-M3): add Guadalcanal jungle canyon map, 240m flak ceiling, Henderson Field, and 3-wave battle`
2. `1b14cc7` (2026-12-28 05:28:43 +0000) `feat(stage-M2): add Midway Atoll dual-island map, supply convoy, reef shoals, and 3-wave carrier battle`
3. `0267d0d` (2026-12-28 01:26:28 +0000) `feat(stage-M1-detail): enrich Pearl Harbor mountain ridges, naval ships, and base architecture`
4. `456df6a` (2026-12-26 09:10:38 +0000) `feat(flight-controls): implement Scheme A pitch hold, instant brake, horizon snap, and one-tap level-off`
5. `1c42407` (2026-12-26 08:39:41 +0000) `feat(stage-M1): integrate Pearl Harbor 3D map, 6 fortifications, 3-wave defense, and pitch auto-trim`

---

### 2. 项目基本情况

#### 2.1 技术栈与第三方依赖（`package.json`）

| 依赖 | 版本 | 类型 | 用途 |
| :--- | :--- | :--- | :--- |
| `three` | `^0.188.0` | 运行时依赖 | 3D WebGL 渲染、程序化几何、自定义 GLSL ShaderMaterial、`InstancedMesh`、PMREM 环境贴图 |
| `@types/three` | `^0.188.0` | 开发依赖 | Three.js TypeScript 类型定义 |
| `typescript` | `^5.9.3` | 开发依赖 | 严格模式类型检查（`strict: true`、`noUnusedLocals`、`noUnusedParameters`、`noEmit: true`） |
| `vite` | `^6.4.6` | 开发依赖 | 开发服务器与静态构建（`base: './'`，输出 `dist/`） |

项目无外部 UI 框架、无物理引擎、无音频库、无模型加载器（全部模型与贴图均由程序化几何与 Canvas/DataTexture 实时生成，音效仅使用浏览器原生 Web Audio API）。

> **文档一致性提醒**：`package.json:6` 的 `description` 与 `README.md:5-17` 仍停留在早期 V3 阶段 1–2（描述速度 `90 / 155 m/s` 及阶段 3 待启动），实际 `HEAD` 代码已演进至方案 A 飞控（`cruiseSpeed: 24` / `boostSpeed: 42`）、无线电友军支援以及 M1 珍珠港 / M2 中途岛 / M3 瓜岛三套战役地图。

#### 2.2 项目规模

- **TypeScript 文件总数**：**51** 个（`src/` 内 50 个 + `vite.config.ts` 1 个）。
- **JavaScript 文件总数（`.js`/`.mjs`/`.cjs`）**：**0** 个。
- **核心模块目录数**：**10** 个（`src/app`、`src/aircraft`、`src/audio`、`src/combat`、`src/config`、`src/core`、`src/gameplay`、`src/ships`、`src/ui`、`src/world`），另有入口 `src/main.ts` 与样式 `src/styles/main.css`。
- **`src/` 总行数**：**23,687** 行（含 `src/styles/main.css` 1,785 行；代码体量最大单文件为 `src/core/AssetManager.ts` 2,335 行）。
- **自动化测试**：无单元/集成测试目录或测试脚本。

#### 2.3 项目目录结构（忽略 `node_modules`、`dist`、`.git`、`.vite`）

```text
.
├── .github/workflows/deploy.yml
├── docs/
│   ├── SPEC_V3.md
│   └── VISUAL_OPT_PROMPT.md
├── public/
│   └── manifest.webmanifest
├── src/
│   ├── main.ts
│   ├── app/
│   │   ├── Game.ts
│   │   ├── GameLoop.ts
│   │   └── GameState.ts
│   ├── aircraft/
│   │   ├── AircraftCamera.ts
│   │   ├── AircraftController.ts
│   │   ├── EnemyAI.ts
│   │   ├── EnemyAircraft.ts
│   │   ├── FlightModel.ts
│   │   └── PlayerAircraft.ts
│   ├── audio/
│   │   └── RadioSfx.ts
│   ├── combat/
│   │   ├── DamageSystem.ts
│   │   ├── EffectsSystem.ts
│   │   ├── FlakSystem.ts
│   │   ├── LeadCalculator.ts
│   │   ├── MachineGun.ts
│   │   ├── Projectile.ts
│   │   ├── Rocket.ts
│   │   └── WeaponSystem.ts
│   ├── config/
│   │   ├── balance.ts
│   │   └── controls.ts
│   ├── core/
│   │   ├── AssetManager.ts
│   │   ├── EventBus.ts
│   │   ├── Fullscreen.ts
│   │   ├── ObjectPool.ts
│   │   └── QualityManager.ts
│   ├── gameplay/
│   │   ├── AlliedSupportSystem.ts
│   │   ├── FuelSystem.ts
│   │   ├── PickupSystem.ts
│   │   ├── StageManager.ts
│   │   └── SupportInventory.ts
│   ├── ships/
│   │   ├── AntiAircraftTurret.ts
│   │   ├── CarrierBoss.ts
│   │   ├── Ship.ts
│   │   └── ShipModels.ts
│   ├── styles/
│   │   └── main.css
│   ├── ui/
│   │   ├── HUD.ts
│   │   ├── KeyboardControls.ts
│   │   ├── Menus.ts
│   │   ├── Radar.ts
│   │   ├── ResultsScreen.ts
│   │   └── TouchControls.ts
│   └── world/
│       ├── BattlefieldBounds.ts
│       ├── Fortifications.ts
│       ├── GuadalcanalTerrain.ts
│       ├── Lighting.ts
│       ├── MidwayTerrain.ts
│       ├── Ocean.ts
│       ├── PearlHarborTerrain.ts
│       ├── Sky.ts
│       └── World.ts
├── index.html
├── package.json
├── package-lock.json
├── PROGRESS.md
├── README.md
├── tsconfig.json
└── vite.config.ts
```

---

### 3. 游戏运行流程

启动入口与初始化链：

1. `index.html:20` 加载 `/src/main.ts`。
2. `src/main.ts:9` 在 `#app` 节点实例化 `new Game(root)`，并在 `beforeunload` 注册 `game.dispose()`（`src/main.ts:11-13`）。
3. `Game` 构造函数（`src/app/Game.ts:198-314`）按顺序创建并装配全部子系统：
   - 创建 `THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' })`（`Game.ts:207-211`），启用 `SRGBColorSpace` 与 `ACESFilmicToneMapping`（`Game.ts:213-214`，**未启用 `shadowMap`**）。
   - 构建 `World`（内含 `Lighting`、`Sky`、`Ocean`、`BattlefieldBounds`）并按 `stage.mapId` 设置初始地图（`Game.ts:217-218`）。
   - 构建单一 `PlayerAircraft`、`AircraftCamera`、`EffectsSystem`、`WeaponSystem`、`FlakSystem`、`PickupSystem`、`AlliedSupportSystem`（`Game.ts:219-228`）。
   - 预创建固定对象池：5 架 `EnemyAircraft`（`Game.ts:230-232`）与 4 艘敌方 `Ship`（`createStage2Fleet`，`Game.ts:235`）。
   - 构建 UI 与输入：`HUD`（内含 `Radar` 与 `TouchControls`）、`Menus`、`ResultsScreen`、`portraitOverlay`、`KeyboardControls`（`Game.ts:238-303`）。
   - 调用 `bindEvents()` 绑定 `EventBus` 回调、注册 `window.__GAME_DEBUG__` 调试快照函数，并启动 `GameLoop`（`Game.ts:305-314`）。

主循环调用关系（`GameLoop.ts:12-20` → `Game.tick(dt, rawDt)` `Game.ts:674-971`，其中 `dt` 被钳制至 `<= 0.05s`）：

- **`TITLE` 状态**（`Game.ts:675-682`）：仅更新画质采样、旋转玩家螺旋桨、更新海面与舰船尾流时间、更新天空并调用 `renderer.render(...)`。
- **`PAUSED` / `PORTRAIT_PAUSED` / `VICTORY` / `DEFEAT`**（`Game.ts:685-689`）：仅调用 `renderer.render(...)` 保持画面渲染，冻结模拟。
- **`PLAYING` 状态**（`Game.ts:691-970`）：
  1. `QualityManager.update(rawDt, true)` 动态调整渲染分辨率比例。
  2. 读取 `KeyboardControls.getState`、`TouchControls.getState`、`Radar.getTouchLookMode`。
  3. `AlliedSupportSystem.updateInputAndTimers(dt, ...)`（使用未缩放 `dt` 驱动 `0.8s` 长按触发与 `0.5s` 慢动作计时，算出 `simDt`）。
  4. `AircraftController` 合并键鼠/触控指令。
  5. `FuelSystem.update(simDt, ...)`（耗尽且滑翔超时则触发 `fuel` 失败结束）。
  6. `World.evaluateBounds(...)` 评估 `3000m` 战区边界返航引导。
  7. `PlayerAircraft.update(simDt, ...)` → 内部调用 `FlightModel.update(...)` 并更新舵面/桨叶/翼尖拉烟/受损排烟。
  8. `World.update(simDt, ...)` + `updateNavalWakeTime(...)`。
  9. 玩家碰撞检测（海面 `y <= 6m`、`world.checkIslandCollision` 地形+建筑圆柱、`ship.containsPoint` 舰体 OBB）与低空掠海水雾触发。
  10. `EnemyAircraft.update(...)`（传入 `terrainHeightFn` 地形防撞回调）。
  11. `AlliedSupportSystem.updateSim(...)`（友军编队俯冲、护航、防撞、准星避让与离场）。
  12. `Ship.update(...)`（航行避岸、排烟/沉没，并驱动舰载 `AntiAircraftTurret.update`）。
  13. `StageManager.evaluateCeiling(...)`（仅 M3 瓜岛 `240m` 限高防空穹顶判定）。
  14. `FlakSystem.update(..., this.stage.isRidgeFlakFiring)`。
  15. `PickupSystem.update(...)`（降落、45s 保底空投、40m 磁吸拾取）。
  16. `WeaponSystem.update(...)`（玩家机枪/火箭发射、曳光弹/火箭更新、调用 `DamageSystem` 判定命中/爆炸、更新 `LeadCalculator` 提前量）。
  17. `EffectsSystem.update(...)`（烟雾/火球/火花/残骸/水花 5 层 GPU 实例缓冲更新）。
  18. `StageManager.update(...)`（基地扣血、友军岸防炮示踪弹、波次切换与胜利判定）。
  19. `AircraftCamera.update(...)`（跟随、FOV 缩放、短时看左/右/后、震动）。
  20. `HUD.update(dt, ...)`（刷新面板/胶囊/标记/离屏箭头，并调用 `TouchControls` 与 `Radar.update`）。
  21. `renderer.render(this.world.scene, this.chaseCamera.camera)`。

---

### 4. 现有功能清单

| 功能 | 状态分类 | 代码存在 | 调用关系 | 运行接入 | 实际可用性与局限说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 飞机驾驶 | 已实现且已接入运行流程 | `FlightModel.ts`、`PlayerAircraft.ts`、`AircraftController.ts` | `Game.tick` → `PlayerAircraft.update` → `FlightModel.update` | 已接主循环、键盘/触控、战区边界、燃油滑翔 | 支持加速、转向侧倾回正、俯仰即松即停+姿态保持+±7°水平磁吸+`F`/双击回平、俯冲加速/爬升减速；无独立刹车键（减速靠松加速或爬升） |
| 飞机模型 | 已实现且已接入运行流程 | `AssetManager.ts`（玩家/敌机/4 种友军涂装） | 被 `PlayerAircraft`、`EnemyAircraft`、`AlliedSupportSystem` 调用 | 已加入 `world.scene` 并驱动螺旋桨、舵面、枪口闪光、拉烟 | 全部为程序化放样网格，**无外部 GLTF/GLB 模型加载器** |
| 相机 | 已实现且已接入运行流程 | `AircraftCamera.ts` | `Game.tick` → `chaseCamera.setLookMode/update` | 已接主循环、`Q/E/C` 与雷达环绕触控按钮 | 弹簧阻尼追尾、加速 FOV 切换、震动反馈、看左/看右/看后不改变航向 |
| 武器 | 已实现且已接入运行流程 | `MachineGun.ts`、`Rocket.ts`、`WeaponSystem.ts` | `Game.tick` → `weapons.update` | 已接 `Space`/`R` 与右下触控双键 | 机枪 12 发/秒过热冷却；无制导火箭 6 发自动装填；舰载/岸防炮仅 AI 使用，无玩家舰炮或防空炮 |
| 目标 | 已实现且已接入运行流程 | `EnemyAircraft.ts`、`Ship.ts`、`CarrierBoss.ts` | `Game` 预建 5 敌机 + 4 敌舰池，由 `StageManager` 按波次激活 | 已接主循环、HUD 标记与雷达 | 舰船仅为敌方目标或地形中静态停泊装饰船，**无玩家驾驶舰船功能** |
| 弹道 | 已实现且已接入运行流程 | `WeaponSystem.ts`、`Projectile.ts`、`LeadCalculator.ts` | `WeaponSystem.update` 更新位置、水花及提前量 | 已接主循环并 1-DC/3-InstancedMesh 渲染 | 含二次方程弹道提前量；为直线匀速积分（无重力下坠），**不与地形山体及静态建筑碰撞** |
| 碰撞 | 部分实现 | `DamageSystem.ts`、`Ship.ts`、`Ocean.ts`、`Game.ts` | `Game.tick` 与 `WeaponSystem.update` 调用 | 已接主循环 | 玩家对海面/地形/建筑圆柱/舰体 OBB、子弹线段对飞机球体与舰体 OBB、火箭范围爆炸均已接入；**缺口**：① 子弹/火箭穿山穿建筑；② `applyBounce(28)` 撞山反弹固定抬升至 `28m`，高海拔山体易穿模；③ 补给箱降落不检测地形高度 |
| 伤害 | 已实现且已接入运行流程 | `DamageSystem.ts`、`PlayerAircraft.ts`、`EnemyAircraft.ts`、`Ship.ts` | `WeaponSystem`/`FlakSystem`/`Game.tick` → `EventBus` | 已接主循环、HP 条、结算与基地扣血 | 受击火花、受损烟雾、击毁得分（友军半价）、基地 HP 归零失败均已闭环 |
| AI | 已实现且已接入运行流程 | `EnemyAircraft.ts`、`Ship.ts`、`AntiAircraftTurret.ts`、`AlliedSupportSystem.ts` | `Game.tick` 逐帧驱动 | 已接主循环 | 敌机 8 态 FSM（含地形防撞）、舰船避岸巡航、防空炮塔索敌开火、友军 3 档僚机 AI 均已运行；注：`EnemyAI.ts` 的 `EnemyAIDecision` 接口无引用，敌机/炮塔射击无山体视线遮挡 |
| 场景 | 已实现且已接入运行流程 | `Ocean.ts`、`Sky.ts`、`Lighting.ts`、`BattlefieldBounds.ts`、`Fortifications.ts`、`PearlHarborTerrain.ts`、`MidwayTerrain.ts`、`GuadalcanalTerrain.ts` | `World` 管理并在 `Game.tick` 更新 | 已接主循环与标题页地图切换 | 含经典 4 岛、M1 珍珠港、M2 中途岛、M3 瓜岛（均 4 DC 静态合批地形 + `512×512` 水深贴图 + 2D 战情海图）与 `3000m` 边界返航 |
| HUD | 已实现且已接入运行流程 | `HUD.ts`、`Radar.ts`、`TouchControls.ts`、`Menus.ts`、`ResultsScreen.ts` | `Game.tick` → `hud.update` | 已接 DOM 与事件回调 | 速度/高度/敌数/得分/燃油/HP/过热/火箭/友军呼叫/顶部波次与限高胶囊/目标标记防重叠/离屏箭头/Heading-Up 雷达完整可用 |
| 输入 | 部分实现 | `KeyboardControls.ts`、`TouchControls.ts`、`Radar.ts` | `Game.tick` → `AircraftController` | 键盘与触控已完整接入 | 键盘含 IME 组合防锁与 `Meta` 清键保护，触控含多点 `PointerEvent` 与零触点复位；**桌面鼠标飞控/准星瞄准/左键开火尚未实现**（鼠标仅可操作屏上触控按钮） |
| 音效 | 部分实现 | `src/audio/RadioSfx.ts` | 仅 `AlliedSupportSystem.ts` 调用 | 已接无线电呼叫交互 | 仅实现 3 个 Web Audio 无线电提示音（按住咔嗒、触发静电+和弦、拒绝双音）；**发动机、机枪、火箭、命中、防空、爆炸与背景音乐均为尚未实现** |
| 友军支援与支付接口 | 玩法已实现；支付仅有占位代码 | `AlliedSupportSystem.ts`、`SupportInventory.ts` | `Game.tick` 驱动；`Menus` 调用 `requestSupportPackPurchaseStub` | 玩法与本地库存已接运行流程 | 三档支援（免费/银翼/金翼）与 `localStorage` 模拟已可用；真实支付 `requestSupportPackPurchaseStub` 明确为本地占位 stub（无网络请求） |

---

### 5. 核心源码证据

| 功能 | 文件路径 | 类 / 函数 | 行号 | 调用位置 | 证据说明 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| 启动入口 | `src/main.ts` | 模块顶层 `new Game(root)` | 9-13 | `index.html:20` | 挂载到 `#app` 并在 `beforeunload` 调 `game.dispose()` |
| 帧循环 | `src/app/GameLoop.ts` | `GameLoop.tick` | 12-20 | `Game.ts:313` | `requestAnimationFrame` 驱动，钳制 `dt <= 0.05` 并传 `rawDt` |
| 主调度 | `src/app/Game.ts` | `Game.tick` | 674-971 | `GameLoop.ts:18` | 统一驱动输入、物理、AI、碰撞、武器、特效、关卡与渲染 |
| 飞控物理 | `src/aircraft/FlightModel.ts` | `FlightModel.update` / `applyBounce` | 89-263 / 268-281 | `PlayerAircraft.ts:86, 207` | 方案 A 俯仰姿态保持、刹停阻尼、`±7°` 磁吸、一键回平 |
| 玩家机体 | `src/aircraft/PlayerAircraft.ts` | `PlayerAircraft.update` / `applyDamage` | 62-167 / 197-215 | `Game.ts:743, 795` | 同步 `FlightModel`、舵面/螺旋桨/翼尖烟/受损烟与无敌帧 |
| 追尾相机 | `src/aircraft/AircraftCamera.ts` | `AircraftCamera.update` / `computeTargets` | 59-142 | `Game.ts:909-910` | 阻尼追尾、`boostFov`、`front/left/right/back` 四视角 |
| 敌机 AI | `src/aircraft/EnemyAircraft.ts` | `EnemyAircraft.update` | 137-353 | `Game.ts:816` | 8 态 FSM、地形高度净空避撞与机枪散射射击 |
| 孤立类型 | `src/aircraft/EnemyAI.ts` | `EnemyAIDecision` | 11-17 | 无外部引用 | 定义但未被 `EnemyAircraft.ts` 或其他模块使用 |
| 武器与弹道 | `src/combat/WeaponSystem.ts` | `WeaponSystem.update` | 254-428 | `Game.ts:871` | 机枪/火箭状态机、1-DC 曳光弹、3-`InstancedMesh` 火箭与提前量更新 |
| 命中与爆炸 | `src/combat/DamageSystem.ts` | `checkProjectileHit` / `applyRocketBlast` | 48-226 | `WeaponSystem.ts:331, 396` | 扫掠线段对球体碰撞、舰体 OBB、火箭范围伤害与事件发射 |
| 提前量解算 | `src/combat/LeadCalculator.ts` | `computeLeadPoint` | 15-59 | `WeaponSystem.ts:508`、`AlliedSupportSystem.ts:17` | 二次方程精确求解拦截点 |
| 敌舰与炮塔 | `src/ships/Ship.ts` / `AntiAircraftTurret.ts` | `Ship.update` / `containsPoint` / `turret.update` | `Ship.ts:139-242` / `Turret.ts:46-83` | `Game.ts:841` | 避岸巡航、烟囱排烟、沉没动画、OBB 碰撞与防空炮塔旋转 |
| 关卡导演 | `src/gameplay/StageManager.ts` | `evaluateCeiling` / `update` | 368-515 | `Game.ts:852, 892` | 管理 M1/M2/M3 三波敌军、基地血量、岸防高炮与 M3 `240m` 限高 |
| 友军支援 | `src/gameplay/AlliedSupportSystem.ts` | `AlliedSupportSystem` | 97-938 | `Game.ts:702, 827` | 0.8s 长按触发、0.5s 慢动作、3 档编队 AI 与 2-DC/涂装合批 |
| 支付占位 | `src/gameplay/SupportInventory.ts` | `requestSupportPackPurchaseStub` | 157-178 | `Game.ts:398, 401-402` | 纯本地加库存，含 `TODO(payment-integration)` 注释 |
| 地图管理 | `src/world/Ocean.ts` | `setMapMode` / `checkIslandCollision` | 1188-1365 | `World.ts:30, 51` | 惰性构建 3 套战役地形，切换时隐藏而不释放旧地图 GPU 资源 |
| 共享资源销毁 | `src/core/AssetManager.ts` / `src/ships/ShipModels.ts` | `disposeObject3D` / `invalidateSharedNavalCacheIfTouched` | `AssetManager.ts:2292-2335` / `ShipModels.ts:1188-1209` | `EnemyAircraft.ts:383`、`Ship.ts:261`、`PickupSystem.ts:240` | 销毁单个实体时会释放并清空共享几何/材质/贴图缓存 |
| 无线电音效 | `src/audio/RadioSfx.ts` | `playRadioHoldStartSfx` / `playRadioSupportTriggerSfx` / `playRadioDeniedSfx` | 42-162 | `AlliedSupportSystem.ts:220-280` | 项目唯一音频模块；单例 `audioCtx` 无释放函数 |
| 输入控制 | `src/ui/KeyboardControls.ts` / `TouchControls.ts` | `getState` / `onWindowTouchEnd` | `KB:180-207` / `TC:157-201` | `Game.ts:696-697` | 仅键盘与触屏；无原生鼠标飞控/开火绑定 |
| 布局读取 | `src/ui/HUD.ts` / `TouchControls.ts` | `HUD.update` / `syncExternalHighlights` | `HUD:506-511` / `TC:536` | `Game.ts:918` | 写入 DOM 后每帧共 7 次 `getBoundingClientRect()` |

关键调用链示例（玩家开火击中敌机）：
`index.html:20` → `src/main.ts:9 (new Game)` → `GameLoop.tick` → `Game.tick:696` (`KeyboardControls.getState` / `TouchControls.getState`) → `AircraftController.getState:69` → `WeaponSystem.update:254` → `MachineGun.update:23` → `WeaponSystem.spawnProjectile:452` → `DamageSystem.checkProjectileHit:48` → `EnemyAircraft.applyDamage:358` → `EventBus.emit('enemyDestroyed')` → `Game.bindEvents` 回调更新得分与 `HUD.showToast`。

---

### 6. 架构风险

#### 高风险（必须在 V4 开发前处理）

1. **`Game.ts` 上帝类高度耦合单一空战玩法与固定实体池**
   - **文件与证据**：`src/app/Game.ts`（1,071 行），`115-133`、`218-235`、`674-971`。
   - **说明**：`Game` 直接持有并硬编码单个 `PlayerAircraft`、`AircraftCamera`、`AircraftController`、固定 5 架 `EnemyAircraft` 与 4 艘 `Ship`、`FuelSystem`、全部 UI 组件与主循环调度，并兼任标题页状态同步、结算汇总、调试接口与分辨率管理。
   - **影响范围**：任何新增玩家载体或战斗规则都会直接侵入 `Game.ts`，导致分支膨胀与回归风险上升。
   - **是否必须在 V4 开发前处理**：**是**。

2. **战役/地图模式 `mapId` 分支硬编码扩散至 8 个文件**
   - **文件与证据**：`Ocean.ts`、`PearlHarborTerrain.ts:945-977`、`StageManager.ts:15, 63-130, 369-422`、`Game.ts:362`、`Menus.ts:34-42, 133-152, 256, 325`、`HUD.ts:407`、`Radar.ts:331`、`ResultsScreen.ts:84, 95`。
   - **说明**：新增一个地图或模式需要同时修改 8 个模块的 `if/else` 链条，缺少统一注册表或接口契约。
   - **影响范围**：新关卡、模式组合与 UI 文案联动易遗漏（历史上 M2 曾出现海图弹窗标题硬编码漏改）。
   - **是否必须在 V4 开发前处理**：**是**。

3. **共享 GPU 资源缓存与单实体 `dispose()` 语义冲突**
   - **文件与证据**：`src/core/AssetManager.ts:2292-2335`（`disposeObject3D`）、`src/ships/ShipModels.ts:1188-1209`（`invalidateSharedNavalCacheIfTouched`）、调用方 `EnemyAircraft.ts:383`、`Ship.ts:261`。
   - **说明**：敌机与舰船实例复用同一份缓存的 `BufferGeometry`/`Material`/`Texture`，但每个实例的 `dispose()` 都会调用 `disposeObject3D(this.rig.root)`，无引用计数保护；销毁单个敌机或单艘舰船会直接释放仍在场景中存活的其他实例正在使用的 GPU 资源并清空缓存指针。
   - **影响范围**：目前仅在页面卸载 `Game.dispose()` 时全量销毁所以未暴露；一旦 V4 在运行中动态切换模式或局部生成/销毁实体，将立即引发渲染黑屏或 WebGL 报错。
   - **是否必须在 V4 开发前处理**：**是**。

#### 中风险（建议前置或在相关扩展前处理）

4. **HUD 每帧 7 次 `getBoundingClientRect()` 引发潜在强制同步布局重排**
   - **文件与证据**：`src/ui/HUD.ts:410-511`（先修改多处 `textContent`/`style` 再连续读取 6 个控件 rect）、`src/ui/TouchControls.ts:536`（键盘/非拖拽态每帧读取摇杆 rect）。
   - **影响范围**：中低端手机浏览器主线程每帧触发 Layout Thrashing，增加掉帧与发热风险。
   - **是否必须在 V4 开发前处理**：强烈建议前置优化（非绝对功能阻断）。

5. **弹道/视线/反弹/空投缺少统一地形高度约束**
   - **文件与证据**：`WeaponSystem.ts:317-334, 368-408`（子弹/火箭仅判 `y <= 0.35 / 1.5` 与目标体，不判地形/建筑）；`EnemyAircraft.ts:336-352` 与 `AntiAircraftTurret.ts:46-83`（无地形视线遮挡）；`PlayerAircraft.ts:207` → `FlightModel.ts:268-270`（`applyBounce(28)` 固定抬至 `28m`，高于 `28m` 的山体处碰撞反弹会陷在山体内）；`PickupSystem.ts:185-187`（补给箱最低停留在海面 `28m`，不查地形高度）。
   - **影响范围**：在瓜岛峡谷等高海拔山地关卡会出现穿山射击、山体挡不住高炮/视线与空投箱没入山体现象。
   - **是否必须在 V4 开发前处理**：否（但在扩展涉及山地/岸防掩体的玩法前应处理）。

6. **首次切图主线程同步 CPU 烘焙且旧地图 GPU 资源永不卸载**
   - **文件与证据**：`Ocean.ts:1192-1204`（首次切换至 `pearl_harbor`/`midway_atoll`/`guadalcanal` 时同步执行 `512×512` FBM/SDF 烘焙与网格生成，切换后旧场景仅 `visible = false`，不释放）；`Menus.ts:102-106`（海图弹窗打开时 `resize` 无防抖同步重绘 `160×160×3` 高度场）。
   - **影响范围**：低端手机首次切图可能出现瞬时卡顿，频繁切图会叠加 3 套地形顶点缓冲与 `512×512` 水深贴图显存。
   - **是否必须在 V4 开发前处理**：否（建议多地图继续增长前处理）。

7. **补给箱未合批/未共享几何材质**
   - **文件与证据**：`src/gameplay/PickupSystem.ts:23-81`（每个补给箱 `createParachuteCrateMesh()` 独立创建 8 个 Mesh、独立 Geometry 与 Material；5 个同时可见时额外产生 40 DC）。
   - **影响范围**：满额掉落时显著抬高移动端 Draw Call。
   - **是否必须在 V4 开发前处理**：否（择机共享几何材质或合批即可）。

8. **超大单文件与地形数学函数 5 处重复**
   - **文件与证据**：`AssetManager.ts`（2,335 行）、`EffectsSystem.ts`（1,462 行）、`Fortifications.ts`（1,437 行）、`Ocean.ts`（1,421 行）；`hash2`/`vnoise2`/`fbm2`/`ridged2` 在 `PearlHarborTerrain.ts:76-110`、`MidwayTerrain.ts:112-146`、`GuadalcanalTerrain.ts:133-167`、`Ocean.ts:510-551`、`Sky.ts:230-251` 重复定义，`distToSegment`/`toLocalXZ`/`rectSDF` 在中途岛与瓜岛地形重复定义。
   - **影响范围**：代码维护与一致性成本升高（改动噪声或地形工具需同步多处）。
   - **是否必须在 V4 开发前处理**：否。

#### 低风险

9. **3 条类型级循环引用**
   - **文件与证据**：通过静态正则扫描确认存在 3 条包含 `import type` 的循环：`AssetManager.ts -> ShipModels.ts -> Ship.ts -> AntiAircraftTurret.ts -> ShipModels.ts` 及对应缩短环路；**运行时（非 type）循环依赖为 0**。
   - **影响范围**：当前无打包/初始化错误，但后续若误改为值引用可能引发初始化顺序问题。
   - **是否必须在 V4 开发前处理**：否。

10. **未使用符号、`localStorage` 分散、音频上下文未释放与文档滞后**
    - **文件与证据**：`EventBus.ts:8` `boundaryWarning` 全仓无 emit/on；`EnemyAI.ts:11-17` `EnemyAIDecision` 无引用；`RadioSfx.ts:3` 单例 `audioCtx` 在 `Game.dispose()` 中未被 `close()`；3 个持久化键分散在 `StageManager.ts:11`、`SupportInventory.ts:6`、`QualityManager.ts:47`；`README.md` 与 `package.json` description 滞后于代码现状。
    - **影响范围**：可读性与微小资源卫生问题。
    - **是否必须在 V4 开发前处理**：否。

11. **低画质档仍启用 MSAA 且无阴影通道**
    - **文件与证据**：`Game.ts:209` `antialias: true` 在 `low` 档下同样生效（WebGL 上下文创建后不可动态关闭）；全仓未启用 `shadowMap` / `castShadow`。
    - **影响范围**：低端机片元抗锯齿开销固定存在；同时地面/舰体缺少投影层次（对低端机则是省性能取舍）。
    - **是否必须在 V4 开发前处理**：否。

---

### 7. 性能现状

#### 7.1 源码能够确认的事实

- **模型与资源加载**：零外部模型/贴图/音频网络请求；飞机、舰船、地形、工事、云层与跑道贴图均为启动或切图时纯 JS/Canvas 程序化生成。
- **实例化与合批策略**：
  - `EffectsSystem.ts`：5 层独立 GPU 实例化层（烟雾/火球/火花/残骸/水花，无活跃粒子时隐藏 `visible = false`）。
  - `FlakSystem.ts`：1 个 GPU 实例化公告板层（空闲隐藏）。
  - `WeaponSystem.ts`：曳光弹 1 层 GPU 实例化；火箭 3 个共享 `InstancedMesh`（上限 16 枚）。
  - `Sky.ts`：积云 1 层 GPU 实例化，按相机位移 `> 18m`（`distanceToSquared > 324`）触发无分配插入排序。
  - `AlliedSupportSystem.ts`：4 套涂装每套 2 个 `InstancedMesh`（机身 + 桨盘）。
  - `PearlHarborTerrain.ts` / `MidwayTerrain.ts` / `GuadalcanalTerrain.ts`：各自封装为 4 个网格/实例网格 Draw Call（地形 / 跑道 / 合批建筑舰船 / 旋转雷达盘）。
  - `PickupSystem.ts`：未共享未合批，每活跃补给箱 8 个独立 `Mesh`（上限 5 个）。
  - `Ship.ts` / `AntiAircraftTurret.ts`：跨舰共享几何与材质，但每艘舰和每座炮塔仍为独立 `Mesh`（未做跨舰实例化）。
- **光照与阴影**：`Lighting.ts` 使用 1 盏 `HemisphereLight` + 1 盏 `DirectionalLight` + 启动时一次性烘焙的 PMREM 环境贴图；无动态阴影贴图。
- **海洋渲染**：`Ocean.ts` 为 `60×60` 顶点的平移吸附网格（顶点波高 2 组正弦涌浪），片元着色器每像素调用 3 次 `waveField()`（差分法线），并在地形模式采样 `512×512` 全局水深贴图；`low` 画质（`uSimpleOcean = 1`）关闭细波纹、焦散与额外浪花。
- **对象池与 GC 控制**：`WeaponSystem`（弹丸/火箭）、`FlakSystem`、`EffectsSystem` 均采用固定数组/对象池及复用 `tmp*` 向量，减少热路径堆分配。
- **已知潜在开销点**：`HUD.ts` + `TouchControls.ts` 每帧 7 次 `getBoundingClientRect()`；`Ocean.ts` 切换地图不释放旧地形 GPU 资源；`Game.ts` 硬编码 `antialias: true`。

#### 7.2 基于源码的推测

- 在移动端中低端 GPU 上，**海面片元填充率**（全屏大部分像素执行 3 次 `waveField()` 噪声计算 + 硬件 MSAA）以及**主线程每帧 7 次同步 DOM 布局读取**是最可能成为帧率与发热瓶颈的环节。
- 在同一会话内连续切换 M1/M2/M3 三张战役地图后，常驻显存会叠加三份 `512×512` 水深贴图及对应地形/工事顶点缓冲。
- 极端情况下 5 个降落伞补给箱同时在视锥内时，未合批的补给箱会额外带来约 40 个 Draw Call。

#### 7.3 未实测，需要后续验证的指标

本轮为纯只读源码审计，未启动开发服务器、未执行构建、未在浏览器或物理设备上采样运行，以下指标统一标注为：

- **桌面端与物理手机 FPS**：**未实测，需要后续验证**
- **实际运行 Draw Call 峰值与曲线**：**未实测，需要后续验证**
- **GPU 占用与片元着色器耗时**：**未实测，需要后续验证**
- **JS 堆内存与 WebGL 显存峰值（含切图后变化）**：**未实测，需要后续验证**
- **真实 iPhone / Android 长时间运行发热与 `QualityManager` 动态降级实际效果**：**未实测，需要后续验证**

---

### 8. 当前项目完成度判断

- **最成熟的系统**：
  - 街机飞行手感与追尾视角（`FlightModel` 方案 A + `AircraftCamera` + `TouchControls` 摇杆与防卡键保护）。
  - GPU 实例化战斗特效、曳光弹、云层与 4-DC 程序化战役地图资产管线（`EffectsSystem`、`FlakSystem`、`Sky`、`Fortifications` 及 M1/M2/M3 三张地形）。
  - 移动端横屏 `vmin` / `safe-area-inset` 适配 HUD、防重叠目标标记与 Heading-Up 雷达。
- **最薄弱的系统**：
  - 音频系统（仅无线电支援音，完全缺乏发动机/枪炮/命中/爆炸/环境音）。
  - 桌面端鼠标操作（未实现鼠标驾驶/瞄准/开火）。
  - 多模式/多地图架构解耦与共享 GPU 资产引用计数生命周期管理。
  - 地形与弹道/视线/空投/反弹的高度一致性，以及自动化测试覆盖（目前为 0）。
- **最值得保留的代码**：
  - `src/aircraft/FlightModel.ts` 与 `src/aircraft/AircraftCamera.ts`（经多轮打磨的街机手感核心）。
  - `src/combat/LeadCalculator.ts`、`MachineGun.ts`、`Rocket.ts`、`EffectsSystem.ts`、`FlakSystem.ts`（精简可靠、低 Draw Call 开销）。
  - `src/world/Fortifications.ts` 与 M1/M2/M3 地形heightfield 及 `bake*Bathy` 算法。
  - `src/core/QualityManager.ts`、`src/ui/KeyboardControls.ts`、`src/ui/TouchControls.ts` 中的多端容错与防锁死逻辑。

---

### 9. 审计结论

1. **当前项目是否具备继续扩展的基础？**  
   **具备**。TypeScript 严格模式 0 错误，运行时零循环依赖，核心飞行、武器、AI、特效和 3 套 4-DC 战役地图已构成完整可运行的纯前端 3D 底座；但在接入新玩法模式前必须先解决 `Game.ts` 解耦、`mapId` 硬编码扩散和共享缓存销毁问题。

2. **飞机模式有哪些部分必须保护，避免 V4 开发破坏？**  
   - `FlightModel.ts` 方案 A 参数与行为（即松即停、姿态保持、`±7°` 方向性磁吸、`F`/双击摇杆一键回平、碰撞弹跳恢复窗口）。
   - `AircraftCamera.ts` 追尾构图与 `Q/E/C` 仅切视角不改航向的语义。
   - `KeyboardControls.ts`（IME 组合防锁、`Meta` 清键、`Last-Input-Wins`）与 `TouchControls.ts`（模拟摇杆死区、零触点强制回中、多点触控隔离）。
   - `src/styles/main.css` 已验证的手机横屏 `vmin` / `safe-area-inset` 六控件 + 支援键 + 顶部胶囊不重叠布局。
   - `AlliedSupportSystem.ts` 三档友军支援玩法、半价计分规则与 `localStorage` 模拟库存行为。
   - M1/M2/M3 既有的 4-DC 地形高度场、`Ocean.ts` 宏观涌浪同步公式（舰船 V 形航迹依赖）与 2D 战情海图。

3. **目前最明显的三个技术风险是什么？**  
   1. `Game.ts`（1,071 行）将单一飞机玩法、固定实体池与主循环强耦合（扩展新模式阻断风险）。
   2. `mapId` 分支硬编码扩散至 8 个文件，缺少统一的关卡/模式抽象（回归与漏改风险）。
   3. `AssetManager.disposeObject3D` 与 `ShipModels` 缓存无引用计数保护，局部销毁单实体会导致其他存活实体贴图/几何失效（运行期崩溃/黑屏风险）。

4. **还有哪些关键信息无法从源码确认？**  
   - 物理 iPhone Safari / Android Chrome 上的真实 FPS、发热曲线、内存/显存占用与触控多指手感。
   - `RadioSfx.ts` Web Audio 上下文在真实 iOS Safari 静音键、前后台切换与耳机拔插后的解锁与恢复表现。
   - PWA「添加到主屏幕」全屏模式在各版本 iOS/Android 上的安全区实际留白。
   - 连续切换 M1/M2/M3 地图后的实际 WebGL 显存增量与主线程同步烘焙卡顿毫秒数。
   - 真实玩家对当前降低后的速度数值（`24 / 42 m/s`）与 M3 瓜岛 `240m` 限高机制的平衡反馈。

---

### 10. 下一轮审计建议

本轮不直接制定开发或重构方案，建议下一轮围绕以下问题继续核查与验证：

1. **物理真机基准采样**：在目标 iPhone Safari 与 Android Chrome 上采样 M1/M2/M3 与经典海战的真实 FPS、Draw Call、温度与 `QualityManager` 降级行为，核实海面片元开销与 `HUD.ts` 每帧 7 次 `getBoundingClientRect()` 的实际耗时占比。
2. **输入与音频现状核查**：明确桌面端是否需要鼠标瞄准/飞控，以及战斗音效（引擎/枪炮/爆炸/受击）在无外部音频文件前提下是否继续沿用 Web Audio 合成策略。
3. **实体/地图生命周期边界确认**：确认未来多模式切换时是采用「全场景重建」还是「场景常驻按需卸载」，以便评估共享缓存引用计数改造范围。
4. **地形碰撞与视线需求边界确认**：评估山地掩体遮挡射击、补给箱贴地高度与高海拔撞山反弹高度修正的优先级。
5. **文档与配置基线校准**：确认是否同步更新过时的 `README.md`、`package.json` 描述以及 `docs/SPEC_V3.md` 中的旧数值说明。
