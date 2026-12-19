import { ClueDefinition, ClueId, ClueRegion, LAUNCH_CODE, ResonanceCode, UPGRADE_LIST, UpgradeId } from './types';
import type { GridDoor, PlanetId } from '../planet/planetTypes';

export const CORE_SEAL_BIT_HOLLOW = 8;

export interface CoreSealStatus {
  planetId: PlanetId;
  planetName: string;
  icon: string;
  name: string;
  hint: string;
  cls: string;
  unlocked: boolean;
}

export interface WorldPuzzleStatus {
  id: string;
  planetId: PlanetId;
  name: string;
  hint: string;
  solved: boolean;
}

const CORE_LOG_IDS: readonly ClueId[] = ['hw_core_log', 'hg_core_log', 'comet_core_log', 'hollow_core_log'];

const SEAL_META: readonly (readonly [PlanetId, string, string])[] = [
  ['homeworld', '壁炉星', '沉星盆地'],
  ['hourglass', '沙漏星', '风蚀前哨'],
  ['comet', '冰彗星', '暗面星象台'],
  ['hollow', '碎空星', '外环残桥'],
];

const PUZZLE_ROWS = [
  ['hw_deep', '双溪熔岩暗河', '放双溪凝桥下潜', 'hw_antipode_gate'],
  ['hw_back', '沉星旧钻井沙秤', '沙秤注沙开闸', 'hw_derrick_gate'],
  ['hg_deep', '双楔沙瀑迷宫', '筑沙堤改道开深渊闸', 'hg_abyss_gate'],
  ['hg_back', '风蚀双塔水桥', '融冰泄水凝桥开门', 'hg_twin_bridge_gate'],
  ['comet_deep', '寒渊三岔暗冰道', '探真水冰道开闸', 'comet_abyss_gate'],
  ['comet_back', '漂流送光冰渠', '投信标漂渠点亮晶皿', 'comet_canal_gate'],
  ['hollow_deep', '环奇点熔蚀竖桥', '铺沙凝盾护桥潜环', ''],
  ['hollow_back', '6px 窄缝双联汽室', '隔缝融冰起汽开室', 'hollow_back_shortcut_gate'],
] as const;

const STORAGE_KEY = 'eldorado_ship_log_v1';
const SHIP_LOG_VERSION = 7;

/**
 * Legacy Sprint 1 clue ID migration map for zero-breakage localStorage compatibility.
 */
const LEGACY_CLUE_MAP: Record<string, ClueId> = {
  orbit_hourglass: 'hourglass_surface',
  orbit_comet: 'comet_surface',
};

export interface ResonanceFrequencyInfo {
  clueId: ClueId;
  code: ResonanceCode;
  name: string;
  planetName: string;
  unlocked: boolean;
}

export interface ShipLogNodeState extends ClueDefinition {
  unlocked: boolean;
  hasMoreToExplore: boolean;
  /** True if discovered OR directly linked from at least one discovered node (shown as rumor silhouette) */
  visibleInGraph: boolean;
}

export interface TimelineKnowledgeState {
  hourglass: boolean;
  comet: boolean;
  hollow: boolean;
  debris: boolean;
}

export interface OrreryKnowledgeState {
  homeworld: boolean;
  hourglass: boolean;
  comet: boolean;
  hollow: boolean;
  debris: boolean;
}

export interface RegionExplorationSummary {
  region: ClueRegion;
  discovered: number;
  total: number;
  hasMoreToExplore: boolean;
  completed: boolean;
}

export const REGION_LABELS: Record<ClueRegion, { name: string; color: string }> = {
  homeworld: { name: '壁炉星 · 母星', color: '#69e29c' },
  hourglass: { name: '沙漏星 · 流沙神殿', color: '#f5b454' },
  comet: { name: '冰彗星 · 寒核裂隙', color: '#6ef2ff' },
  hollow: { name: '碎空星 · 奇点圣殿', color: '#b48cff' },
};

type ClueTuple = readonly [
  ClueId,
  ClueRegion,
  string,
  string,
  string,
  string,
  ClueId[],
  number,
  number,
  boolean?,
  ResonanceCode?,
];

const CLUE_ROWS: readonly ClueTuple[] = [
  // Homeworld (8)
  ['campfire_wake', 'homeworld', '壁炉星 · 篝火营地', '篝火营地', '壁炉星 · 营地', '壁炉星地表空气充足。东边发射台的飞船还锁着，再往东的观测站西门被滑坡金沙埋住了。', ['ship_locked', 'launch_code'], 85, 56],
  ['ship_locked', 'homeworld', '发射台 · 黄金乡号飞船', '黄金乡号', '发射台 · 未知飞船', '黄金乡号需要四位发射码，首次升空前还得同步观测站里的古代雕像。记下密码后，以后每次循环都能直接起飞。', ['launch_code'], 85, 136],
  ['launch_code', 'homeworld', `村庄观测站 · 发射密码 ${LAUNCH_CODE}`, `密码 ${LAUNCH_CODE}`, '观测站 · 发射密码', `观测站终端留着发射码 ${LAUNCH_CODE}。东侧薄冰门后面供着一尊三眼古代雕像。`, ['ship_locked', 'memory_statue'], 215, 74, true],
  ['memory_statue', 'homeworld', '观测站密室 · 古代记忆雕像', '记忆雕像', '观测站密室 · 遗物', '雕像把我的记忆锚进了 210 秒时间循环，观测站东门也随之打开。超新星会重置万物，只有日志留得下来。', ['ruin_chronicle'], 215, 152, true],
  ['geothermal_stele', 'homeworld', '溪谷地热腔 · 相变石碑', '相变石碑', '溪谷地下 · 石碑', '莱拉手记：融化溪底薄冰让水浇在熔岩上，会结出黑石桥并涌起热雾，足以把人托上左上方隐藏高龛。', ['homeworld_freq', 'hw_core_log'], 85, 222],
  ['homeworld_freq', 'homeworld', '焰脉密龛 · 焰脉频率（▲-04）', '焰脉 ▲-04', '地热顶室 · 未知频率', '乘热雾登上地热高龛，找到第一段共鸣：焰脉 ▲-04。碑文提醒，水火相生这套办法在冰彗星同样管用。', ['echo_core'], 215, 248, true, '▲-04'],
  ['ruin_chronicle', 'homeworld', '遗迹高地 · 星图残碑', '星图残碑', '遗迹高地 · 残碑', '索伦星图指向三处共鸣：壁炉地底、沙漏神殿与冰彗星寒核；外环碎空星的地心奇点尚在沉睡。', ['hourglass_surface', 'comet_surface', 'orbit_hollow'], 345, 146],
  ['hw_core_log', 'homeworld', '沉星盆地 · 莱拉钻心记', '沉星钻心记', '壁炉星背面 · 沉星遗迹', '融开地热腔东底薄冰直潜深地幔，穿过暖琥珀发光地心升入背面沉星盆地封门遗迹底层，读取莱拉钻心手记并从内侧解封地表光门。', [], 345, 248],
  // Hourglass (5)
  ['hourglass_surface', 'hourglass', '沙漏星 · 先民观测碑', '沙漏观测碑', '沙漏星 · 地表遗迹', '沙漏星无大气，沙瀑持续灌满神殿：早窗底层畅通，中窗沙坡可登高，晚窗（1:55 后）东侧沙丘排空露出尖塔。', ['hourglass_hall', 'hourglass_tower'], 488, 54],
  ['hourglass_hall', 'hourglass', '流沙神殿 · 导沙手记', '导沙手记', '神殿下殿 · 未知手记', '中殿分流石把七成半沙流拨去了右边。在右侧筑沙堤改道或把沙搬进左秤皿，就能打开上殿光门。', ['hourglass_freq', 'hg_core_log'], 488, 114],
  ['hourglass_freq', 'hourglass', '流沙密室 · 流沙频率（◆-19）', '流沙 ◆-19', '神殿上殿 · 未知频率', '上殿密室收录第二段共鸣：流沙 ◆-19。铭文记下冰彗星于每轮 1:05–2:05 贴近太阳融冰。', ['comet_surface', 'echo_core'], 632, 114, true, '◆-19'],
  ['hourglass_tower', 'hourglass', '逆向漏斗塔 · 时间回溯残卷', '漏斗塔残卷', '东侧沙丘 · 埋藏尖塔', '晚窗漏斗尖塔内的索伦遗卷：三段共鸣用于在太阳坍缩前于冰彗星寒核摁住爆炸。西侧坡道直通上殿回廊。', ['echo_core'], 632, 54],
  ['hg_core_log', 'hourglass', '钻探前哨 · 索伦钻心记', '沙漏钻心记', '沙漏星背面 · 钻探前哨', '从下殿西侧清沙入井下潜深地幔，借地心减重穿越金砂核心绕过 1.38G 风蚀断崖，破冰直抵背面钻探前哨并从内侧解封西崖返程光门。', [], 560, 170],
  // Comet (5)
  ['comet_surface', 'comet', '冰彗星 · 冰壳观测台', '冰彗星观测', '冰彗星 · 椭圆轨道', '冰彗星无大气，北裂隙被采样枪融不动的万年玄冰封死；每轮 1:05–2:05 掠过近星点时冰壳会自行融穿。', ['comet_core_freq', 'comet_core_log'], 488, 242],
  ['comet_core_freq', 'comet', '寒核圣殿 · 霜轨频率（✦-82）', '霜轨 ✦-82', '寒核圣殿 · 未知频率', '趁近星点融通裂隙，引水浇灭熔岩海凝出玄武岩桥并乘蒸汽登顶，收录第三段共鸣：霜轨 ✦-82。', ['echo_core'], 632, 242, true, '✦-82'],
  ['echo_core', 'comet', '恒星回响调谐核心', '回响核心', '太阳系终局 · 未知核心', '寒核圣殿中央的终局调谐台。前三频可暂定星云，四频齐鸣唤起星环余晖；若同循环嵌齐三枚实体核心与四频，则可彻底终结循环。', ['true_ending_rite'], 632, 294, true],
  ['true_ending_rite', 'comet', '黄金冲刺 · 三核归位', '三核归位', '冰彗星寒核 · 终局仪式', '单循环带齐壁炉星记忆锚芯、沙漏星时砂棱芯与碎空星奇点星核，携四段频率汇入冰彗星寒核，即可彻底终结循环。', [], 488, 294, true],
  ['comet_core_log', 'comet', '暗面星象台 · 索伦暗面记', '暗面星象记', '冰彗星背面 · 永夜星象台', '融开地核西安全台底板薄冰潜入 0.35G 极寒冰渊，滑翔穿过冰蓝微光地心直抵背面永夜暗面星象台，读取索伦暗面手记。', [], 560, 344],
  // Hollow (9)
  ['hollow_dormancy_log', 'hollow', '壁炉星沉沙密室 · 碎空奇点残碑', '奇点休眠录', '壁炉星地下 · 水感密室', '沉沙密室的索伦残碑：碎空星地心奇点与太阳 210 秒脉动同拍，太阳发红时表层旧石桥恐难撑住潮汐。', ['orbit_hollow'], 96, 418],
  ['orbit_hollow', 'hollow', '轨道扫描 · 碎空星', '碎空星扫描', '外环轨道 · 裂壳行星', '碎空星地壳布满熔岩悬桥与引力奇点，西侧平台可安全着陆。三颗旧星的暗室里亦留有关于它的先民档案。', ['hollow_surface', 'hollow_dormancy_log', 'hollow_gravity_seal', 'hollow_tidal_archive'], 266, 418],
  ['hollow_gravity_seal', 'hollow', '沙漏星沙下秘室 · 碎空引力碑文', '碎空引力碑', '沙漏星下殿 · 沙下秘室', '沙下秘室的莱拉碑文：碎空星深层奇点会令沙石与人倒悬上浮，先民在调谐台预留了第四枚圆环符文（●）。', ['orbit_hollow'], 436, 418],
  ['hollow_tidal_archive', 'hollow', '冰彗星寒核密室 · 碎空潮汐档案碑', '潮汐档案碑', '冰彗星地核 · 水汽分流室', '寒核暗室的索伦档案：寒核回响仅能暂缓外环潮汐，潮汐临界时碎空星旧桥崩塌，将砸开通往奇点圣殿的裂隙。', ['orbit_hollow'], 612, 418],
  ['hollow_surface', 'hollow', '碎空星 · 熔核悬桥观测碑', '熔核悬桥', '碎空星 · 熔核悬桥', '碎空星低重力无大气，三座脆岩悬桥遭熔岩滴蚀并于 1:45 崩塌。桥面铺沙隔热或凝玄武岩盾可抢进东侧天文台。', ['hollow_observatory', 'hollow_freq', 'hollow_core_log'], 100, 476],
  ['hollow_observatory', 'hollow', '熔核天文台 · 奇点抛射录', '熔核天文台', '碎空星 · 熔核天文台', '天文台东角地板有道窄缝，投入信标照亮暗腔并隔缝融冰起汽，可提前打开捷径下圣殿；1:45 断桥时中跨石匣将坠入奇点。', ['hollow_freq', 'hollow_debris'], 274, 476],
  ['hollow_freq', 'hollow', '奇点圣殿 · 碎空频率（●-61）', '碎空 ●-61', '奇点圣殿 · 未知频率', '借捷径或 1:45 裂隙下潜奇点圣殿，乘反重力升流登西台收录第四段共鸣：碎空 ●-61。跌落奇点底心会跃迁至外环。', ['echo_core'], 448, 476, true, '●-61'],
  ['hollow_debris', 'hollow', '外环白洞残骸 · 先民真钥', '白洞残骸', '外环轨道 · 白洞残骸', '1:52 后于外环白洞残骸带找到摔裂石匣，收录索伦终卷与 ●-61 备份：四频齐鸣可将余焰导入奇点，彻底终结循环。', ['echo_core', 'hollow_freq'], 622, 476, true, '●-61'],
  ['hollow_core_log', 'hollow', '残桥废墟 · 莱拉残壁记', '残桥钻心记', '碎空星背面 · 外环残桥废墟', '清开西桥头沙井绕过奇点外壳潜入深地幔暗环，穿越暗紫地心升抵背面外环残桥废墟，读取莱拉残壁手记。', [], 360, 536],
];

/** v6 networked ShipLog graph (27 nodes: 8 Homeworld + 5 Hourglass + 5 Comet + 9 Hollow). */
export const CLUE_CATALOG: ClueDefinition[] = CLUE_ROWS.map(
  ([id, region, title, shortTitle, lockedTitle, description, links, graphX, graphY, keyClue, frequencyCode]) => ({
    id,
    region,
    title,
    shortTitle,
    lockedTitle,
    description,
    links,
    graphX,
    graphY,
    ...(keyClue ? { keyClue } : {}),
    ...(frequencyCode ? { frequencyCode } : {}),
  })
);

interface PersistedShipLog {
  version?: number;
  discovered: string[];
  hasLinkedStatue: boolean;
  shipUnlocked: boolean;
  loopCount: number;
  campIntroDismissed?: boolean;
  upgrades?: string[];
  hollowBackLauncherUnlocked?: boolean;
}

export class ShipLog {
  private discovered = new Set<ClueId>();
  private upgrades = new Set<UpgradeId>();
  private upgradeMaskCache = 0;
  private hasLinkedStatueFlag = false;
  private shipUnlockedFlag = false;
  private campIntroDismissedFlag = false;
  private hollowBackLauncherFlag = false;
  private loopCounter = 1;
  private unread = false;
  private listeners = new Set<(newClue?: ClueDefinition) => void>();
  private readonly cachedTimelineKnowledge: TimelineKnowledgeState = {
    hourglass: false,
    comet: false,
    hollow: false,
    debris: false,
  };
  private timelineKnowledgeDirty = true;

  constructor() {
    this.load();
    if (!this.discovered.has('campfire_wake')) {
      this.discovered.add('campfire_wake');
      this.save();
    }
  }

  public onChange(fn: (newClue?: ClueDefinition) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  public discover(id: ClueId): boolean {
    if (this.discovered.has(id)) {
      return false;
    }
    this.discovered.add(id);
    this.timelineKnowledgeDirty = true;
    this.unread = true;
    this.save();
    const def = CLUE_CATALOG.find((c) => c.id === id);
    this.emit(def);
    return true;
  }

  public has(id: ClueId): boolean {
    return this.discovered.has(id);
  }

  public hasUpgrade(id: UpgradeId): boolean {
    return this.upgrades.has(id);
  }

  public unlockUpgrade(id: UpgradeId): boolean {
    if (this.upgrades.has(id)) return false;
    this.upgrades.add(id);
    this.rebuildUpgradeMask();
    this.unread = true;
    this.save();
    this.emit();
    return true;
  }

  public get upgradeBitmask(): number {
    return this.upgradeMaskCache;
  }

  public get upgradeCount(): number {
    return this.upgrades.size;
  }

  public get hasAllUpgrades(): boolean {
    return this.upgradeMaskCache === 7;
  }

  public get hasAllCoreSeals(): boolean {
    return this.hasAllUpgrades && this.hollowBackLauncherFlag;
  }

  public get coreSealBitmask(): number {
    return this.upgradeMaskCache | (this.hollowBackLauncherFlag ? CORE_SEAL_BIT_HOLLOW : 0);
  }

  public get coreSealCount(): number {
    return this.upgrades.size + (this.hollowBackLauncherFlag ? 1 : 0);
  }

  public getCoreSeals(): CoreSealStatus[] {
    return SEAL_META.map(([planetId, planetName, loc], i) => {
      const u = UPGRADE_LIST[i];
      return {
        planetId,
        planetName,
        icon: u ? u.icon : '◎',
        name: u ? u.name : '背面奇点弹射井',
        hint: `${planetName}背面 · ${loc}穿心破封`,
        cls: u ? u.cls : 'u-hollow',
        unlocked: u ? this.upgrades.has(u.id) : this.hollowBackLauncherFlag,
      };
    });
  }

  public getMissingCoreSealPlanets(): string[] {
    return this.getCoreSeals().filter((s) => !s.unlocked).map((s) => s.planetName);
  }

  public get hasAnyCoreLog(): boolean {
    return this.hasAny(...CORE_LOG_IDS);
  }

  private rebuildUpgradeMask(): void {
    let mask = 0;
    for (let i = 0; i < UPGRADE_LIST.length; i++) {
      if (this.upgrades.has(UPGRADE_LIST[i].id)) {
        mask |= UPGRADE_LIST[i].bit;
      }
    }
    this.upgradeMaskCache = mask;
  }

  public get launchCodeKnown(): boolean {
    return this.discovered.has('launch_code');
  }

  public get hasLinkedStatue(): boolean {
    return this.hasLinkedStatueFlag;
  }

  public get shipUnlocked(): boolean {
    return this.shipUnlockedFlag;
  }

  public get campIntroDismissed(): boolean {
    return this.campIntroDismissedFlag;
  }

  public get hollowBackLauncherUnlocked(): boolean {
    return this.hollowBackLauncherFlag;
  }

  public markHollowBackLauncherUnlocked(): boolean {
    if (this.hollowBackLauncherFlag) return false;
    this.hollowBackLauncherFlag = true;
    this.unread = true;
    this.save();
    this.emit();
    return true;
  }

  public markCampIntroDismissed(): void {
    if (!this.campIntroDismissedFlag) {
      this.campIntroDismissedFlag = true;
      this.save();
    }
  }

  public markShipUnlocked(): void {
    if (!this.shipUnlockedFlag) {
      this.shipUnlockedFlag = true;
      this.save();
      this.emit();
    }
  }

  public markStatueLinked(): void {
    if (!this.hasLinkedStatueFlag) {
      this.hasLinkedStatueFlag = true;
      this.save();
    }
    this.discover('memory_statue');
  }

  public get loopCount(): number {
    return this.loopCounter;
  }

  public incrementLoop(): void {
    this.loopCounter += 1;
    this.save();
    this.emit();
  }

  public get hasUnread(): boolean {
    return this.unread;
  }

  public markRead(): void {
    if (this.unread) {
      this.unread = false;
      this.emit();
    }
  }

  public getDiscoveredCount(): number {
    return this.discovered.size;
  }

  public getTotalCount(): number {
    return CLUE_CATALOG.length;
  }

  public getFrequencies(): ResonanceFrequencyInfo[] {
    const hollowId: ClueId =
      this.discovered.has('hollow_freq') || !this.discovered.has('hollow_debris')
        ? 'hollow_freq'
        : 'hollow_debris';
    return (
      [
        ['homeworld_freq', '▲-04', '焰脉频率 (I)', '壁炉星', this.discovered.has('homeworld_freq')],
        ['hourglass_freq', '◆-19', '流沙频率 (II)', '沙漏星', this.discovered.has('hourglass_freq')],
        ['comet_core_freq', '✦-82', '霜轨频率 (III)', '冰彗星', this.discovered.has('comet_core_freq')],
        [hollowId, '●-61', '碎空频率 (IV)', '碎空星', this.hasAny('hollow_freq', 'hollow_debris')],
      ] as const
    ).map(([clueId, code, name, planetName, unlocked]) => ({ clueId, code, name, planetName, unlocked }));
  }

  /**
   * Computes whether a discovered node still points to any undiscovered child clue.
   */
  public hasMoreToExplore(id: ClueId): boolean {
    if (!this.discovered.has(id)) return false;
    const def = CLUE_CATALOG.find((c) => c.id === id);
    if (!def) return false;
    return def.links.some((targetId) => !this.discovered.has(targetId));
  }

  private hasAny(...ids: ClueId[]): boolean {
    return ids.some((id) => this.discovered.has(id));
  }

  /**
   * Knowledge-driven timeline unlock flags (zero spoilers before scanning relevant clues).
   */
  public getTimelineKnowledge(): TimelineKnowledgeState {
    if (this.timelineKnowledgeDirty) {
      this.timelineKnowledgeDirty = false;
      this.cachedTimelineKnowledge.hourglass = this.hasAny(
        'hourglass_surface',
        'hourglass_hall',
        'hourglass_tower'
      );
      this.cachedTimelineKnowledge.comet = this.hasAny(
        'comet_surface',
        'hourglass_freq',
        'comet_core_freq'
      );
      this.cachedTimelineKnowledge.hollow = this.hasAny(
        'orbit_hollow',
        'hollow_surface',
        'hollow_observatory',
        'hollow_dormancy_log',
        'hollow_tidal_archive',
        'hollow_debris'
      );
      this.cachedTimelineKnowledge.debris = this.hasAny(
        'hollow_observatory',
        'hollow_tidal_archive',
        'hollow_debris'
      );
    }
    return this.cachedTimelineKnowledge;
  }

  /**
   * Knowledge-gated celestial projection flags for the v0.35 Holographic Orrery Time-Scrub.
   */
  public fillOrreryKnowledge(out: OrreryKnowledgeState): OrreryKnowledgeState {
    out.homeworld = true;
    out.hourglass = this.hasAny(
      'hourglass_surface',
      'hourglass_hall',
      'hourglass_freq',
      'hourglass_tower',
      'hg_core_log',
      'hollow_gravity_seal'
    );
    out.comet = this.hasAny(
      'comet_surface',
      'hourglass_freq',
      'comet_core_freq',
      'comet_core_log',
      'echo_core',
      'hollow_tidal_archive'
    );
    out.hollow = this.hasAny(
      'orbit_hollow',
      'hollow_surface',
      'hollow_observatory',
      'hollow_freq',
      'hollow_debris',
      'hollow_core_log',
      'hollow_dormancy_log',
      'hollow_gravity_seal',
      'hollow_tidal_archive'
    );
    out.debris = this.hasAny('hollow_observatory', 'hollow_tidal_archive', 'hollow_debris');
    return out;
  }

  public getOrreryKnowledge(): OrreryKnowledgeState {
    return this.fillOrreryKnowledge({
      homeworld: true,
      hourglass: false,
      comet: false,
      hollow: false,
      debris: false,
    });
  }

  /**
   * Aggregates discovery completion for a planetary region to drive Space Map badges.
   */
  public getRegionExplorationStatus(region: ClueRegion): RegionExplorationSummary {
    let discovered = 0;
    let total = 0;
    for (const item of CLUE_CATALOG) {
      if (item.region !== region) continue;
      total += 1;
      if (this.discovered.has(item.id)) discovered += 1;
    }
    const completed = total > 0 && discovered >= total;
    return { region, discovered, total, hasMoreToExplore: !completed, completed };
  }

  public getNodes(): ShipLogNodeState[] {
    const rumoredIds = new Set<ClueId>();
    for (const item of CLUE_CATALOG) {
      if (this.discovered.has(item.id)) {
        for (const target of item.links) {
          rumoredIds.add(target);
        }
      }
    }

    return CLUE_CATALOG.map((item) => {
      const unlocked = this.discovered.has(item.id);
      return {
        ...item,
        unlocked,
        hasMoreToExplore: unlocked && item.links.some((t) => !this.discovered.has(t)),
        visibleInGraph: unlocked || rumoredIds.has(item.id),
      };
    });
  }

  public resetAllProgress(): void {
    this.discovered.clear();
    this.discovered.add('campfire_wake');
    this.upgrades.clear();
    this.upgradeMaskCache = 0;
    this.timelineKnowledgeDirty = true;
    this.hasLinkedStatueFlag = false;
    this.shipUnlockedFlag = false;
    this.campIntroDismissedFlag = false;
    this.hollowBackLauncherFlag = false;
    this.loopCounter = 1;
    this.unread = false;
    this.save();
    this.emit();
  }

  private emit(newClue?: ClueDefinition): void {
    for (const fn of this.listeners) {
      fn(newClue);
    }
  }

  private load(): void {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<PersistedShipLog>;
      if (!parsed || typeof parsed !== 'object') return;

      let migrated = false;
      if (Array.isArray(parsed.discovered)) {
        for (const rawId of parsed.discovered) {
          if (typeof rawId !== 'string') continue;
          const mappedId = LEGACY_CLUE_MAP[rawId] ?? rawId;
          if (mappedId !== rawId) migrated = true;
          if (CLUE_CATALOG.some((c) => c.id === mappedId)) {
            this.discovered.add(mappedId as ClueId);
          }
        }
      }
      if (typeof parsed.hasLinkedStatue === 'boolean') {
        this.hasLinkedStatueFlag = parsed.hasLinkedStatue;
      }
      if (typeof parsed.shipUnlocked === 'boolean') {
        this.shipUnlockedFlag = parsed.shipUnlocked;
      }
      if (typeof parsed.campIntroDismissed === 'boolean') {
        this.campIntroDismissedFlag = parsed.campIntroDismissed;
      }
      if (typeof parsed.hollowBackLauncherUnlocked === 'boolean') {
        this.hollowBackLauncherFlag = parsed.hollowBackLauncherUnlocked;
      }
      if (typeof parsed.loopCount === 'number' && Number.isFinite(parsed.loopCount) && parsed.loopCount >= 1) {
        this.loopCounter = Math.floor(parsed.loopCount);
      }
      if (Array.isArray(parsed.upgrades)) {
        for (const rawUp of parsed.upgrades) {
          if (typeof rawUp !== 'string') continue;
          if (UPGRADE_LIST.some((u) => u.id === rawUp)) {
            this.upgrades.add(rawUp as UpgradeId);
          }
        }
        this.rebuildUpgradeMask();
      }

      if (migrated || parsed.version !== SHIP_LOG_VERSION) {
        this.save();
      }
    } catch {
      // Ignore storage or corrupted JSON failures gracefully
    }
  }

  private save(): void {
    try {
      const data: PersistedShipLog = {
        version: SHIP_LOG_VERSION,
        discovered: Array.from(this.discovered),
        hasLinkedStatue: this.hasLinkedStatueFlag,
        shipUnlocked: this.shipUnlockedFlag,
        loopCount: this.loopCounter,
        campIntroDismissed: this.campIntroDismissedFlag,
        upgrades: Array.from(this.upgrades),
        hollowBackLauncherUnlocked: this.hollowBackLauncherFlag,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore storage write failure
    }
  }
}

export function evaluateWorldPuzzleProgress(
  getDoors: (pid: PlanetId) => readonly GridDoor[] | undefined,
  log: ShipLog
): { solved: number; total: 8; items: WorldPuzzleStatus[] } {
  let solved = 0;
  const items: WorldPuzzleStatus[] = PUZZLE_ROWS.map(([id, name, tip, doorId], idx) => {
    const pIdx = idx >> 1;
    const [planetId, pName] = SEAL_META[pIdx];
    const ok =
      ((idx & 1) === 0 && log.has(CORE_LOG_IDS[pIdx])) ||
      (idx === 6 && log.hollowBackLauncherUnlocked) ||
      (doorId !== '' && Boolean(getDoors(planetId)?.some((d) => d.id === doorId && d.open)));
    if (ok) solved++;
    return { id, planetId, name, hint: `${pName} · ${tip}`, solved: ok };
  });
  return { solved, total: 8, items };
}
