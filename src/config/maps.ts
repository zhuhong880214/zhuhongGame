/**
 * V4 Step 3A-2: Centralized map metadata and mode/map separation.
 * Keeps GameMode distinct from MapId so future modes (coastal_defense, destroyer)
 * can run on existing maps without duplicating UI copy or validation branches.
 */
export type GameMode = 'aircraft' | 'coastal_aa' | 'beach_defense' | 'destroyer';

export type MapId = 'pearl_harbor' | 'midway_atoll' | 'guadalcanal' | 'iwo_jima' | 'okinawa' | 'classic_fleet';

export interface MapConfig {
  readonly id: MapId;
  readonly buttonLabel: string;
  readonly eyebrow: string;
  readonly subtitle: string;
  readonly briefingTitle: string;
  readonly panelTitle: string;
  readonly hasCampaignDefense: boolean;
  readonly objectiveLabel: string;
  readonly objectiveExtra?: string;
  readonly halfHpSpeaker: string;
  readonly halfHpWarningText: string;
  readonly shoreAaFireIntervalSec: number;
  readonly victoryEyebrow: string;
  readonly victoryTitle: string;
  readonly baseDefeatTitle: string;
  readonly supportedModes: readonly GameMode[];
}

export const DEFAULT_MAP_ID: MapId = 'pearl_harbor';

export const MAP_ORDER: readonly MapId[] = [
  'pearl_harbor',
  'midway_atoll',
  'guadalcanal',
  'iwo_jima',
  'okinawa',
  'classic_fleet',
];

export const MAP_CONFIGS: Record<MapId, MapConfig> = {
  pearl_harbor: {
    id: 'pearl_harbor',
    buttonLabel: 'M1 珍珠港',
    eyebrow: 'M1 战役 · 珍珠港环礁保卫战',
    subtitle: '守卫福特岛与储油罐抵御 3 波突袭，最终飞越北山脊击沉外海敌军航母',
    briefingTitle: '珍珠港环礁 · 2D 战情简报',
    panelTitle: '珍珠港',
    hasCampaignDefense: true,
    objectiveLabel: '⚓ 珍珠港基地',
    halfHpSpeaker: '🎙️ 储油罐防空哨',
    halfHpWarningText: '「基地受损过半！优先拦截内湾上空的敌机！」',
    shoreAaFireIntervalSec: 0.45,
    victoryEyebrow: 'VICTORY · 珍珠港防空大捷',
    victoryTitle: '三波突袭击退 · 港口保全！',
    baseDefeatTitle: '珍珠港基地遭敌摧毁',
    supportedModes: ['aircraft', 'coastal_aa', 'beach_defense'],
  },
  midway_atoll: {
    id: 'midway_atoll',
    buttonLabel: 'M2 中途岛',
    eyebrow: 'M2 战役 · 中途岛双岛航母决战',
    subtitle: '依托东岛与砂岛机场守住补给船队，迎战东北敌军航母主力编队',
    briefingTitle: '中途岛双岛 · 2D 战情简报',
    panelTitle: '中途岛',
    hasCampaignDefense: true,
    objectiveLabel: '⚓ 中途岛防线',
    halfHpSpeaker: '🎙️ 补给运输船队',
    halfHpWarningText: '「中途岛防线与补给船队受损过半！优先清除双岛上空敌机！」',
    shoreAaFireIntervalSec: 0.36,
    victoryEyebrow: 'VICTORY · 中途岛航母大捷',
    victoryTitle: '敌机动航母全灭 · 双岛与船队保全！',
    baseDefeatTitle: '中途岛机场与补给船队失守',
    supportedModes: ['aircraft'],
  },
  guadalcanal: {
    id: 'guadalcanal',
    buttonLabel: 'M3 瓜岛',
    eyebrow: 'M3 战役 · 瓜岛丛林峡谷低空穿梭',
    subtitle: '压低至 240m 以下钻进隆加河峡谷规避山脊高炮，保卫亨德森机场并击沉北岸敌航母',
    briefingTitle: '瓜岛峡谷 · 2D 战情简报',
    panelTitle: '瓜岛峡谷',
    hasCampaignDefense: true,
    objectiveLabel: '🌴 亨德森机场',
    objectiveExtra: '限高240m',
    halfHpSpeaker: '🎙️ 亨德森塔台',
    halfHpWarningText: '「亨德森机场防线受损过半！快回防清除低空敌机！」',
    shoreAaFireIntervalSec: 0.38,
    victoryEyebrow: 'VICTORY · 瓜岛峡谷大捷',
    victoryTitle: '低空突防成功 · 亨德森机场保全！',
    baseDefeatTitle: '亨德森机场遭敌摧毁',
    supportedModes: ['aircraft'],
  },
  iwo_jima: {
    id: 'iwo_jima',
    buttonLabel: 'M4 硫磺岛',
    eyebrow: 'M4 战役 · 硫磺岛火山环形炮台',
    subtitle: '绕开中央火山口与熔岩高温区，突破 7 座环形防空炮台，压制东北机场并击沉北外海敌航母',
    briefingTitle: '硫磺岛火山 · 2D 战情简报',
    panelTitle: '硫磺岛',
    hasCampaignDefense: true,
    objectiveLabel: '🌋 硫磺岛登陆线',
    objectiveExtra: '避开火山口',
    halfHpSpeaker: '🎙️ 登陆舰指挥部',
    halfHpWarningText: '「西南滩头防线受损过半！立即回防拦截敌机编队！」',
    shoreAaFireIntervalSec: 0.34,
    victoryEyebrow: 'VICTORY · 硫磺岛火山大捷',
    victoryTitle: '环形炮台突破 · 北外海敌舰全灭！',
    baseDefeatTitle: '西南登陆滩头失守',
    supportedModes: ['aircraft'],
  },
  okinawa: {
    id: 'okinawa',
    buttonLabel: 'M5 冲绳',
    eyebrow: 'M5 战役 · 冲绳群岛跳岛进攻',
    subtitle: '从庆良间群岛北上依次突破读谷、嘉手纳与伊江岛，决战太平洋外海敌航母主力编队',
    briefingTitle: '冲绳群岛 · 2D 战情简报',
    panelTitle: '冲绳群岛',
    hasCampaignDefense: true,
    objectiveLabel: '🏝️ 庆良间桥头堡',
    halfHpSpeaker: '🎙️ 第58特混舰队',
    halfHpWarningText: '「庆良间前进基地受损过半！立即回防拦截反扑敌机！」',
    shoreAaFireIntervalSec: 0.36,
    victoryEyebrow: 'VICTORY · 冲绳跳岛大捷',
    victoryTitle: '伊江岛制空确立 · 敌航母主力全灭！',
    baseDefeatTitle: '庆良间前进补给基地失守',
    supportedModes: ['aircraft'],
  },
  classic_fleet: {
    id: 'classic_fleet',
    buttonLabel: '经典海战',
    eyebrow: 'V3 · 太平洋舰队决战',
    subtitle: '击落全部 5 架敌机并击沉 4 艘敌舰（驱逐舰×2、巡洋舰、航母）',
    briefingTitle: '太平洋海战 · 2D 战情简报',
    panelTitle: '飞行信息',
    hasCampaignDefense: false,
    objectiveLabel: '',
    halfHpSpeaker: '',
    halfHpWarningText: '',
    shoreAaFireIntervalSec: 0,
    victoryEyebrow: 'VICTORY · 海空大捷',
    victoryTitle: '舰队全灭 · 出击胜利！',
    baseDefeatTitle: '珍珠港基地遭敌摧毁',
    supportedModes: ['aircraft'], // destroyer paused temporarily
  },
};

export function isMapId(v: string | null | undefined): v is MapId {
  return typeof v === 'string' && Object.prototype.hasOwnProperty.call(MAP_CONFIGS, v);
}

export function getMapConfig(mapId: MapId): MapConfig {
  return MAP_CONFIGS[mapId];
}
