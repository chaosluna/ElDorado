import { ClueDefinition, ClueId, ClueRegion, LAUNCH_CODE, ResonanceCode } from './types';

const STORAGE_KEY = 'eldorado_ship_log_v1';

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

/**
 * 15-node networked ShipLog graph strictly aligned with docs/02-vertical-slice-mvp.md §5.
 */
export const CLUE_CATALOG: ClueDefinition[] = [
  // ===== Homeworld (7 nodes) =====
  {
    id: 'campfire_wake',
    region: 'homeworld',
    title: '壁炉星 · 篝火营地',
    shortTitle: '篝火营地',
    lockedTitle: '壁炉星 · 营地',
    description:
      '壁炉星地表空气充足。东边发射台的飞船还锁着，再往东的观测站西门被滑坡金沙埋住了。',
    links: ['ship_locked', 'launch_code'],
    graphX: 85,
    graphY: 56,
  },
  {
    id: 'ship_locked',
    region: 'homeworld',
    title: '发射台 · 黄金乡号飞船',
    shortTitle: '黄金乡号',
    lockedTitle: '发射台 · 未知飞船',
    description:
      '黄金乡号需要四位发射码，首次升空前还得同步观测站里的古代雕像。记下密码后，以后每次循环都能直接起飞。',
    links: ['launch_code'],
    graphX: 85,
    graphY: 136,
  },
  {
    id: 'launch_code',
    region: 'homeworld',
    title: `村庄观测站 · 发射密码 ${LAUNCH_CODE}`,
    shortTitle: `密码 ${LAUNCH_CODE}`,
    lockedTitle: '观测站 · 发射密码',
    description: `观测站终端留着发射码 ${LAUNCH_CODE}。东侧薄冰门后面供着一尊三眼古代雕像。`,
    links: ['ship_locked', 'memory_statue'],
    keyClue: true,
    graphX: 215,
    graphY: 74,
  },
  {
    id: 'memory_statue',
    region: 'homeworld',
    title: '观测站密室 · 古代记忆雕像',
    shortTitle: '记忆雕像',
    lockedTitle: '观测站密室 · 遗物',
    description:
      '雕像把我的记忆锚进了 180 秒时间循环，观测站东门也随之打开。超新星会重置万物，只有日志留得下来。',
    links: ['ruin_chronicle'],
    keyClue: true,
    graphX: 215,
    graphY: 152,
  },
  {
    id: 'geothermal_stele',
    region: 'homeworld',
    title: '溪谷地热腔 · 相变石碑',
    shortTitle: '相变石碑',
    lockedTitle: '溪谷地下 · 石碑',
    description:
      '莱拉手记：融化溪底薄冰让水浇在熔岩上，会结出黑石桥并涌起热雾，足以把人托上左上方隐藏高龛。',
    links: ['homeworld_freq'],
    graphX: 85,
    graphY: 222,
  },
  {
    id: 'homeworld_freq',
    region: 'homeworld',
    title: '焰脉密龛 · 焰脉频率（▲-04）',
    shortTitle: '焰脉 ▲-04',
    lockedTitle: '地热顶室 · 未知频率',
    description:
      '乘热雾登上地热高龛，找到第一段共鸣：焰脉 ▲-04。碑文提醒，水火相生这套办法在冰彗星同样管用。',
    links: ['echo_core'],
    keyClue: true,
    frequencyCode: '▲-04',
    graphX: 215,
    graphY: 248,
  },
  {
    id: 'ruin_chronicle',
    region: 'homeworld',
    title: '遗迹高地 · 星图残碑',
    shortTitle: '星图残碑',
    lockedTitle: '遗迹高地 · 残碑',
    description:
      '索伦星图指向三处共鸣：壁炉地底、沙漏神殿与冰彗星寒核；外环碎空星的地心奇点尚在沉睡。',
    links: ['hourglass_surface', 'comet_surface', 'orbit_hollow'],
    graphX: 345,
    graphY: 146,
  },

  // ===== Hourglass Planet (4 nodes) =====
  {
    id: 'hourglass_surface',
    region: 'hourglass',
    title: '沙漏星 · 先民观测碑',
    shortTitle: '沙漏观测碑',
    lockedTitle: '沙漏星 · 地表遗迹',
    description:
      '沙漏星无大气，沙瀑持续灌满神殿：早窗底层畅通，中窗沙坡可登高，晚窗（1:55 后）东侧沙丘排空露出尖塔。',
    links: ['hourglass_hall', 'hourglass_tower'],
    graphX: 488,
    graphY: 54,
  },
  {
    id: 'hourglass_hall',
    region: 'hourglass',
    title: '流沙神殿 · 导沙手记',
    shortTitle: '导沙手记',
    lockedTitle: '神殿下殿 · 未知手记',
    description:
      '中殿分流石把七成半沙流拨去了右边。在右侧筑沙堤改道或把沙搬进左秤皿，就能打开上殿光门。',
    links: ['hourglass_freq'],
    graphX: 488,
    graphY: 132,
  },
  {
    id: 'hourglass_freq',
    region: 'hourglass',
    title: '流沙密室 · 流沙频率（◆-19）',
    shortTitle: '流沙 ◆-19',
    lockedTitle: '神殿上殿 · 未知频率',
    description:
      '上殿密室收录第二段共鸣：流沙 ◆-19。铭文记下冰彗星于每轮 1:05–2:05 贴近太阳融冰。',
    links: ['comet_surface', 'echo_core'],
    keyClue: true,
    frequencyCode: '◆-19',
    graphX: 632,
    graphY: 118,
  },
  {
    id: 'hourglass_tower',
    region: 'hourglass',
    title: '逆向漏斗塔 · 时间回溯残卷',
    shortTitle: '漏斗塔残卷',
    lockedTitle: '东侧沙丘 · 埋藏尖塔',
    description:
      '晚窗漏斗尖塔内的索伦遗卷：三段共鸣用于在太阳坍缩前于冰彗星寒核摁住爆炸。西侧坡道直通上殿回廊。',
    links: ['echo_core'],
    graphX: 632,
    graphY: 54,
  },

  // ===== Ice Comet (3 nodes) =====
  {
    id: 'comet_surface',
    region: 'comet',
    title: '冰彗星 · 冰壳观测台',
    shortTitle: '冰彗星观测',
    lockedTitle: '冰彗星 · 椭圆轨道',
    description:
      '冰彗星无大气，北裂隙被采样枪融不动的万年玄冰封死；每轮 1:05–2:05 掠过近星点时冰壳会自行融穿。',
    links: ['comet_core_freq'],
    graphX: 488,
    graphY: 218,
  },
  {
    id: 'comet_core_freq',
    region: 'comet',
    title: '寒核圣殿 · 霜轨频率（✦-82）',
    shortTitle: '霜轨 ✦-82',
    lockedTitle: '寒核圣殿 · 未知频率',
    description:
      '趁近星点融通裂隙，引水浇灭熔岩海凝出玄武岩桥并乘蒸汽登顶，收录第三段共鸣：霜轨 ✦-82。',
    links: ['echo_core'],
    keyClue: true,
    frequencyCode: '✦-82',
    graphX: 632,
    graphY: 212,
  },
  {
    id: 'echo_core',
    region: 'comet',
    title: '恒星回响调谐核心',
    shortTitle: '回响核心',
    lockedTitle: '太阳系终局 · 未知核心',
    description:
      '寒核圣殿中央的终局调谐台。输入前三频可暂定星云，展开第四槽接入碎空频率则可触发彻底平息坍缩的真终局。',
    links: [],
    keyClue: true,
    graphX: 632,
    graphY: 286,
  },

  // ===== Hollow Planet Foreshadowing Side-Quest (4 nodes) =====
  {
    id: 'hollow_dormancy_log',
    region: 'hollow',
    title: '壁炉星沉沙密室 · 碎空奇点残碑',
    shortTitle: '奇点休眠录',
    lockedTitle: '壁炉星地下 · 水感密室',
    description:
      '沉沙密室的索伦残碑：碎空星地心奇点与太阳 180 秒脉动同拍，太阳发红时表层旧石桥恐难撑住潮汐。',
    links: ['orbit_hollow'],
    graphX: 96,
    graphY: 372,
  },
  {
    id: 'orbit_hollow',
    region: 'hollow',
    title: '轨道扫描 · 碎空星',
    shortTitle: '碎空星扫描',
    lockedTitle: '外环轨道 · 裂壳行星',
    description:
      '碎空星地壳布满熔岩悬桥与引力奇点，西侧平台可安全着陆。三颗旧星的暗室里亦留有关于它的先民档案。',
    links: ['hollow_surface', 'hollow_dormancy_log', 'hollow_gravity_seal', 'hollow_tidal_archive'],
    graphX: 266,
    graphY: 372,
  },
  {
    id: 'hollow_gravity_seal',
    region: 'hollow',
    title: '沙漏星沙下秘室 · 碎空引力碑文',
    shortTitle: '碎空引力碑',
    lockedTitle: '沙漏星下殿 · 沙下秘室',
    description:
      '沙下秘室的莱拉碑文：碎空星深层奇点会令沙石与人倒悬上浮，先民在调谐台预留了第四枚圆环符文（●）。',
    links: ['orbit_hollow'],
    graphX: 436,
    graphY: 372,
  },
  {
    id: 'hollow_tidal_archive',
    region: 'hollow',
    title: '冰彗星寒核密室 · 碎空潮汐档案碑',
    shortTitle: '潮汐档案碑',
    lockedTitle: '冰彗星地核 · 水汽分流室',
    description:
      '寒核暗室的索伦档案：寒核回响仅能暂缓外环潮汐，潮汐临界时碎空星旧桥崩塌，将砸开通往奇点圣殿的裂隙。',
    links: ['orbit_hollow'],
    graphX: 612,
    graphY: 372,
  },

  // ===== Hollow Planet Phase 4A/4B Nodes (4 nodes; total 22) =====
  {
    id: 'hollow_surface',
    region: 'hollow',
    title: '碎空星 · 熔核悬桥观测碑',
    shortTitle: '熔核悬桥',
    lockedTitle: '碎空星 · 熔核悬桥',
    description:
      '碎空星低重力无大气，三座脆岩悬桥遭熔岩滴蚀并于 1:45 崩塌。桥面铺沙隔热或凝玄武岩盾可抢进东侧天文台。',
    links: ['hollow_observatory', 'hollow_freq'],
    graphX: 100,
    graphY: 432,
  },
  {
    id: 'hollow_observatory',
    region: 'hollow',
    title: '熔核天文台 · 奇点抛射录',
    shortTitle: '熔核天文台',
    lockedTitle: '碎空星 · 熔核天文台',
    description:
      '天文台东角地板有道窄缝，投入信标照亮暗腔并隔缝融冰起汽，可提前打开捷径下圣殿；1:45 断桥时中跨石匣将坠入奇点。',
    links: ['hollow_freq', 'hollow_debris'],
    graphX: 274,
    graphY: 432,
  },
  {
    id: 'hollow_freq',
    region: 'hollow',
    title: '奇点圣殿 · 碎空频率（●-61）',
    shortTitle: '碎空 ●-61',
    lockedTitle: '奇点圣殿 · 未知频率',
    description:
      '借捷径或 1:45 裂隙下潜奇点圣殿，乘反重力升流登西台收录第四段共鸣：碎空 ●-61。跌落奇点底心会跃迁至外环。',
    links: ['echo_core'],
    keyClue: true,
    frequencyCode: '●-61',
    graphX: 448,
    graphY: 432,
  },
  {
    id: 'hollow_debris',
    region: 'hollow',
    title: '外环白洞残骸 · 先民真钥',
    shortTitle: '白洞残骸',
    lockedTitle: '外环轨道 · 白洞残骸',
    description:
      '1:52 后于外环白洞残骸带找到摔裂石匣，收录索伦终卷与 ●-61 备份：四频齐鸣可将余焰导入奇点，彻底终结循环。',
    links: ['echo_core', 'hollow_freq'],
    keyClue: true,
    frequencyCode: '●-61',
    graphX: 622,
    graphY: 432,
  },
];

interface PersistedShipLog {
  version?: number;
  discovered: string[];
  hasLinkedStatue: boolean;
  shipUnlocked: boolean;
  loopCount: number;
  campIntroDismissed?: boolean;
}

export class ShipLog {
  private discovered = new Set<ClueId>();
  private hasLinkedStatueFlag = false;
  private shipUnlockedFlag = false;
  private campIntroDismissedFlag = false;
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
    return [
      {
        clueId: 'homeworld_freq',
        code: '▲-04',
        name: '焰脉频率 (I)',
        planetName: '壁炉星',
        unlocked: this.discovered.has('homeworld_freq'),
      },
      {
        clueId: 'hourglass_freq',
        code: '◆-19',
        name: '流沙频率 (II)',
        planetName: '沙漏星',
        unlocked: this.discovered.has('hourglass_freq'),
      },
      {
        clueId: 'comet_core_freq',
        code: '✦-82',
        name: '霜轨频率 (III)',
        planetName: '冰彗星',
        unlocked: this.discovered.has('comet_core_freq'),
      },
      {
        clueId: this.discovered.has('hollow_freq')
          ? 'hollow_freq'
          : this.discovered.has('hollow_debris')
            ? 'hollow_debris'
            : 'hollow_freq',
        code: '●-61',
        name: '碎空频率 (IV)',
        planetName: '碎空星',
        unlocked: this.discovered.has('hollow_freq') || this.discovered.has('hollow_debris'),
      },
    ];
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

  /**
   * Knowledge-driven timeline unlock flags (zero spoilers before scanning relevant clues).
   */
  public getTimelineKnowledge(): TimelineKnowledgeState {
    if (this.timelineKnowledgeDirty) {
      this.timelineKnowledgeDirty = false;
      this.cachedTimelineKnowledge.hourglass =
        this.discovered.has('hourglass_surface') ||
        this.discovered.has('hourglass_hall') ||
        this.discovered.has('hourglass_tower');
      this.cachedTimelineKnowledge.comet =
        this.discovered.has('comet_surface') ||
        this.discovered.has('hourglass_freq') ||
        this.discovered.has('comet_core_freq');
      this.cachedTimelineKnowledge.hollow =
        this.discovered.has('orbit_hollow') ||
        this.discovered.has('hollow_surface') ||
        this.discovered.has('hollow_observatory') ||
        this.discovered.has('hollow_dormancy_log') ||
        this.discovered.has('hollow_tidal_archive') ||
        this.discovered.has('hollow_debris');
      this.cachedTimelineKnowledge.debris =
        this.discovered.has('hollow_observatory') ||
        this.discovered.has('hollow_tidal_archive') ||
        this.discovered.has('hollow_debris');
    }
    return this.cachedTimelineKnowledge;
  }

  /**
   * Knowledge-gated celestial projection flags for the v0.35 Holographic Orrery Time-Scrub.
   */
  public fillOrreryKnowledge(out: OrreryKnowledgeState): OrreryKnowledgeState {
    out.homeworld = true;
    out.hourglass =
      this.discovered.has('hourglass_surface') ||
      this.discovered.has('hourglass_hall') ||
      this.discovered.has('hourglass_freq') ||
      this.discovered.has('hourglass_tower') ||
      this.discovered.has('hollow_gravity_seal');
    out.comet =
      this.discovered.has('comet_surface') ||
      this.discovered.has('hourglass_freq') ||
      this.discovered.has('comet_core_freq') ||
      this.discovered.has('echo_core') ||
      this.discovered.has('hollow_tidal_archive');
    out.hollow =
      this.discovered.has('orbit_hollow') ||
      this.discovered.has('hollow_surface') ||
      this.discovered.has('hollow_observatory') ||
      this.discovered.has('hollow_freq') ||
      this.discovered.has('hollow_debris') ||
      this.discovered.has('hollow_dormancy_log') ||
      this.discovered.has('hollow_gravity_seal') ||
      this.discovered.has('hollow_tidal_archive');
    out.debris =
      this.discovered.has('hollow_observatory') ||
      this.discovered.has('hollow_tidal_archive') ||
      this.discovered.has('hollow_debris');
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
    this.timelineKnowledgeDirty = true;
    this.hasLinkedStatueFlag = false;
    this.shipUnlockedFlag = false;
    this.campIntroDismissedFlag = false;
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
      if (typeof parsed.loopCount === 'number' && Number.isFinite(parsed.loopCount) && parsed.loopCount >= 1) {
        this.loopCounter = Math.floor(parsed.loopCount);
      }

      if (migrated || parsed.version !== 4) {
        this.save();
      }
    } catch {
      // Ignore storage or corrupted JSON failures gracefully
    }
  }

  private save(): void {
    try {
      const data: PersistedShipLog = {
        version: 4,
        discovered: Array.from(this.discovered),
        hasLinkedStatue: this.hasLinkedStatueFlag,
        shipUnlocked: this.shipUnlockedFlag,
        loopCount: this.loopCounter,
        campIntroDismissed: this.campIntroDismissedFlag,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore storage write failure
    }
  }
}
