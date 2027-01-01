# 太平洋长空 1942 · Pacific Skies

二战太平洋海空一体 3D 网页射击游戏（纯前端 **Three.js + Vite + TypeScript**），面向手机横屏（`852×393`）与桌面浏览器优化。

## 当前进度

- **空战模式（5 张战役地图 + 经典海战）** — ✅ 已上线
  - **M1 珍珠港**（`pearl_harbor`）：环礁保卫战，3 波空海突袭
  - **M2 中途岛**（`midway_atoll`）：双岛机场与补给船队，3 波航母决战
  - **M3 瓜岛**（`guadalcanal`）：隆加河峡谷低空穿梭，`240m` 防空限高
  - **M4 硫磺岛**（`iwo_jima`）：中央火山锥、脉动熔岩与烟柱、7 座环形防空炮台
  - **M5 冲绳**（`okinawa`）：西南→东北跳岛进攻，读谷/嘉手纳/伊江三机场与北外海航母主力
  - **经典海战**（`classic_fleet`）：自由海空联合作战
  - **音效与战绩**：`src/audio/AircraftSfx.ts`（引擎底噪 + 战斗音效 + 暂停静默）；分地图独立存档 `pacific_skies_aircraft_progress_v1`（轮盘卡片显示 `✓` 通关徽章与结算新纪录）
- **独立岸基模式（与空战进度及 NPC 血量完全隔离）** — ✅ 已上线
  - **高射炮防空**（`coastal_aa`）：纯防空拦截敌机，存档键 `pacific_skies_coastal_aa_progress_v1`
  - **抢滩防御**（`beach_defense`）：机枪阵地 + 岸防重炮反登陆与反支援舰，存档键 `pacific_skies_beach_defense_progress_v1`
  - **精细建模与音效**：`src/modes/coastal/CoastalModels.ts`（二战高射炮/岸防重炮/沙袋机枪/LCVP 登陆艇/步兵）与 `src/audio/CoastalSfx.ts`（节流、静音、战绩与新纪录提示）
- **C 版「场景热点」启动页与主题曲** — ✅ 已上线
  - 3D 场景直接点选战机/高射炮/登陆艇切换模式 + 底部轮盘式地图滑动条 + 帮助/设置弹窗收纳
  - `src/audio/MenuBgm.ts` + `public/audio/menu-bgm.mp3`（CC BY 4.0，循环淡入淡出，与局内 HUD 共用 `pacific_skies_sound_v1` 持久化静音开关）
- **驱逐舰模式**（`destroyer`）：代码保留于 `src/modes/DestroyerMode.ts`，标题页入口暂时隐藏
- **真机验证说明**：所有功能已通过构建与容器内无头浏览器冒烟测试；**物理手机（iOS Safari / Android Chrome）帧率、发热、外放音效/BGM 听感与触控手感仍待真机确认**。

详见 [PROGRESS.md](PROGRESS.md) 与 [docs/V4_AUDIT.md](docs/V4_AUDIT.md)。

## 主要系统

- **海天光影与性能优化**：`ACESFilmicToneMapping` + `PMREM` 天空环境贴图、GLSL 正午太平洋海面、`512×512` 共享高度场水深烘焙、静态合批地形与 `vite.config.ts` 分包（`three-vendor` / `world-terrains` / 应用主包）。
- **飞行与追尾相机**：方案 A 俯仰姿态保持（即松即停 + `±7°` 水平磁吸 + 一键回平）、巡航 `24 m/s` / 加速 `42 m/s`、`Q/E/C` 短时环绕观察与 Heading-Up 动态雷达。
- **战斗与支援**：机枪过热冷却、提前量圈、6 发无制导火箭弹、燃油与降落伞补给、舰载/岸防炮塔，以及三档无线电呼叫友军支援（免费僚机 / 银翼编队 / 金翼王牌，本地 `localStorage` 模拟库存）。
- **移动端适配**：`vmin` / `clamp()` 相对单位、`env(safe-area-inset-*)` 安全区、PWA 横屏全屏清单、`pointer: coarse` 自动隐藏键盘提示。

## 操作说明

| 模式 / 平台 | 操作 | 功能 |
| :--- | :--- | :--- |
| 空战 · 桌面 | `W / S / A / D`（兼容方向键） | 爬升 / 俯冲 / 左转 / 右转 |
| 空战 · 桌面 | `Shift` / `Space` / `R` | 加速 / 机枪 / 火箭弹 |
| 空战 · 桌面 | `Q / E / C` / `T` / `Esc` | 看左 / 看右 / 看后 / 长按呼叫支援 / 暂停 |
| 空战 · 手机 | 左下圆摇杆 / 右侧按键 | 360° 飞行操控 / 加速 / 支援 / 火箭 / 机枪 |
| 岸基 · 桌面 | `W / S / A / D` 或鼠标拖拽 | 瞄准俯仰与水平旋转 |
| 岸基 · 桌面 | `1 / 2`、`Q / E`、`Space`、`Z` | 切换阵地（抢滩）/ 开火 / 瞄准镜缩放 |

## 本地运行与构建

```bash
npm install
npm run dev       # 启动开发服务器
npm run typecheck # TypeScript 严格类型检查
npm run build     # 生成分包后的静态构建产物 dist/
npm run preview   # 本地预览生产构建
```

## 音乐与素材署名

启动页循环主题曲 `public/audio/menu-bgm.mp3`：

> "At Launch" Kevin MacLeod (incompetech.com)
> Licensed under Creative Commons: By Attribution 4.0 License
> http://creativecommons.org/licenses/by/4.0/

- **曲名**：At Launch（ISRC `USUAN1100539`）
- **作者**：Kevin MacLeod（Incompetech）
- **原链接**：https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1100539&Search=Search
- **授权协议**：Creative Commons Attribution 4.0 International（CC BY 4.0，https://creativecommons.org/licenses/by/4.0/）
- **处理说明**：对原曲做了裁剪（取第 3–30 小节，7.0588s–70.5882s，时长 3:05 → 1:03.53）、2.0s 首尾环绕等功率交叉淡化与 25ms 边界微淡出/淡入、峰值归一化至约 -1.3 dBFS，并由 320 kbps 转码压缩为 MP3 44.1 kHz / 立体声 / 128 kbps。可复现脚本见 `scripts/prepare-menu-bgm.py`。
