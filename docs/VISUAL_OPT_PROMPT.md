# 《太平洋长空 1942》视觉优化开发提示词（Mobile-First WebGL2 版）

> 本文档为参考 [V3.1 完整开发提示词](https://github.com/zhuhong880214/zhuhongGame) 结合本项目真实工程结构、AI 工程能力与手机浏览器 WebGL2 性能边界收敛后的执行规范。

你是一名资深 Three.js 图形与移动端 WebGL 性能工程师。请基于当前已有的《太平洋长空 1942》（Three.js + Vite + TypeScript）工程，进行**分批次增量视觉升级**。

---

## 一、核心约束与硬性要求（必须严格遵守）

1. **只优化视觉与渲染性能，不破坏已有玩法与操作**：
   - 不得改动 `src/config/balance.ts` 中已调好的飞机速度、武器伤害、燃油与 AI 逻辑。
   - 不得破坏现有移动端 HUD 布局（34vmin 模拟摇杆、右上独立加速键、四行信息面板、安全区适配与全屏 PWA）。
   - 不得因画质或帧率自适应逻辑改变 `deltaTime` 物理模拟速度。
2. **手机浏览器性能红线（以 iPhone Safari / 中端 Android Chrome 稳跑 45–60 FPS、30 FPS 保底为目标）**：
   - **默认禁用**：`EffectComposer` / 全屏后处理（Bloom/SSAO/SSR/景深/动态模糊）、体积云、体积光、实时海面平面反射（Planar Reflection）、全场实时 ShadowMap、真实流体模拟。
   - **Draw Call 预算**：常规战斗中画质 `renderer.info.render.calls <= 90`（低画质 `<= 60`）。
   - **三角面预算**：同屏活跃三角面 `<= 60,000`（玩家机 1.5k–4k，敌机 0.8k–2k，驱逐舰/巡洋舰 1.5k–3k，航母 3k–6k）。
   - **显存与 GC**：程序化纹理分辨率控制在 `256–512px`（玩家机主贴图最高 `1024px`），所有纹理/几何体/材质必须复用并在 `dispose()` 释放；渲染主循环内零每帧 `new Vector3 / Matrix4 / Material` 分配。
3. **资产务实原则**：
   - 所有视觉升级以**程序化工业几何体 + 轻量自定义 GLSL Shader + 程序化 Canvas PBR 贴图（Color / Roughness / Bump 或 Normal）**实现，消除“纯色方块/塑料玩具”感。
   - 在 `src/core/AssetManager.ts` 预留可选外部 `.glb` 异步加载接口与失败回退机制，但默认不依赖任何外部大文件即可离线/秒开运行。

### 补充 4 条硬要求（必须严格执行）

1. **批次 A 拆两步，每步单独验收**：
   - **A1**：只做光影管线（`ACESFilmicToneMapping` + 程序化 `PMREMGenerator` 环境反射贴图）+ **GLSL 正午太平洋海面**。
   - **A2**：再做大气天空 Shader、柔边广告牌云层与重塑火山岛屿。
2. **每批/每步一个独立 git commit**：提交信息写清批次号（如 `feat(visual-A1): ...`），改坏可随时单步回滚。
3. **色彩定调**：**正午太平洋，饱和但不刺眼**，参考 *Sky Gamblers: Storm Raiders* 的清爽海天配色；**严禁灰蒙蒙与高光过曝**。
4. **真机门槛**：每步完成后必须报告 Draw Call、三角面、构建结果和截图，明确标注真机状态；用户将在 **iPhone 横屏** 实测帧率与发热，确认流畅后才进入下一步，**严禁虚构真机数据**。

---

## 二、分批次优化内容（按性价比排序，严格逐批验收）

### 批次 A1：光影管线（ACES + PMREM）+ GLSL 正午太平洋海面
1. **渲染管线与环境光照（`src/app/Game.ts`、`src/world/Lighting.ts`、`src/world/World.ts`）**：
   - 开启 `THREE.ACESFilmicToneMapping`，微调 `toneMappingExposure`（约 `1.05`），避免高光过曝和暗部发死。
   - 启动时用 `PMREMGenerator` 从简化正午太平洋天空盒程序化生成一张低成本环境反射贴图挂到 `scene.environment`（显著提升机身金属与座舱玻璃立体感，运行时几乎零额外开销）。
   - 保持单主方向太阳光 + 天海双色半球光，不开启全场阴影；太阳放在斜前上方，形成清晰明暗面与海面逆光波光。
   - 暴露只读 `renderer.info` 统计（`calls / triangles / geometries / textures`）供调试与验收读取。
2. **轻量 GLSL 太平洋海面（`src/world/Ocean.ts`）**：
   - 替换现有 `1×1` 静态平面贴图：改为适度分段网格（如 `60×60`，7,200 三角面，1 Draw Call）+ 轻量自定义 `ShaderMaterial`。
   - 仅用低成本方向正弦波/解析法线计算：
     - 太阳方向的双瓣高光波光带（丝绸泛光 + 锐利正午闪点）；
     - 菲涅尔（Fresnel）天空反射 + 深蓝太平洋水体色过渡；
     - 与海天雾效柔和融合，零纹理采样、移动 TBDR 友好；
   - 网格仍按精确顶点步进跟随玩家，保持零边界穿帮与零顶点跳变。
   - 本步**保持 `Sky.ts` 与岛屿几何体不变**，留给 A2。

### 批次 A2：大气天空、柔边云层与太平洋火山岛屿
1. **大气天空与柔边云层（`src/world/Sky.ts`）**：
   - 天空球升级为轻量 GLSL 着色器：天顶深湛蓝 → 中层蔚蓝 → 地平线清透天青（禁止灰蒙蒙），并绘制柔和太阳圆盘与 Mie 逆光光晕。
   - **替换硬棱二十面体云**：程序化生成 2–3 张柔边多层次积云 `CanvasTexture`（底部微暗阴影、顶部受光暖白），使用 `InstancedMesh` 或合批广告牌云团，将云层压在 **1–3 个 Draw Call**，按画质档位控制密度。
2. **太平洋火山岛屿重塑（`src/world/Ocean.ts`）**：
   - 用带程序化噪声起伏的低中模地形网格替代圆锥，按高度自动顶点着色（海岸白沙 → 热带密林深绿 → 山脊火山岩灰），水线加一圈缓慢呼吸的半透明白色海岸浪花环。

### 批次 B：战机与舰船轮廓精修 + 程序化涂装细节
1. **玩家战机（F4F）与敌机（零战）升级（`src/core/AssetManager.ts`、`PlayerAircraft.ts`、`EnemyAircraft.ts`）**：
   - 用 `LatheGeometry` 打造流线变径机身与发动机关节整流罩；用 `ExtrudeGeometry` 打造带翼型弧度、圆翼尖的主翼与垂尾/平尾。
   - 座舱改为透明玻璃穹顶 + 细金属窗框；螺旋桨升级为径向模糊光盘 + 渐变桨叶虚影 + 金属整流锥。
   - 生成 `512px` 程序化蒙皮接缝、铆钉与轻微旧化贴图。
   - 可动舵面反馈 + 细长翼尖涡流丝带 + 内部静态子网格合并降 Draw Call。
2. **舰队视觉升级（`src/ships/Ship.ts`、`AntiAircraftTurret.ts`）**：
   - 驱逐舰/巡洋舰：尖削剪刀舰艏、多层阶梯舰桥、烟囱烟帽与细桅杆、双联炮管。
   - 航母 Boss：加宽飞行甲板 + 程序化 `512px` 甲板木纹/中心虚线/升降机线框、右舷立体舰岛。
   - V 形渐隐泡沫航迹、舰艏破浪水花、水线暗部假 AO 带。

### 批次 C：战斗特效实例化重构 + 三档画质自适应系统
1. **特效实例化与层次升级（`src/combat/EffectsSystem.ts`、`FlakSystem.ts`）**：
   - 将火花、烟雾、爆炸、残骸重构为 `InstancedMesh` / 柔边 Sprite 贴图池，大幅压低团战 Draw Call。
   - 爆炸分为亮白-橙黄火核（Additive 柔边光晕，替代全屏 Bloom）+ 快速膨胀暗灰浓烟团 + 翻滚碎片。
   - 新增落海白色水柱与低空掠海局域水雾喷溅；曳光弹增强对比度。
2. **三档画质与平滑动态降级（新建 `src/core/QualityManager.ts` + 接入 `Menus.ts`）**：
   - 标题页和暂停菜单新增「画质：低 / 中 / 高」切换并持久化到 `localStorage`：
     - **低**：`maxDpr = 1.0`，`renderScale = 0.8`，简化海面波光，云量 40%，粒子上限 50%。
     - **中（手机默认）**：`maxDpr = 1.35`，`renderScale = 0.92`，完整海面波光，云量 75%，粒子上限 80%。
     - **高（桌面默认）**：`maxDpr = 1.85`，`renderScale = 1.0`，完整海面波光 + 加强云层 + 100% 粒子上限。
   - 滑动窗口 FPS 监控：仅游玩中连续 3 秒 `< 35 FPS` 平滑下调 `renderScale`（最低 `0.7`）；连续 6 秒 `> 52 FPS` 缓慢回升。

---

## 三、每批次验收标准

1. **静态构建**：`npm run typecheck && npm run build` 0 错误通过。
2. **远端无头浏览器实测**：分别在 `852×393`（iPhone 横屏）与 `1280×720`（桌面）运行游戏，确认：
   - 控制台与 WebGL 编译错误为 `0`；
   - 读取并报告 `renderer.info.render.calls`、`triangles`、`geometries`、`textures`；
   - 对比截图确认目标（敌机/舰船/准星/防空预警）清晰可辨，无灰蒙蒙、过曝或 HUD 重叠。
3. **诚实汇报与真机门槛**：严禁虚构真机帧率；未在物理手机实测前必须明确注明“仅完成远端 Chromium 验证，等待 iPhone 横屏真机确认”。
