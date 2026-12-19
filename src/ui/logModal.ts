import { evaluateWorldPuzzleProgress, REGION_LABELS, ShipLog, ShipLogNodeState } from '../core/shipLog';
import { ClueId, ResonanceCode, TIMELINE_WINDOWS, UPGRADE_LIST } from '../core/types';
import type { GridDoor, PlanetId } from '../planet/planetTypes';
import { PlanetBody, SolarSystem } from '../space/solarSystem';
import { appendTimelineMarks, bindScrubControl, mkEl } from './hud';

const GRAPH_W = 720;
const GRAPH_H = 582;
const SVG_NS = 'http://www.w3.org/2000/svg';

export interface LogOrreryContext {
  solar: SolarSystem;
  getLiveElapsed: () => number;
  getBeaconPlanetId: () => PlanetBody['id'] | null;
  getDoors?: (pid: PlanetId) => readonly GridDoor[] | undefined;
  onPreviewFrequency: (code: ResonanceCode, isHover: boolean) => void;
  onScrubChange?: (sec: number | null) => void;
}

export function createLogModal(
  container: HTMLElement,
  log: ShipLog,
  onHardReset: () => void,
  orreryCtx: LogOrreryContext
) {
  let openFlag = false;
  let armedHardReset = false;
  let selectedId: ClueId = 'campfire_wake';
  let scrubSec: number | null = null;

  const backdrop = mkEl('div', 'modal-backdrop');
  const card = mkEl('div', 'modal-card wide graph-modal');
  const header = mkEl('div', 'modal-header');
  const title = mkEl('div', 'modal-title', '飞船网状推理日志（跨循环持久保存）');
  const closeBtn = mkEl('button', 'modal-close', '✕');
  closeBtn.addEventListener('click', () => close());
  header.append(title, closeBtn);

  const body = mkEl('div', 'modal-body');

  card.append(header, body);
  backdrop.append(card);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  container.append(backdrop);

  function toggle(): void {
    if (openFlag) close();
    else open();
  }

  function open(focusId?: ClueId): void {
    openFlag = true;
    armedHardReset = false;
    if (focusId) {
      selectedId = focusId;
    }
    log.markRead();
    render();
    backdrop.classList.add('visible');
  }

  function close(): void {
    if (!openFlag) return;
    openFlag = false;
    armedHardReset = false;
    if (scrubSec !== null) {
      scrubSec = null;
      orreryCtx.onScrubChange?.(null);
    }
    backdrop.classList.remove('visible');
  }

  function clearScrub(): void {
    if (scrubSec !== null) {
      scrubSec = null;
      if (openFlag) render();
    }
  }

  function render(): void {
    const nodes = log.getNodes();
    const nodeMap = new Map<ClueId, ShipLogNodeState>();
    for (const n of nodes) nodeMap.set(n.id, n);

    if (!nodeMap.has(selectedId)) {
      selectedId = 'campfire_wake';
    }

    body.innerHTML = '';

    // 1. Top Stats + 3-Frequency Resonance Progress Bar
    const codeStatus = !log.launchCodeKnown
      ? '尚未查明'
      : !log.hasLinkedStatue
        ? '已掌握（需激活雕像）'
        : log.shipUnlocked || log.loopCount > 1
          ? '已解锁（直接起飞）'
          : '已掌握（前往飞船解锁）';

    const stats = mkEl('div', 'log-stats');
    const sealCount = log.coreSealCount;
    const resonanceChip = log.hasAllCoreSeals
      ? '<span class="log-stat-chip golden">✦ 黄金星核共鸣态已觉醒</span>'
      : sealCount > 0
        ? `<span class="log-stat-chip seal-missing">距黄金共鸣还差：${log.getMissingCoreSealPlanets().join('·')}</span>`
        : '';
    stats.innerHTML = `<span class="log-stat-chip">推理节点：${log.getDiscoveredCount()} / ${log.getTotalCount()}</span><span class="log-stat-chip">星核秘库：${sealCount} / 4</span>${resonanceChip}<span class="log-stat-chip">当前循环：#${log.loopCount}</span><span class="log-stat-chip">飞船权限：${codeStatus}</span>`;
    body.append(stats);

    // 3-Segment Resonance Frequency Bar (▲-04 / ◆-19 / ✦-82 / ●-61)
    const freqBar = mkEl('div', 'freq-bar');
    for (const f of log.getFrequencies()) {
      const slot = mkEl('button', `freq-slot${f.unlocked ? ' unlocked' : ''}`);
      slot.innerHTML = `<span class="freq-code">${f.unlocked ? f.code : '??-??'}</span><span class="freq-meta">${f.name} · ${f.planetName}</span>`;
      slot.addEventListener('click', () => {
        if (f.unlocked) orreryCtx.onPreviewFrequency(f.code, false);
        selectedId = f.clueId;
        render();
      });
      slot.addEventListener('mouseenter', () => {
        if (f.unlocked) orreryCtx.onPreviewFrequency(f.code, true);
      });
      freqBar.append(slot);
    }
    body.append(freqBar);

    // 1.25 Four-Planet Core Vault / Upgrade Strip (cross-loop persisted in ShipLog v7, zero migration)
    const upgradeBar = mkEl('div', 'upgrade-log-bar');
    const knowsCore = log.hasAnyCoreLog || sealCount > 0;
    const seals = log.getCoreSeals();
    for (let i = 0; i < seals.length; i++) {
      const s = seals[i];
      const slot = mkEl('div', `upgrade-log-slot ${s.cls}${s.unlocked ? ' unlocked' : ''}`);
      slot.innerHTML = s.unlocked
        ? `<span class="upgrade-log-head">${s.icon} ${s.name}</span><span class="upgrade-log-meta">${UPGRADE_LIST[i]?.effect ?? '直出外环 +20s 超频'}</span>`
        : `<span class="upgrade-log-head">？ ${s.planetName}${knowsCore ? '秘库' : ' · 未知秘库'}</span><span class="upgrade-log-meta">${knowsCore ? s.hint : '尚未探明'}</span>`;
      upgradeBar.append(slot);
    }
    body.append(upgradeBar);

    // 1.3 Single-row 8-Puzzle Progress Bar (deep L3-L4 + backside continent)
    const pz = evaluateWorldPuzzleProgress(orreryCtx.getDoors ?? (() => undefined), log);
    const pzBar = mkEl('div', 'puzzle-progress-bar');
    const pzList = mkEl('div', 'pz-planets');
    for (let p = 0; p < 4; p++) {
      const pill = mkEl('span', 'pz-planet');
      pill.append(mkEl('span', '', seals[p].planetName.slice(0, 2)));
      for (let j = 0; j < 2; j++) {
        const it = pz.items[p * 2 + j];
        pill.append(mkEl('span', `pz-dot${it.solved ? ' solved' : ''}`, '', `${it.name} · ${it.hint}`));
      }
      pzList.append(pill);
    }
    pzBar.append(mkEl('span', '', `深地与背面谜题：${pz.solved} / 8`), pzList);
    body.append(pzBar);

    // 1.5 Holographic Orrery Time-Scrub Strip (click/drag timeline to preview orbits without extra buttons)
    body.append(buildOrreryScrubSection());

    // 2. Interactive Networked Graph Canvas (SVG edges + Region Clusters + Clickable Nodes)
    const graphWrap = mkEl('div', 'log-graph-scroll');
    const canvas = mkEl('div', 'log-graph-canvas');
    canvas.style.width = `${GRAPH_W}px`;
    canvas.style.height = `${GRAPH_H}px`;

    // Region background cluster frames
    const clusters: readonly (readonly [string, number, number, number, number, string])[] = [
      [REGION_LABELS.homeworld.name, 14, 12, 392, 280, 'rgba(105,226,156,.22)'],
      [REGION_LABELS.hourglass.name, 418, 12, 288, 186, 'rgba(245,180,84,.24)'],
      [REGION_LABELS.comet.name, 418, 206, 288, 162, 'rgba(110,242,255,.24)'],
      [REGION_LABELS.hollow.name, 14, 376, 692, 194, 'rgba(180,140,255,.28)'],
    ];
    for (const [label, x, y, w, h, color] of clusters) {
      const box = mkEl('div', 'log-region-box');
      box.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;border-color:${color}`;
      box.append(mkEl('span', 'log-region-label', label));
      canvas.append(box);
    }

    // SVG connecting lines layer
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'log-graph-svg');
    svg.setAttribute('width', String(GRAPH_W));
    svg.setAttribute('height', String(GRAPH_H));
    svg.setAttribute('viewBox', `0 0 ${GRAPH_W} ${GRAPH_H}`);

    const defs = document.createElementNS(SVG_NS, 'defs');
    defs.innerHTML = [
      ['active', '#6ef2ff'],
      ['rumor', '#f5b454'],
      ['dim', 'rgba(130,170,220,.35)'],
    ]
      .map(
        ([id, fill]) =>
          `<marker id="arrow-${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,1 L7,4 L0,7 Z" fill="${fill}"/></marker>`
      )
      .join('');
    svg.appendChild(defs);

    const drawnEdges = new Set<string>();
    for (const src of nodes) {
      for (const targetId of src.links) {
        const dst = nodeMap.get(targetId);
        if (!dst) continue;
        const edgeKey = `${src.id}->${dst.id}`;
        if (drawnEdges.has(edgeKey)) continue;
        drawnEdges.add(edgeKey);

        const bothUnlocked = src.unlocked && dst.unlocked;
        const srcUnlockedRumor = src.unlocked && !dst.unlocked;
        const isHighlighted = src.id === selectedId || dst.id === selectedId;

        const dx = dst.graphX - src.graphX;
        const dy = dst.graphY - src.graphY;
        const len = Math.hypot(dx, dy) || 1;
        const padStart = 24;
        const padEnd = 28;
        const x1 = src.graphX + (dx / len) * padStart;
        const y1 = src.graphY + (dy / len) * padStart;
        const x2 = dst.graphX - (dx / len) * padEnd;
        const y2 = dst.graphY - (dy / len) * padEnd;

        const line = document.createElementNS(SVG_NS, 'line');
        line.setAttribute('x1', x1.toFixed(1));
        line.setAttribute('y1', y1.toFixed(1));
        line.setAttribute('x2', x2.toFixed(1));
        line.setAttribute('y2', y2.toFixed(1));

        if (bothUnlocked) {
          line.setAttribute('stroke', isHighlighted ? '#9cfcff' : 'rgba(110, 242, 255, 0.62)');
          line.setAttribute('stroke-width', isHighlighted ? '2.2' : '1.5');
          line.setAttribute('marker-end', 'url(#arrow-active)');
        } else if (srcUnlockedRumor) {
          line.setAttribute('stroke', isHighlighted ? '#ffd87a' : 'rgba(245, 180, 84, 0.58)');
          line.setAttribute('stroke-width', isHighlighted ? '2' : '1.4');
          line.setAttribute('stroke-dasharray', '4 3');
          line.setAttribute('marker-end', 'url(#arrow-rumor)');
        } else {
          line.setAttribute('stroke', 'rgba(120, 155, 200, 0.2)');
          line.setAttribute('stroke-width', '1');
          line.setAttribute('stroke-dasharray', '3 4');
          line.setAttribute('marker-end', 'url(#arrow-dim)');
        }
        svg.appendChild(line);
      }
    }
    canvas.append(svg);

    // Interactive Node Pills
    for (const node of nodes) {
      const classes = ['log-node', `region-${node.region}`, node.unlocked ? 'unlocked' : node.visibleInGraph ? 'rumor' : 'locked'];
      if (node.keyClue && node.unlocked) classes.push('key-node');
      if (node.frequencyCode && node.unlocked) classes.push('freq-node');
      if (node.id === selectedId) classes.push('selected');
      const btn = mkEl('button', classes.join(' '));
      btn.dataset.clueId = node.id;
      btn.style.left = `${node.graphX}px`;
      btn.style.top = `${node.graphY}px`;
      const labelText = node.unlocked
        ? node.shortTitle
        : node.visibleInGraph
          ? `? ${node.lockedTitle.split('·').pop()?.trim() ?? node.lockedTitle}`
          : '？？？';
      btn.append(mkEl('span', 'log-node-title', labelText));
      if (node.hasMoreToExplore) {
        btn.append(mkEl('span', 'log-more-badge', '✦ 待探索', '此处仍有未发现的关联线索'));
      }
      btn.addEventListener('click', () => {
        selectedId = node.id;
        render();
      });
      canvas.append(btn);
    }

    graphWrap.append(canvas);
    body.append(graphWrap);

    // 3. Selected Node Detail Inspector Card
    const selected = nodeMap.get(selectedId)!;
    const detail = mkEl('div', `log-detail-card${selected.unlocked ? '' : ' locked'}`);
    const detailHead = mkEl('div', 'log-detail-head');
    const badges = mkEl('div', 'log-detail-badges');
    badges.append(mkEl('span', 'log-detail-chip', REGION_LABELS[selected.region].name));
    if (selected.unlocked && selected.frequencyCode) {
      badges.append(mkEl('span', 'log-detail-chip freq', `共鸣频率 ${selected.frequencyCode}`));
    }
    if (selected.hasMoreToExplore) {
      badges.append(mkEl('span', 'log-detail-chip more', '✦ 此处仍有待探索'));
    }
    detailHead.append(mkEl('div', 'log-detail-title', selected.unlocked ? selected.title : selected.lockedTitle), badges);

    const dDesc = mkEl(
      'div',
      'log-detail-desc',
      selected.unlocked
        ? selected.description
        : selected.visibleInGraph
          ? '已从关联线索获知此处的存在。前往对应区域探索或扫描遗迹以揭晓完整内容！'
          : '尚未探明的未知节点。继续探索壁炉星、沙漏星或驾驶飞船扫描其他天体以建立推理连线。'
    );
    detail.append(detailHead, dDesc);

    // Quick clickable linked-clue chips
    if (selected.unlocked && selected.links.length > 0) {
      const linkRow = mkEl('div', 'log-detail-links');
      linkRow.append(mkEl('span', 'log-link-prefix', '关联指向：'));
      for (const tid of selected.links) {
        const target = nodeMap.get(tid);
        if (!target) continue;
        const chip = mkEl(
          'button',
          `log-link-chip${target.unlocked ? ' done' : ' pending'}`,
          target.unlocked ? `→ ${target.shortTitle}` : `✦ 待探索：${target.lockedTitle}`
        );
        chip.addEventListener('click', () => {
          selectedId = tid;
          render();
        });
        linkRow.append(chip);
      }
      detail.append(linkRow);
    }

    body.append(detail);

    // 4. Footer with hard reset button
    const footer = mkEl('div', 'log-footer');
    const resetAllBtn = mkEl('button', 'danger-btn', armedHardReset ? '再次点击确认清空存档' : '清空存档并重玩');
    resetAllBtn.addEventListener('click', () => {
      if (!armedHardReset) {
        armedHardReset = true;
        resetAllBtn.textContent = '再次点击确认清空存档';
        return;
      }
      close();
      onHardReset();
    });
    footer.append(mkEl('span', '', '提示：点击任意图谱节点查看详情；超新星重置地形但本日志、共鸣频率与永久强化永久留存。'), resetAllBtn);
    body.append(footer);
  }

  function buildOrreryScrubSection(): HTMLDivElement {
    const wrap = mkEl('div', 'log-orrery-wrap');

    const tlKnowledge = log.getTimelineKnowledge();
    const orreryKnowledge = log.getOrreryKnowledge();
    const liveElapsed = Math.max(0, Math.min(TIMELINE_WINDOWS.durationSec, orreryCtx.getLiveElapsed()));
    const pct = (sec: number) => `${((sec / TIMELINE_WINDOWS.durationSec) * 100).toFixed(2)}%`;

    const head = mkEl('div', 'log-orrery-head');
    const label = mkEl('span', 'log-orrery-label');
    const scrubDisplay = mkEl('button', 'log-orrery-reset');

    const tl = mkEl(
      'div',
      `hud-timeline log-orrery-timeline visible scrubbable${tlKnowledge.hourglass ? ' has-hourglass' : ''}${tlKnowledge.comet ? ' has-comet' : ''}${tlKnowledge.hollow ? ' has-hollow' : ''}${tlKnowledge.debris ? ' has-debris' : ''}${scrubSec !== null ? ' scrubbing' : ''}`
    );
    tl.setAttribute('aria-label', '星象时间推演滑块');

    const track = mkEl('div', 'tl-track');
    const fill = mkEl('div', 'tl-fill');
    fill.style.width = pct(liveElapsed);
    const liveNeedle = mkEl('div', 'tl-needle');
    liveNeedle.style.left = pct(liveElapsed);
    const scrubNeedle = mkEl('div', 'tl-scrub-needle');
    track.append(fill);
    appendTimelineMarks(track);
    track.append(liveNeedle, scrubNeedle);
    tl.append(mkEl('span', 'tl-end', '0:00'), track, mkEl('span', 'tl-end', '3:30'));

    const previewBox = mkEl('div', 'log-orrery-preview');
    const canvas = document.createElement('canvas');
    canvas.className = 'log-orrery-canvas';
    canvas.width = 460;
    canvas.height = 176;
    const summaryEl = mkEl('div', 'log-orrery-summary');
    previewBox.append(canvas, summaryEl);

    const syncPreview = () => {
      if (scrubSec === null) {
        tl.classList.remove('scrubbing');
        delete tl.dataset.scrubSec;
        label.textContent = '星象推演时间轴（点击或滑动预测 0:00–3:30 轨道与已知时间窗）';
        scrubDisplay.classList.remove('visible');
        previewBox.classList.remove('visible');
        return;
      }
      const s = Math.max(0, Math.min(TIMELINE_WINDOWS.durationSec, Math.round(scrubSec)));
      const mm = Math.floor(s / 60);
      const ss = String(s % 60).padStart(2, '0');
      tl.classList.add('scrubbing');
      tl.dataset.scrubSec = String(s);
      scrubNeedle.style.left = pct(s);
      label.textContent = `✦ 星象推演预览 T+${mm}:${ss}`;
      scrubDisplay.textContent = '↺ 复位实时';
      scrubDisplay.classList.add('visible');
      previewBox.classList.add('visible');

      const beaconPid = orreryCtx.getBeaconPlanetId();
      const ctx = canvas.getContext('2d');
      if (ctx) {
        orreryCtx.solar.renderMiniOrrery(ctx, canvas.width, canvas.height, liveElapsed, {
          scrubSec: s,
          knowledge: orreryKnowledge,
          beaconPlanetId: beaconPid,
        });
      }

      const notes: string[] = [];
      for (const p of orreryCtx.solar.planets) {
        if (!orreryKnowledge[p.id]) continue;
        const fc = orreryCtx.solar.getMacroForecast(p.id, s);
        const bNote = beaconPid === p.id ? ` (${fc.beaconExpected})` : '';
        notes.push(`${p.shortName}：${fc.label}${bNote}`);
      }
      summaryEl.textContent = notes.join('  |  ');
    };

    scrubDisplay.addEventListener('click', (e) => {
      e.stopPropagation();
      scrubSec = null;
      orreryCtx.onScrubChange?.(null);
      syncPreview();
    });

    bindScrubControl(tl, track, () => openFlag, (clientX, r) => {
      const ratio = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      scrubSec = Math.round(ratio * TIMELINE_WINDOWS.durationSec);
      orreryCtx.onScrubChange?.(scrubSec);
      syncPreview();
    });

    head.append(label, scrubDisplay);
    wrap.append(head, tl, previewBox);
    syncPreview();
    return wrap;
  }

  return {
    get isOpen() { return openFlag; },
    toggle,
    open,
    close,
    clearScrub,
  };
}
export type LogModal = ReturnType<typeof createLogModal>;
