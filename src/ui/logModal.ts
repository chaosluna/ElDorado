import { ShipLog } from '../core/shipLog';

export class LogModal {
  private readonly backdrop: HTMLDivElement;
  private readonly body: HTMLDivElement;
  private readonly log: ShipLog;

  private openFlag = false;
  private armedHardReset = false;
  private onHardReset: () => void;

  constructor(container: HTMLElement, log: ShipLog, onHardReset: () => void) {
    this.log = log;
    this.onHardReset = onHardReset;

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'modal-backdrop';

    const card = document.createElement('div');
    card.className = 'modal-card wide';

    const header = document.createElement('div');
    header.className = 'modal-header';
    const title = document.createElement('div');
    title.className = 'modal-title';
    title.textContent = '飞船推理日志（跨时间循环持久保存）';
    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'modal-close';
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', () => this.close());
    header.append(title, closeBtn);

    this.body = document.createElement('div');
    this.body.className = 'modal-body';

    card.append(header, this.body);
    this.backdrop.append(card);
    this.backdrop.addEventListener('click', (e) => {
      if (e.target === this.backdrop) this.close();
    });

    container.append(this.backdrop);
  }

  public get isOpen(): boolean {
    return this.openFlag;
  }

  public toggle(): void {
    if (this.openFlag) this.close();
    else this.open();
  }

  public open(): void {
    this.openFlag = true;
    this.armedHardReset = false;
    this.log.markRead();
    this.render();
    this.backdrop.classList.add('visible');
  }

  public close(): void {
    if (!this.openFlag) return;
    this.openFlag = false;
    this.armedHardReset = false;
    this.backdrop.classList.remove('visible');
  }

  private render(): void {
    const entries = this.log.getEntries();
    const homeEntries = entries.filter((e) => e.category === 'homeworld');
    const spaceEntries = entries.filter((e) => e.category === 'solar_system');

    this.body.innerHTML = '';

    const codeStatus = !this.log.launchCodeKnown
      ? '尚未查明'
      : !this.log.hasLinkedStatue
        ? '已掌握（需先激活记忆雕像）'
        : this.log.shipUnlocked || this.log.loopCount > 1
          ? '已解锁（可直接起飞）'
          : '已掌握（前往飞船输入即可解锁）';

    const stats = document.createElement('div');
    stats.className = 'log-stats';
    stats.innerHTML = `
      <span class="log-stat-chip">已发现线索：${this.log.getDiscoveredCount()} / ${this.log.getTotalCount()}</span>
      <span class="log-stat-chip">当前循环：#${this.log.loopCount}</span>
      <span class="log-stat-chip">发射权限：${codeStatus}</span>
    `;
    this.body.append(stats);

    this.appendSection('母星 · 壁炉星（Milestone 1 探索区）', homeEntries);
    this.appendSection('微型太阳系 · 轨道扫描记录', spaceEntries);

    const footer = document.createElement('div');
    footer.className = 'log-footer';
    const note = document.createElement('span');
    note.textContent = '提示：超新星爆发会重置所有地形与落沙，但本日志永久保留。';

    const resetAllBtn = document.createElement('button');
    resetAllBtn.type = 'button';
    resetAllBtn.className = 'danger-btn';
    resetAllBtn.textContent = this.armedHardReset ? '再次点击确认清空存档' : '清空存档并重玩引导';
    resetAllBtn.addEventListener('click', () => {
      if (!this.armedHardReset) {
        this.armedHardReset = true;
        resetAllBtn.textContent = '再次点击确认清空存档';
        return;
      }
      this.close();
      this.onHardReset();
    });

    footer.append(note, resetAllBtn);
    this.body.append(footer);
  }

  private appendSection(
    titleText: string,
    items: Array<{
      title: string;
      lockedTitle: string;
      description: string;
      keyClue?: boolean;
      unlocked: boolean;
    }>
  ): void {
    const heading = document.createElement('div');
    heading.className = 'log-section-title';
    heading.textContent = titleText;
    this.body.append(heading);

    const grid = document.createElement('div');
    grid.className = 'log-grid';

    for (const item of items) {
      const card = document.createElement('div');
      card.className = `log-card${item.unlocked ? '' : ' locked'}${item.unlocked && item.keyClue ? ' key-clue' : ''}`;

      const cardTitle = document.createElement('div');
      cardTitle.className = 'log-card-title';
      const tSpan = document.createElement('span');
      tSpan.textContent = item.unlocked ? item.title : item.lockedTitle;
      cardTitle.append(tSpan);

      if (item.unlocked && item.keyClue) {
        const badge = document.createElement('span');
        badge.className = 'log-card-badge';
        badge.textContent = '核心线索';
        cardTitle.append(badge);
      }

      const desc = document.createElement('div');
      desc.className = 'log-card-desc';
      desc.textContent = item.unlocked
        ? item.description
        : '尚未探索此区域。继续探索母星或驾驶飞船前往对应轨道扫描以记录线索。';

      card.append(cardTitle, desc);
      grid.append(card);
    }

    this.body.append(grid);
  }
}
