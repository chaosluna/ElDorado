import { PropIconId } from '../assets/assetManager';
import { evaluateWorldPuzzleProgress, REGION_LABELS, ShipLog, ShipLogNodeState } from '../core/shipLog';
import { ClueId, ResonanceCode, TIMELINE_WINDOWS, UPGRADE_LIST } from '../core/types';
import type { GridDoor, PlanetId } from '../planet/planetTypes';
import { PlanetBody, SolarSystem } from '../space/solarSystem';
import { appendTimelineMarks, attachPropIcon, bindScrubControl, mkEl as mk } from './hud';

const SEAL_PROP_ICONS: readonly PropIconId[] = ['seal_hearth', 'seal_hourglass', 'seal_comet', 'seal_hollow'];
const PLANET_ICONS_ORDER: readonly PropIconId[] = ['planet_homeworld', 'planet_hourglass', 'planet_comet', 'planet_hollow'];

const GRAPH_W = 720, GRAPH_H = 582, SVG_NS = 'http://www.w3.org/2000/svg';

export interface LogOrreryContext {
  solar: SolarSystem;
  getLiveElapsed: () => number;
  getBeaconPlanetId: () => PlanetBody['id'] | null;
  getDoors?: (pid: PlanetId) => readonly GridDoor[] | undefined;
  onPreviewFrequency: (code: ResonanceCode, isHover: boolean) => void;
  onScrubChange?: (sec: number | null) => void;
}

export function createLogModal(container: HTMLElement, log: ShipLog, onHardReset: () => void, orreryCtx: LogOrreryContext) {
  let openFlag = false, armedHardReset = false, selectedId: ClueId = 'campfire_wake', scrubSec: number | null = null;

  const backdrop = mk('div', 'modal-backdrop'), card = mk('div', 'modal-card wide graph-modal'), header = mk('div', 'modal-header');
  const closeBtn = mk('button', 'modal-close', '✕'); closeBtn.onclick = () => close();
  header.append(mk('div', 'modal-title', '飞船网状推理日志（跨循环持久保存）'), closeBtn);
  const body = mk('div', 'modal-body');
  card.append(header, body); backdrop.append(card);
  backdrop.onclick = (e) => { if (e.target === backdrop) close(); };
  container.append(backdrop);

  const open = (focusId?: ClueId) => {
    openFlag = true; armedHardReset = false;
    if (focusId) selectedId = focusId;
    log.markRead(); render(); backdrop.classList.add('visible');
  };
  const close = () => {
    if (!openFlag) return;
    openFlag = false; armedHardReset = false;
    if (scrubSec !== null) { scrubSec = null; orreryCtx.onScrubChange?.(null); }
    backdrop.classList.remove('visible');
  };

  function render(): void {
    const nodes = log.getNodes(), nodeMap = new Map<ClueId, ShipLogNodeState>(nodes.map((n) => [n.id, n]));
    if (!nodeMap.has(selectedId)) selectedId = 'campfire_wake';
    body.innerHTML = '';

    const codeStatus = !log.launchCodeKnown ? '尚未查明' : !log.hasLinkedStatue ? '已掌握（需激活雕像）' : log.shipUnlocked || log.loopCount > 1 ? '已解锁（直接起飞）' : '已掌握（前往飞船解锁）';
    const sealCount = log.coreSealCount;
    const stats = mk('div', 'log-stats');
    const resChip = log.hasAllCoreSeals
      ? '<span class="log-stat-chip golden">✦ 黄金星核共鸣态已觉醒</span>'
      : sealCount > 0 ? `<span class="log-stat-chip seal-missing">距黄金共鸣还差：${log.getMissingCoreSealPlanets().join('·')}</span>` : '';
    stats.innerHTML = `<span class="log-stat-chip">推理节点：${log.getDiscoveredCount()} / ${log.getTotalCount()}</span><span class="log-stat-chip">星核秘库：${sealCount} / 4</span>${resChip}<span class="log-stat-chip">当前循环：#${log.loopCount}</span><span class="log-stat-chip">飞船权限：${codeStatus}</span>`;
    body.append(stats);

    const freqBar = mk('div', 'freq-bar');
    for (const f of log.getFrequencies()) {
      const slot = mk('button', `freq-slot${f.unlocked ? ' unlocked' : ''}`);
      slot.innerHTML = `<span class="freq-code">${f.unlocked ? f.code : '??-??'}</span><span class="freq-meta">${f.name} · ${f.planetName}</span>`;
      slot.onclick = () => { if (f.unlocked) orreryCtx.onPreviewFrequency(f.code, false); selectedId = f.clueId; render(); };
      slot.onmouseenter = () => { if (f.unlocked) orreryCtx.onPreviewFrequency(f.code, true); };
      freqBar.append(slot);
    }
    body.append(freqBar);

    const upgradeBar = mk('div', 'upgrade-log-bar'), knowsCore = log.hasAnyCoreLog || sealCount > 0, seals = log.getCoreSeals();
    seals.forEach((s, i) => {
      const slot = mk('div', `upgrade-log-slot ${s.cls}${s.unlocked ? ' unlocked' : ''}`);
      const iconWrap = mk('span', 'upgrade-log-icon');
      attachPropIcon(iconWrap, SEAL_PROP_ICONS[i], s.unlocked ? s.icon : '？', s.name);
      const head = mk('span', 'upgrade-log-head', s.unlocked ? s.name : `${s.planetName}${knowsCore ? '秘库' : ' · 未知秘库'}`);
      const meta = mk('span', 'upgrade-log-meta', s.unlocked ? (UPGRADE_LIST[i]?.effect ?? '直出外环 +20s 超频') : (knowsCore ? s.hint : '尚未探明'));
      const topLine = mk('div', 'upgrade-log-top');
      topLine.append(iconWrap, head);
      slot.append(topLine, meta);
      upgradeBar.append(slot);
    });
    body.append(upgradeBar);

    const pz = evaluateWorldPuzzleProgress(orreryCtx.getDoors ?? (() => undefined), log);
    const pzBar = mk('div', 'puzzle-progress-bar'), pzList = mk('div', 'pz-planets');
    for (let p = 0; p < 4; p++) {
      const pill = mk('span', 'pz-planet');
      const pIcon = mk('span', 'pz-planet-icon');
      attachPropIcon(pIcon, PLANET_ICONS_ORDER[p], '●', seals[p].planetName);
      pill.append(pIcon, mk('span', '', seals[p].planetName.slice(0, 2)));
      for (let j = 0; j < 2; j++) { const it = pz.items[p * 2 + j]; pill.append(mk('span', `pz-dot${it.solved ? ' solved' : ''}`, '', `${it.name} · ${it.hint}`)); }
      pzList.append(pill);
    }
    pzBar.append(mk('span', '', `深地与背面谜题：${pz.solved} / 8`), pzList);
    body.append(pzBar, buildOrrery());

    const graphWrap = mk('div', 'log-graph-scroll'), canvas = mk('div', 'log-graph-canvas');
    canvas.style.cssText = `width:${GRAPH_W}px;height:${GRAPH_H}px`;
    for (const [label, x, y, w, h, color] of [
      [REGION_LABELS.homeworld.name, 14, 12, 392, 280, 'rgba(105,226,156,.22)'],
      [REGION_LABELS.hourglass.name, 418, 12, 288, 186, 'rgba(245,180,84,.24)'],
      [REGION_LABELS.comet.name, 418, 206, 288, 162, 'rgba(110,242,255,.24)'],
      [REGION_LABELS.hollow.name, 14, 376, 692, 194, 'rgba(180,140,255,.28)'],
    ] as const) {
      const box = mk('div', 'log-region-box');
      box.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px;border-color:${color}`;
      box.append(mk('span', 'log-region-label', label)); canvas.append(box);
    }

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'log-graph-svg'); svg.setAttribute('width', String(GRAPH_W)); svg.setAttribute('height', String(GRAPH_H)); svg.setAttribute('viewBox', `0 0 ${GRAPH_W} ${GRAPH_H}`);
    const edgeParts: string[] = [
      '<defs>' + [['active', '#6ef2ff'], ['rumor', '#f5b454'], ['dim', 'rgba(130,170,220,.35)']].map(([id, f]) => `<marker id="arrow-${id}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,1 L7,4 L0,7 Z" fill="${f}"/></marker>`).join('') + '</defs>',
    ];
    const drawn = new Set<string>();
    for (const src of nodes) {
      for (const tid of src.links) {
        const dst = nodeMap.get(tid), k = `${src.id}->${tid}`;
        if (!dst || drawn.has(k)) continue;
        drawn.add(k);
        const dx = dst.graphX - src.graphX, dy = dst.graphY - src.graphY, len = Math.hypot(dx, dy) || 1;
        const hi = src.id === selectedId || dst.id === selectedId;
        const style = src.unlocked && dst.unlocked
          ? `stroke="${hi ? '#9cfcff' : 'rgba(110,242,255,.62)'}" stroke-width="${hi ? 2.2 : 1.5}" marker-end="url(#arrow-active)"`
          : src.unlocked
            ? `stroke="${hi ? '#ffd87a' : 'rgba(245,180,84,.58)'}" stroke-width="${hi ? 2 : 1.4}" stroke-dasharray="4 3" marker-end="url(#arrow-rumor)"`
            : 'stroke="rgba(120,155,200,.2)" stroke-width="1" stroke-dasharray="3 4" marker-end="url(#arrow-dim)"';
        edgeParts.push(`<line x1="${(src.graphX + (dx / len) * 24).toFixed(1)}" y1="${(src.graphY + (dy / len) * 24).toFixed(1)}" x2="${(dst.graphX - (dx / len) * 28).toFixed(1)}" y2="${(dst.graphY - (dy / len) * 28).toFixed(1)}" ${style}/>`);
      }
    }
    svg.innerHTML = edgeParts.join('');
    canvas.append(svg);

    for (const n of nodes) {
      const cls = `log-node region-${n.region} ${n.unlocked ? 'unlocked' : n.visibleInGraph ? 'rumor' : 'locked'}${n.keyClue && n.unlocked ? ' key-node' : ''}${n.frequencyCode && n.unlocked ? ' freq-node' : ''}${n.id === selectedId ? ' selected' : ''}`;
      const btn = mk('button', cls); btn.dataset.clueId = n.id; btn.style.cssText = `left:${n.graphX}px;top:${n.graphY}px`;
      btn.append(mk('span', 'log-node-title', n.unlocked ? n.shortTitle : n.visibleInGraph ? `? ${n.lockedTitle.split('·').pop()?.trim() ?? n.lockedTitle}` : '？？？'));
      if (n.hasMoreToExplore) btn.append(mk('span', 'log-more-badge', '✦ 待探索', '此处仍有未发现的关联线索'));
      btn.onclick = () => { selectedId = n.id; render(); };
      canvas.append(btn);
    }
    graphWrap.append(canvas); body.append(graphWrap);

    const sel = nodeMap.get(selectedId)!, detail = mk('div', `log-detail-card${sel.unlocked ? '' : ' locked'}`);
    const head = mk('div', 'log-detail-head'), badges = mk('div', 'log-detail-badges');
    badges.append(mk('span', 'log-detail-chip', REGION_LABELS[sel.region].name));
    if (sel.unlocked && sel.frequencyCode) badges.append(mk('span', 'log-detail-chip freq', `共鸣频率 ${sel.frequencyCode}`));
    if (sel.hasMoreToExplore) badges.append(mk('span', 'log-detail-chip more', '✦ 此处仍有待探索'));
    head.append(mk('div', 'log-detail-title', sel.unlocked ? sel.title : sel.lockedTitle), badges);
    detail.append(head, mk('div', 'log-detail-desc', sel.unlocked ? sel.description : sel.visibleInGraph ? '已从关联线索获知此处的存在。前往对应区域探索或扫描遗迹以揭晓完整内容！' : '尚未探明的未知节点。继续探索壁炉星、沙漏星或驾驶飞船扫描其他天体以建立推理连线。'));
    if (sel.unlocked && sel.links.length) {
      const row = mk('div', 'log-detail-links'); row.append(mk('span', 'log-link-prefix', '关联指向：'));
      for (const tid of sel.links) {
        const t = nodeMap.get(tid); if (!t) continue;
        const chip = mk('button', `log-link-chip${t.unlocked ? ' done' : ' pending'}`, t.unlocked ? `→ ${t.shortTitle}` : `✦ 待探索：${t.lockedTitle}`);
        chip.onclick = () => { selectedId = tid; render(); };
        row.append(chip);
      }
      detail.append(row);
    }
    body.append(detail);

    const footer = mk('div', 'log-footer'), resetBtn = mk('button', 'danger-btn', armedHardReset ? '再次点击确认清空存档' : '清空存档并重玩');
    resetBtn.onclick = () => { if (!armedHardReset) { armedHardReset = true; resetBtn.textContent = '再次点击确认清空存档'; return; } close(); onHardReset(); };
    footer.append(mk('span', '', '提示：点击任意图谱节点查看详情；超新星重置地形但本日志、共鸣频率与永久强化永久留存。'), resetBtn);
    body.append(footer);
  }

  function buildOrrery(): HTMLDivElement {
    const wrap = mk('div', 'log-orrery-wrap'), tlK = log.getTimelineKnowledge(), orK = log.getOrreryKnowledge();
    const live = Math.max(0, Math.min(TIMELINE_WINDOWS.durationSec, orreryCtx.getLiveElapsed()));
    const pct = (s: number) => `${((s / TIMELINE_WINDOWS.durationSec) * 100).toFixed(2)}%`;
    const head = mk('div', 'log-orrery-head'), label = mk('span', 'log-orrery-label'), resetBtn = mk('button', 'log-orrery-reset');
    const tl = mk('div', `hud-timeline log-orrery-timeline visible scrubbable${tlK.hourglass ? ' has-hourglass' : ''}${tlK.comet ? ' has-comet' : ''}${tlK.hollow ? ' has-hollow' : ''}${tlK.debris ? ' has-debris' : ''}${scrubSec !== null ? ' scrubbing' : ''}`);
    tl.setAttribute('aria-label', '星象时间推演滑块');
    const track = mk('div', 'tl-track'), fill = mk('div', 'tl-fill'), liveN = mk('div', 'tl-needle'), scrubN = mk('div', 'tl-scrub-needle');
    fill.style.width = liveN.style.left = pct(live);
    track.append(fill); appendTimelineMarks(track); track.append(liveN, scrubN);
    tl.append(mk('span', 'tl-end', '0:00'), track, mk('span', 'tl-end', '3:30'));

    const preview = mk('div', 'log-orrery-preview'), canvas = document.createElement('canvas');
    canvas.className = 'log-orrery-canvas'; canvas.width = 460; canvas.height = 176;
    const summary = mk('div', 'log-orrery-summary'); preview.append(canvas, summary);

    const sync = () => {
      if (scrubSec === null) {
        tl.classList.remove('scrubbing'); delete tl.dataset.scrubSec;
        label.textContent = '星象推演时间轴（点击或滑动预测 0:00–3:30 轨道与已知时间窗）';
        resetBtn.classList.remove('visible'); preview.classList.remove('visible');
        return;
      }
      const s = Math.max(0, Math.min(TIMELINE_WINDOWS.durationSec, Math.round(scrubSec)));
      tl.classList.add('scrubbing'); tl.dataset.scrubSec = String(s); scrubN.style.left = pct(s);
      label.textContent = `✦ 星象推演预览 T+${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      resetBtn.textContent = '↺ 复位实时'; resetBtn.classList.add('visible'); preview.classList.add('visible');
      const bp = orreryCtx.getBeaconPlanetId(), ctx = canvas.getContext('2d');
      if (ctx) orreryCtx.solar.renderMiniOrrery(ctx, canvas.width, canvas.height, live, { scrubSec: s, knowledge: orK, beaconPlanetId: bp });
      summary.textContent = orreryCtx.solar.planets.filter((p) => orK[p.id]).map((p) => {
        const fc = orreryCtx.solar.getMacroForecast(p.id, s);
        return `${p.shortName}：${fc.label}${bp === p.id ? ` (${fc.beaconExpected})` : ''}`;
      }).join('  |  ');
    };
    resetBtn.onclick = (e) => { e.stopPropagation(); scrubSec = null; orreryCtx.onScrubChange?.(null); sync(); };
    bindScrubControl(tl, track, () => openFlag, (cx, r) => {
      scrubSec = Math.round(Math.max(0, Math.min(1, (cx - r.left) / r.width)) * TIMELINE_WINDOWS.durationSec);
      orreryCtx.onScrubChange?.(scrubSec); sync();
    });
    head.append(label, resetBtn); wrap.append(head, tl, preview); sync();
    return wrap;
  }

  return { get isOpen() { return openFlag; }, toggle: () => (openFlag ? close() : open()), open, close, clearScrub: () => { if (scrubSec !== null) { scrubSec = null; if (openFlag) render(); } } };
}
export type LogModal = ReturnType<typeof createLogModal>;
