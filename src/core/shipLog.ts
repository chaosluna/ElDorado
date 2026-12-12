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
      '你在母星篝火旁醒来。壁炉星地表拥有可呼吸大气；东侧发射台上的探索飞船处于锁定状态，再往东的村庄观测站西门被金沙掩埋，需要用采样枪清理进入。',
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
      '飞船舱门由四位数字发射密码锁死。密码记录在东侧村庄观测站终端中；首次启航前还需激活古代记忆雕像同步时间回溯场。一旦记入日志，后续循环可直接登船起飞。',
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
    description: `已从观测站终端读取飞船发射密码：${LAUNCH_CODE}。隔间薄冰门后方供奉着古代记忆雕像，融冰激活雕像后即可驾船升空探索太阳系。`,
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
      '雕像与你的记忆产生共振，恒星赫利俄斯 180 秒时间循环随之启动，观测站东侧光门也同步解封。超新星爆发会重置所有地形与介质，唯有日志知识跨越循环永存。',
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
      '先民手记：“薄冰遇热化水，水触熔岩则凝为玄武岩桥，并激起足以托举身躯的炽热蒸汽。我们曾在熔池左上方凿出一间密龛，唯借蒸汽升力方可登临。”',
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
      '【古代共鸣频率 I · 焰脉：▲-04】已入库！借水岩凝桥与蒸汽上升气流登临密龛后读取的铭文提示：水与熔岩赋予的玄武岩桥与蒸汽之翼，亦是踏足冰彗星寒核圣殿的唯一阶梯。',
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
      '残碑记载了先民在三处奇观埋下的共鸣频率：壁炉星地热腔「焰脉」、沙漏星流沙神殿「流沙」、冰彗星近星融开的寒核「霜轨」与终局调谐核心。外环碎空星的奇点仍在沉眠。',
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
      '沙漏星无自然大气，须留意氧气表并善用飞船与地下补氧晶簇。天穹裂隙随 180 秒循环持续向三层流沙神殿倾泻金沙：早窗下殿畅通，中窗沙坡可登高，晚窗东侧大沙丘抽空露出逆向漏斗塔。',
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
      '下殿石碑揭示了中殿机关：主沙瀑直落中央分流楔石，默认七成半沙流向右堆成斜坡并最终掩埋下殿。若在楔石右侧喷沙筑堤改道，或将右翼沙搬入左侧压重感应皿（满 420 粒），即可打开上殿古代光门！',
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
      '【古代共鸣频率 II · 流沙：◆-19】已入库！密室星象铭文进一步指向椭圆轨道的冰彗星：每轮 1:05–2:05 掠过恒星近星点时，其北裂隙的万年玄冰将在炽热星光下自行融解。',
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
      '晚窗沙丘抽空后显露的尖塔内藏有先民残卷：先民构建 180 秒时间回溯场与三段共鸣频率，正是为了在恒星赫利俄斯坍缩前，于冰彗星寒核调谐核心奏响三频齐鸣、定格星云。塔内另有通往上层回廊的近道。',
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
      '冰彗星无自然大气，沿大偏心率椭圆轨道运行。北裂隙被采样枪无法融化的万年玄冰封死；每轮 1:05–2:05 掠过恒星近星点时，炽热辐射将自动融穿玄冰并向中层灌注融水（可在飞船舱内按 C 打盹快进等待窗口）。',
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
      '【古代共鸣频率 III · 霜轨：✦-82】已入库！在近星点融通北裂隙、融开中层薄冰栓引水浇灭地核熔岩凝出玄武岩桥，并乘零燃料高压蒸汽柱直抵圣殿后收录。圣殿核心即终局调谐台，东侧单向光门已解封返船。',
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
      '位于冰彗星寒核圣殿的终极谐振控制台。依次调谐「焰脉 ▲-04」「流沙 ◆-19」「霜轨 ✦-82」三段古代共鸣频率，即可在超新星坍缩前定格赫利俄斯、奏响恒星回响！',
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
      '【碎空星伏笔 I】在壁炉星地热腔东侧冰封密室，借喷沙沉水置换抬升水位激活水感皿后觅得先民残碑：“我们在外环碎空星的地核监测到一颗正在休眠的微型引力奇点。它与赫利俄斯的 180 秒脉动同频呼吸，唯有当恒星逼近红巨星极值时，奇点潮汐才会震松碎空星表层的古石桥。”',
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
      '地壳内部监测到强引力奇点与灼热岩浆流，悬空古石桥正在随循环时间蚀断。轨道遥测已标定西侧着陆台，可驾船着陆探访熔核悬桥与奇点圣殿。',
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
      '【碎空星伏笔 II】在沙漏星早窗下殿东壁融开封冰、引冰水注满水感皿后开启的先民秘室中刻有重力测绘铭文：“碎空星深层遗迹的奇点场可局部反转重力，令砂石与行者倒悬于穹顶。先民曾预留第四枚圆环符文（●），待奇点苏醒之日再启外环航路。”',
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
      '【碎空星伏笔 III】在冰彗星地核西壁融冰潜入双薄冰栓分流室，同步引冰水触发水感皿与熔池汽压皿后开启的档案室记载：“奇点休眠并非终结，而是先民用冰彗星寒核回响场为外环争取的最后缓冲。一旦星系潮汐临界，熔蚀古桥将崩塌并敞开直抵奇点圣殿的裂隙。”',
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
      '碎空星无自然大气、低重力（0.72×），须留意氧气并善用飞船与补氧晶簇。东侧三跨脆蚀古岩悬桥正受上方熔岩持续滴蚀，将于 1:45 彻底崩塌；在桥面喷沙隔热（或融冰凝结玄武岩盾）可延缓蚀穿、抢先冲抵东侧熔核天文台。',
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
      '护桥过渊抵达东侧天文台。地板东端开有一道 6px 窄缝（宇航员走过不掉坑，可投入探测信标照亮下方漆黑暗腔），隔缝融开暗腔薄冰水袋浇向熔岩铁栅起汽触发汽压皿，即可提前打开西下方维护光门直抵奇点圣殿；档案亦记述 1:45 悬桥崩塌时中跨封匣将坠入奇点，于 1:52 从外环白洞抛射现身。',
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
      '【古代共鸣频率 IV · 碎空：●-61】已入库！经天文台蒸汽捷径或 1:45 断桥砸开的顶盖裂隙潜入奇点圣殿，借中央奇点反重力升流区无耗燃料飘上西高台收录。东侧维护通道可安全返船，或直落奇点底心借白洞跃迁至外环残骸带。',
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
      '【先民真钥 · 碎空频率备份 ●-61】1:52 后于外环白洞残骸带对接摔裂封匣所得！三枚旧星碎空残碑至此收束：先民预留第四频率「●-61」接入冰彗星寒核调谐台，借碎空奇点至赫利俄斯的引力虹吸桥彻底平息坍缩、重塑黄金乡新生星环。',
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
