import { ClueDefinition, ClueId, LAUNCH_CODE } from './types';

const STORAGE_KEY = 'eldorado_ship_log_v1';

export const CLUE_CATALOG: ClueDefinition[] = [
  {
    id: 'campfire_wake',
    category: 'homeworld',
    title: '壁炉星 · 篝火营地',
    lockedTitle: '壁炉星 · 营地线索',
    description:
      '你在母星篝火旁醒来。东侧发射台上的探索飞船处于锁定状态；再往东的村庄观测站入口被山体落沙掩埋，需要用便携式采样枪清理进入。',
  },
  {
    id: 'ship_locked',
    category: 'homeworld',
    title: '发射台 · 上锁的探索飞船',
    lockedTitle: '发射台 · 未知机械',
    description:
      '飞船舱门由四位数字发射密码锁死。密码记录在东侧村庄观测站的终端中；一旦记入日志，后续循环可直接解锁起飞。',
  },
  {
    id: 'launch_code',
    category: 'homeworld',
    title: `村庄观测站 · 发射密码 ${LAUNCH_CODE}`,
    lockedTitle: '村庄观测站 · 发射密码',
    description: `已从观测站终端读取飞船发射密码：${LAUNCH_CODE}。可返回发射台解锁并登船升空，探索微型太阳系。`,
    keyClue: true,
  },
  {
    id: 'memory_statue',
    category: 'homeworld',
    title: '观测站密室 · 古代记忆雕像',
    lockedTitle: '观测站密室 · 古代遗物',
    description:
      '雕像与你的记忆产生共振，太阳系 180 秒时间循环随之启动。每当恒星爆发超新星，世界物理将彻底重置，唯有日志中的线索得以跨越时间留存。',
    keyClue: true,
  },
  {
    id: 'geothermal_stele',
    category: 'homeworld',
    title: '溪谷地热腔 · 相变石碑',
    lockedTitle: '溪谷地下 · 未知石碑',
    description:
      '石碑刻有古代建筑师手记：“薄冰遇热化水，水触熔岩成石并生蒸汽；唯古代遗迹基岩历劫不毁。”采样枪永远无法破坏遗迹基岩。',
  },
  {
    id: 'ruin_chronicle',
    category: 'homeworld',
    title: '遗迹高地 · 星图残碑',
    lockedTitle: '遗迹高地 · 未知碑文',
    description:
      '残碑记载了母星之外的三颗奇观天体：持续落沙填满神殿的「沙漏星」、近太阳融冰的「冰彗星」，以及岩浆腐蚀岩桥的「碎空星」。',
  },
  {
    id: 'orbit_hourglass',
    category: 'solar_system',
    title: '轨道扫描 · 沙漏星',
    lockedTitle: '太阳系轨道 · 未知沙漠行星',
    description:
      '检测到巨大沙流在行星地下空洞持续倾泻。着陆与地下神殿谜题将在后续阶段开放。',
  },
  {
    id: 'orbit_comet',
    category: 'solar_system',
    title: '轨道扫描 · 冰彗星',
    lockedTitle: '太阳系轨道 · 未知冰质天体',
    description:
      '椭圆轨道周期性贴近恒星，表层冰壳在近星点剧烈融化，似乎包裹着一处古代核心。',
  },
  {
    id: 'orbit_hollow',
    category: 'solar_system',
    title: '轨道扫描 · 碎空星',
    lockedTitle: '太阳系轨道 · 未知裂壳行星',
    description:
      '地壳内部监测到强引力奇点与高热岩浆活动，悬空岩桥结构正在随时间瓦解。',
  },
];

interface PersistedShipLog {
  discovered: ClueId[];
  hasLinkedStatue: boolean;
  shipUnlocked: boolean;
  loopCount: number;
}

export class ShipLog {
  private discovered = new Set<ClueId>();
  private hasLinkedStatueFlag = false;
  private shipUnlockedFlag = false;
  private loopCounter = 1;
  private unread = false;
  private listeners = new Set<(newClue?: ClueDefinition) => void>();

  constructor() {
    this.load();
    // Always start with the wake-up orientation clue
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

  public getEntries(): Array<ClueDefinition & { unlocked: boolean }> {
    return CLUE_CATALOG.map((item) => ({
      ...item,
      unlocked: this.discovered.has(item.id),
    }));
  }

  public resetAllProgress(): void {
    this.discovered.clear();
    this.discovered.add('campfire_wake');
    this.hasLinkedStatueFlag = false;
    this.shipUnlockedFlag = false;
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
      if (Array.isArray(parsed.discovered)) {
        for (const id of parsed.discovered) {
          if (CLUE_CATALOG.some((c) => c.id === id)) {
            this.discovered.add(id as ClueId);
          }
        }
      }
      if (typeof parsed.hasLinkedStatue === 'boolean') {
        this.hasLinkedStatueFlag = parsed.hasLinkedStatue;
      }
      if (typeof parsed.shipUnlocked === 'boolean') {
        this.shipUnlockedFlag = parsed.shipUnlocked;
      }
      if (typeof parsed.loopCount === 'number' && parsed.loopCount >= 1) {
        this.loopCounter = Math.floor(parsed.loopCount);
      }
    } catch {
      // Ignore storage failures (e.g. private browsing restrictions)
    }
  }

  private save(): void {
    try {
      const data: PersistedShipLog = {
        discovered: Array.from(this.discovered),
        hasLinkedStatue: this.hasLinkedStatueFlag,
        shipUnlocked: this.shipUnlockedFlag,
        loopCount: this.loopCounter,
      };
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
    } catch {
      // Ignore storage write failure
    }
  }
}
