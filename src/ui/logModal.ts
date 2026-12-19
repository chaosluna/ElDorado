import { REGION_LABELS, ShipLog, ShipLogNodeState } from '../core/shipLog';
import { ClueId, ResonanceCode, TIMELINE_WINDOWS, UPGRADE_LIST } from '../core/types';
import { PlanetBody, SolarSystem } from '../space/solarSystem';
import { mkEl } from './hud';

const GRAPH_W = 720;
const GRAPH_H = 582;
const SVG_NS = 'http://www.w3.org/2000/svg';

export interface LogOrreryContext {
  solar: SolarSystem;
  getLiveElapsed: () => number;
  getBeaconPlanetId: () => PlanetBody['id'] | null;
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
  let activeScrubDrag: ((clientX: number) => void) | null = null;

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

  window.addEventListener('mousemove', (e) => {
    if (!activeScrubDrag) return;
    if (!openFlag) {
      activeScrubDrag = null;
      return;
    }
    e.preventDefault();
    activeScrubDrag(e.clientX);
  });
  window.addEventListener('mouseup', () => {
    activeScrubDrag = null;
  });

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

    const stats = document.createElement('div');
    stats.className = 'log-stats';
    stats.innerHTML = `
      <span class="log-stat-chip">推理节点：${log.getDiscoveredCount()} / ${log.getTotalCount()}</span>
      <span class="log-stat-chip">永久强化：${log.upgradeCount} / ${UPGRADE_LIST.length}</span>
      <span class="log-stat-chip">当前循环：#${log.loopCount}</span>
      <span class="log-stat-chip">飞船权限：${codeStatus}</span>
    `;
    body.append(stats);

    // 3-Segment Resonance Frequency Bar (▲-04 / ◆-19 / ✦-82)
    const freqBar = document.createElement('div');
    freqBar.className = 'freq-bar';
    const freqs = log.getFrequencies();
    for (const f of freqs) {
      const slot = document.createElement('button');
      slot.type = 'button';
      slot.className = `freq-slot${f.unlocked ? ' unlocked' : ''}`;
      slot.innerHTML = `
        <span class="freq-code">${f.unlocked ? f.code : '??-??'}</span>
        <span class="freq-meta">${f.name} · ${f.planetName}</span>
      `;
      slot.addEventListener('click', () => {
        if (f.unlocked) {
          orreryCtx.onPreviewFrequency(f.code, false);
        }
        selectedId = f.clueId;
        render();
      });
      slot.addEventListener('mouseenter', () => {
        if (f.unlocked) {
          orreryCtx.onPreviewFrequency(f.code, true);
        }
      });
      freqBar.append(slot);
    }
    body.append(freqBar);

    // 1.25 Permanent Upgrades Badge Strip (cross-loop persisted in ShipLog v7)
    const upgradeBar = document.createElement('div');
    upgradeBar.className = 'upgrade-log-bar';
    for (const u of UPGRADE_LIST) {
      const owned = log.hasUpgrade(u.id);
      const slot = document.createElement('div');
      slot.className = `upgrade-log-slot ${u.cls}${owned ? ' unlocked' : ''}`;
      slot.innerHTML = owned
        ? `<span class="upgrade-log-head">${u.icon} ${u.name}</span><span class="upgrade-log-meta">${u.effect}</span>`
        : `<span class="upgrade-log-head">？ 未解锁强化装备</span><span class="upgrade-log-meta">携星核过载电荷破封背面秘库</span>`;
      upgradeBar.append(slot);
    }
    body.append(upgradeBar);

    // 1.5 Holographic Orrery Time-Scrub Strip (click/drag timeline to preview orbits without extra buttons)
    body.append(buildOrreryScrubSection());

    // 2. Interactive Networked Graph Canvas (SVG edges + Region Clusters + Clickable Nodes)
    const graphWrap = document.createElement('div');
    graphWrap.className = 'log-graph-scroll';

    const canvas = document.createElement('div');
    canvas.className = 'log-graph-canvas';
    canvas.style.width = `${GRAPH_W}px`;
    canvas.style.height = `${GRAPH_H}px`;

    // Region background cluster frames
    const clusters: Array<{ label: string; x: number; y: number; w: number; h: number; color: string }> = [
      { label: REGION_LABELS.homeworld.name, x: 14, y: 12, w: 392, h: 280, color: 'rgba(105, 226, 156, 0.22)' },
      { label: REGION_LABELS.hourglass.name, x: 418, y: 12, w: 288, h: 186, color: 'rgba(245, 180, 84, 0.24)' },
      { label: REGION_LABELS.comet.name, x: 418, y: 206, w: 288, h: 162, color: 'rgba(110, 242, 255, 0.24)' },
      { label: REGION_LABELS.hollow.name, x: 14, y: 376, w: 692, h: 194, color: 'rgba(180, 140, 255, 0.28)' },
    ];
    for (const c of clusters) {
      const box = document.createElement('div');
      box.className = 'log-region-box';
      box.style.left = `${c.x}px`;
      box.style.top = `${c.y}px`;
      box.style.width = `${c.w}px`;
      box.style.height = `${c.h}px`;
      box.style.borderColor = c.color;
      const lbl = document.createElement('span');
      lbl.className = 'log-region-label';
      lbl.textContent = c.label;
      box.append(lbl);
      canvas.append(box);
    }

    // SVG connecting lines layer
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'log-graph-svg');
    svg.setAttribute('width', String(GRAPH_W));
    svg.setAttribute('height', String(GRAPH_H));
    svg.setAttribute('viewBox', `0 0 ${GRAPH_W} ${GRAPH_H}`);

    const defs = document.createElementNS(SVG_NS, 'defs');
    defs.innerHTML = `
      <marker id="arrow-active" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
        <path d="M0,1 L7,4 L0,7 Z" fill="#6ef2ff" />
      </marker>
      <marker id="arrow-rumor" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
        <path d="M0,1 L7,4 L0,7 Z" fill="#f5b454" />
      </marker>
      <marker id="arrow-dim" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
        <path d="M0,1 L7,4 L0,7 Z" fill="rgba(130,170,220,0.35)" />
      </marker>
    `;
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
      const btn = document.createElement('button');
      btn.type = 'button';
      const classes = ['log-node', `region-${node.region}`];
      if (node.unlocked) classes.push('unlocked');
      else if (node.visibleInGraph) classes.push('rumor');
      else classes.push('locked');
      if (node.keyClue && node.unlocked) classes.push('key-node');
      if (node.frequencyCode && node.unlocked) classes.push('freq-node');
      if (node.id === selectedId) classes.push('selected');
      btn.className = classes.join(' ');
      btn.dataset.clueId = node.id;
      btn.style.left = `${node.graphX}px`;
      btn.style.top = `${node.graphY}px`;

      const labelText = node.unlocked
        ? node.shortTitle
        : node.visibleInGraph
          ? `? ${node.lockedTitle.split('·').pop()?.trim() ?? node.lockedTitle}`
          : '？？？';
      const titleSpan = document.createElement('span');
      titleSpan.className = 'log-node-title';
      titleSpan.textContent = labelText;
      btn.append(titleSpan);

      if (node.hasMoreToExplore) {
        const moreBadge = document.createElement('span');
        moreBadge.className = 'log-more-badge';
        moreBadge.textContent = '✦ 待探索';
        moreBadge.title = '此处仍有未发现的关联线索';
        btn.append(moreBadge);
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
    const detail = document.createElement('div');
    detail.className = `log-detail-card${selected.unlocked ? '' : ' locked'}`;

    const detailHead = document.createElement('div');
    detailHead.className = 'log-detail-head';
    const dTitle = document.createElement('div');
    dTitle.className = 'log-detail-title';
    dTitle.textContent = selected.unlocked ? selected.title : selected.lockedTitle;

    const badges = document.createElement('div');
    badges.className = 'log-detail-badges';
    const regChip = document.createElement('span');
    regChip.className = 'log-detail-chip';
    regChip.textContent = REGION_LABELS[selected.region].name;
    badges.append(regChip);

    if (selected.unlocked && selected.frequencyCode) {
      const fChip = document.createElement('span');
      fChip.className = 'log-detail-chip freq';
      fChip.textContent = `共鸣频率 ${selected.frequencyCode}`;
      badges.append(fChip);
    }
    if (selected.hasMoreToExplore) {
      const mChip = document.createElement('span');
      mChip.className = 'log-detail-chip more';
      mChip.textContent = '✦ 此处仍有待探索';
      badges.append(mChip);
    }
    detailHead.append(dTitle, badges);

    const dDesc = document.createElement('div');
    dDesc.className = 'log-detail-desc';
    dDesc.textContent = selected.unlocked
      ? selected.description
      : selected.visibleInGraph
        ? '已从关联线索获知此处的存在。前往对应区域探索或扫描遗迹以揭晓完整内容！'
        : '尚未探明的未知节点。继续探索壁炉星、沙漏星或驾驶飞船扫描其他天体以建立推理连线。';

    detail.append(detailHead, dDesc);

    // Quick clickable linked-clue chips
    if (selected.unlocked && selected.links.length > 0) {
      const linkRow = document.createElement('div');
      linkRow.className = 'log-detail-links';
      const lbl = document.createElement('span');
      lbl.className = 'log-link-prefix';
      lbl.textContent = '关联指向：';
      linkRow.append(lbl);

      for (const tid of selected.links) {
        const target = nodeMap.get(tid);
        if (!target) continue;
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = `log-link-chip${target.unlocked ? ' done' : ' pending'}`;
        chip.textContent = target.unlocked
          ? `→ ${target.shortTitle}`
          : `✦ 待探索：${target.lockedTitle}`;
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
    const footer = document.createElement('div');
    footer.className = 'log-footer';
    const note = document.createElement('span');
    note.textContent = '提示：点击任意图谱节点查看详情；超新星重置地形但本日志、共鸣频率与永久强化永久留存。';

    const resetAllBtn = document.createElement('button');
    resetAllBtn.type = 'button';
    resetAllBtn.className = 'danger-btn';
    resetAllBtn.textContent = armedHardReset ? '再次点击确认清空存档' : '清空存档并重玩';
    resetAllBtn.addEventListener('click', () => {
      if (!armedHardReset) {
        armedHardReset = true;
        resetAllBtn.textContent = '再次点击确认清空存档';
        return;
      }
      close();
      onHardReset();
    });

    footer.append(note, resetAllBtn);
    body.append(footer);
  }

  function buildOrreryScrubSection(): HTMLDivElement {
    const wrap = document.createElement('div');
    wrap.className = 'log-orrery-wrap';

    const tlKnowledge = log.getTimelineKnowledge();
    const orreryKnowledge = log.getOrreryKnowledge();
    const liveElapsed = Math.max(0, Math.min(TIMELINE_WINDOWS.durationSec, orreryCtx.getLiveElapsed()));
    const pct = (sec: number) => `${((sec / TIMELINE_WINDOWS.durationSec) * 100).toFixed(2)}%`;

    const head = document.createElement('div');
    head.className = 'log-orrery-head';
    const label = document.createElement('span');
    label.className = 'log-orrery-label';
    const scrubDisplay = document.createElement('button');
    scrubDisplay.type = 'button';
    scrubDisplay.className = 'log-orrery-reset';

    const tl = document.createElement('div');
    tl.className = `hud-timeline log-orrery-timeline visible scrubbable${tlKnowledge.hourglass ? ' has-hourglass' : ''}${tlKnowledge.comet ? ' has-comet' : ''}${tlKnowledge.hollow ? ' has-hollow' : ''}${tlKnowledge.debris ? ' has-debris' : ''}${scrubSec !== null ? ' scrubbing' : ''}`;
    tl.setAttribute('aria-label', '星象时间推演滑块');

    const startSpan = document.createElement('span');
    startSpan.className = 'tl-end';
    startSpan.textContent = '0:00';
    const track = document.createElement('div');
    track.className = 'tl-track';
    const fill = document.createElement('div');
    fill.className = 'tl-fill';
    fill.style.width = pct(liveElapsed);

    const cometSeg = document.createElement('div');
    cometSeg.className = 'tl-seg tl-comet';
    cometSeg.style.left = pct(TIMELINE_WINDOWS.cometMeltStartSec);
    cometSeg.style.width = pct(TIMELINE_WINDOWS.cometMeltEndSec - TIMELINE_WINDOWS.cometMeltStartSec);

    const dangerSeg = document.createElement('div');
    dangerSeg.className = 'tl-seg tl-danger';
    dangerSeg.style.left = pct(TIMELINE_WINDOWS.redGiantStartSec);
    dangerSeg.style.width = pct(TIMELINE_WINDOWS.durationSec - TIMELINE_WINDOWS.redGiantStartSec);

    const hgMid = document.createElement('div');
    hgMid.className = 'tl-mark tl-hg-mid';
    hgMid.style.left = pct(TIMELINE_WINDOWS.hourglassMidSec);
    const hgLate = document.createElement('div');
    hgLate.className = 'tl-mark tl-hg-late';
    hgLate.style.left = pct(TIMELINE_WINDOWS.hourglassLateSec);
    const hollowCollapse = document.createElement('div');
    hollowCollapse.className = 'tl-mark tl-hollow';
    hollowCollapse.style.left = pct(TIMELINE_WINDOWS.hollowBridgeCollapseSec);
    const debrisOpen = document.createElement('div');
    debrisOpen.className = 'tl-mark tl-debris';
    debrisOpen.style.left = pct(TIMELINE_WINDOWS.hollowDebrisOpenSec);

    const liveNeedle = document.createElement('div');
    liveNeedle.className = 'tl-needle';
    liveNeedle.style.left = pct(liveElapsed);
    const scrubNeedle = document.createElement('div');
    scrubNeedle.className = 'tl-scrub-needle';

    track.append(fill, cometSeg, dangerSeg, hgMid, hgLate, hollowCollapse, debrisOpen, liveNeedle, scrubNeedle);
    const endSpan = document.createElement('span');
    endSpan.className = 'tl-end';
    endSpan.textContent = '3:30';
    tl.append(startSpan, track, endSpan);

    const previewBox = document.createElement('div');
    previewBox.className = 'log-orrery-preview';
    const canvas = document.createElement('canvas');
    canvas.className = 'log-orrery-canvas';
    canvas.width = 460;
    canvas.height = 176;
    const summaryEl = document.createElement('div');
    summaryEl.className = 'log-orrery-summary';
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

    const scrubFromClientX = (clientX: number) => {
      const r = track.getBoundingClientRect();
      if (r.width <= 1) return;
      const ratio = Math.max(0, Math.min(1, (clientX - r.left) / r.width));
      scrubSec = Math.round(ratio * TIMELINE_WINDOWS.durationSec);
      orreryCtx.onScrubChange?.(scrubSec);
      syncPreview();
    };

    let activeTouchId: number | null = null;
    tl.addEventListener('pointerdown', (e) => e.stopPropagation());
    tl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      activeScrubDrag = scrubFromClientX;
      scrubFromClientX(e.clientX);
    });

    tl.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        e.stopPropagation();
        const t = e.changedTouches[0];
        if (!t) return;
        activeTouchId = t.identifier;
        scrubFromClientX(t.clientX);
      },
      { passive: false }
    );
    tl.addEventListener(
      'touchmove',
      (e) => {
        if (activeTouchId === null) return;
        e.preventDefault();
        e.stopPropagation();
        for (let i = 0; i < e.changedTouches.length; i++) {
          const t = e.changedTouches[i];
          if (t.identifier === activeTouchId) {
            scrubFromClientX(t.clientX);
            break;
          }
        }
      },
      { passive: false }
    );
    const onTouchEnd = (e: TouchEvent) => {
      if (activeTouchId === null) return;
      for (let i = 0; i < e.changedTouches.length; i++) {
        if (e.changedTouches[i].identifier === activeTouchId) {
          activeTouchId = null;
          e.stopPropagation();
          break;
        }
      }
    };
    tl.addEventListener('touchend', onTouchEnd, { passive: true });
    tl.addEventListener('touchcancel', onTouchEnd, { passive: true });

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
