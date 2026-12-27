import { PropIconId } from '../assets/assetManager';
import { ShipLog } from '../core/shipLog';
import { ClueId, EndingKind, RELIC_LIST, ResonanceCode } from '../core/types';
import { attachPropIcon, mkEl as mk } from './hud';

const CONSOLE_RELIC_ICONS: readonly PropIconId[] = ['item_echo_key', 'item_fuel_cell', 'item_thruster'];

type ResonanceSymbol = '▲' | '◆' | '✦' | '●';
const SYMBOLS: ResonanceSymbol[] = ['▲', '◆', '✦', '●'];

const SLOT_SPECS: ReadonlyArray<readonly [readonly ClueId[], ResonanceCode, string, string, string, ResonanceSymbol, number]> = [
  [['homeworld_freq'], '▲-04', '槽位 I · 焰脉频率', '壁炉星 · 溪谷地热腔', 'slot-flame', '▲', 4],
  [['hourglass_freq'], '◆-19', '槽位 II · 流沙频率', '沙漏星 · 流沙神殿上殿', 'slot-sand', '◆', 19],
  [['comet_core_freq'], '✦-82', '槽位 III · 霜轨频率', '冰彗星 · 寒核圣殿', 'slot-frost', '✦', 82],
  [['hollow_freq', 'hollow_debris'], '●-61', '槽位 IV · 碎空频率', '碎空星 · 奇点圣殿 / 白洞残骸', 'slot-hollow', '●', 61],
];

interface SlotRuntime {
  spec: (typeof SLOT_SPECS)[number];
  symbolIdx: number; numVal: number;
  cardEl: HTMLDivElement; symBtn: HTMLButtonElement; numInput: HTMLInputElement;
  readoutEl: HTMLDivElement; hintEl: HTMLDivElement; fillBtn: HTMLButtonElement;
}

export function createEndgameConsoleModal(
  container: HTMLElement,
  log: ShipLog,
  cb: {
    onSuccess: (kind: EndingKind) => void;
    onError: () => void;
    onTone: () => void;
    onPreviewFrequency: (code: ResonanceCode, isHover: boolean) => void;
    onClose: () => void;
  }
) {
  const relicSlotEls: HTMLDivElement[] = [];
  const slots: SlotRuntime[] = [];
  let openFlag = false, fourthExpanded = false, relicMask = 0, isActivating = false, pendingTimer: number | null = null;

  const backdrop = mk('div', 'modal-backdrop');
  const card = mk('div', 'modal-card wide endgame-console-card');
  const header = mk('div', 'modal-header');
  const closeBtn = mk('button', 'modal-close', '✕');
  closeBtn.onclick = () => close();
  header.append(mk('div', 'modal-title', '✦ 恒星回响调谐核心 — 古代共鸣频率'), closeBtn);

  const body = mk('div', 'modal-body endgame-console-body');
  const relicWrap = mk('div', 'console-relics');
  const relicCountEl = mk('span', 'console-relic-tag');
  const relicList = mk('div', 'console-relic-list');
  RELIC_LIST.forEach((r, idx) => {
    const s = mk('div', `console-relic-slot ${r.cls}`);
    const ico = mk('span', 'console-relic-icon');
    attachPropIcon(ico, CONSOLE_RELIC_ICONS[idx], r.icon, r.name);
    s.append(ico, mk('span', '', r.name));
    relicSlotEls.push(s); relicList.append(s);
  });
  relicWrap.append(relicCountEl, relicList);

  const slotsGrid = mk('div', 'console-slots-grid');
  const isKnown = (sp: (typeof SLOT_SPECS)[number]) => sp[0].some((id) => log.has(id));
  const getActive = () => (fourthExpanded ? slots : slots.slice(0, 3));
  const hasAllRelics = () => relicMask === 7;
  const clearErr = () => slots.forEach((r) => r.cardEl.classList.remove('error'));
  const renderSlot = (rt: SlotRuntime) => {
    const sym = SYMBOLS[rt.symbolIdx], num = String(rt.numVal).padStart(2, '0');
    rt.symBtn.textContent = sym; rt.numInput.value = num; rt.readoutEl.textContent = `${sym}-${num}`;
  };
  const fillFromLog = (rt: SlotRuntime) => {
    rt.symbolIdx = Math.max(0, SYMBOLS.indexOf(rt.spec[5])); rt.numVal = rt.spec[6]; renderSlot(rt);
  };
  const setStatus = (msg: string, tone: 'info' | 'ready' | 'error' | 'success') => {
    statusBar.textContent = msg; statusBar.className = `console-status ${tone}`;
  };

  for (const spec of SLOT_SPECS) {
    const slotCard = mk('div', `console-slot ${spec[4]}`);
    const readoutEl = mk('div', 'console-slot-readout');
    const dialRow = mk('div', 'console-dial-row');
    const symBtn = mk('button', 'console-sym-btn', '', '点击切换古代共鸣符文');
    const numGroup = mk('div', 'console-num-group');
    const decBtn = mk('button', 'console-step-btn', '−');
    decBtn.setAttribute('aria-label', `${spec[2]} 数值减一`);
    const numInput = document.createElement('input');
    numInput.type = 'text'; numInput.inputMode = 'numeric'; numInput.maxLength = 2; numInput.className = 'console-num-input';
    numInput.setAttribute('aria-label', `${spec[2]} 两位频率数值`);
    const incBtn = mk('button', 'console-step-btn', '+');
    incBtn.setAttribute('aria-label', `${spec[2]} 数值加一`);
    numGroup.append(decBtn, numInput, incBtn);
    dialRow.append(symBtn, numGroup);
    const hintEl = mk('div', 'console-slot-hint');
    const fillBtn = mk('button', 'console-fill-btn', '一键共振填入');
    slotCard.append(mk('div', 'console-slot-title', spec[2]), readoutEl, dialRow, hintEl, fillBtn);
    slotsGrid.append(slotCard);

    const rt: SlotRuntime = { spec, symbolIdx: 0, numVal: 0, cardEl: slotCard, symBtn, numInput, readoutEl, hintEl, fillBtn };
    slots.push(rt);
    const prev = (h: boolean) => { if (!isActivating && isKnown(spec)) cb.onPreviewFrequency(spec[1], h); };
    const step = (d: number, tone = true) => { if (isActivating) return; rt.numVal = (rt.numVal + d + 100) % 100; clearErr(); renderSlot(rt); if (tone) cb.onTone(); };
    symBtn.onclick = () => {
      if (isActivating) return;
      rt.symbolIdx = (rt.symbolIdx + 1) % SYMBOLS.length; clearErr(); renderSlot(rt);
      if (isKnown(spec) && SYMBOLS[rt.symbolIdx] === spec[5]) cb.onPreviewFrequency(spec[1], false); else cb.onTone();
    };
    symBtn.onmouseenter = () => prev(true); readoutEl.onmouseenter = () => prev(true);
    readoutEl.onclick = () => prev(false); hintEl.onclick = () => prev(false);
    decBtn.onclick = () => step(-1); incBtn.onclick = () => step(1);
    numInput.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); submit(); }
      else if (e.key === 'Escape') { e.preventDefault(); close(); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); step(e.key === 'ArrowUp' ? 1 : -1, false); }
    };
    numInput.oninput = () => {
      const dg = numInput.value.replace(/\D/g, '').slice(0, 2);
      rt.numVal = dg ? Math.min(99, parseInt(dg, 10)) : 0; clearErr();
      rt.readoutEl.textContent = `${SYMBOLS[rt.symbolIdx]}-${dg.padStart(2, '0')}`;
    };
    numInput.onblur = () => renderSlot(rt);
    fillBtn.onclick = () => { if (!isActivating) { fillFromLog(rt); clearErr(); cb.onPreviewFrequency(spec[1], false); } };
  }

  const fourthToggleBtn = mk('button', 'console-fourth-toggle');
  fourthToggleBtn.onclick = () => {
    if (isActivating) return;
    fourthExpanded = !fourthExpanded; clearErr(); syncFourth(); cb.onTone(); refreshHint();
  };
  const statusBar = mk('div', 'console-status');
  const footerActions = mk('div', 'console-actions');
  const fillAllBtn = mk('button', 'console-btn secondary', '✦ 一键填入已发现频率');
  fillAllBtn.onclick = () => {
    if (isActivating) return;
    const act = getActive(); let filled = 0;
    for (const rt of act) if (isKnown(rt.spec)) { fillFromLog(rt); filled++; }
    clearErr();
    if (filled > 0) {
      cb.onTone();
      setStatus(filled === act.length ? `已从飞船日志共振填入全部 ${act.length} 段频率！点击右侧启动调谐。` : `已填入 ${filled} / ${act.length} 段已记录频率，其余槽位可手动调谐或继续探索。`, 'info');
    }
  };
  const submitBtn = mk('button', 'console-btn primary', '✦ 启动恒星回响调谐');
  submitBtn.onclick = () => submit();
  footerActions.append(fillAllBtn, submitBtn);

  body.append(relicWrap, mk('div', 'console-intro', '三频暂定星云，四频唤起星环余晖；同循环带齐三核并奏四频，终结循环。'), slotsGrid, fourthToggleBtn, statusBar, footerActions);
  card.append(header, body); backdrop.append(card);
  backdrop.onclick = (e) => { if (e.target === backdrop) close(); };
  container.append(backdrop);

  function syncFourth(): void {
    const exp = fourthExpanded, trueReady = exp && hasAllRelics();
    slots[3].cardEl.style.display = exp ? 'flex' : 'none';
    slotsGrid.classList.toggle('has-four', exp);
    card.classList.toggle('tetrad-mode', exp);
    card.classList.toggle('true-mode', trueReady);
    submitBtn.classList.toggle('true-mode', trueReady);
    fourthToggleBtn.classList.toggle('expanded', exp);
    fourthToggleBtn.textContent = exp ? '[ − 收起第四谐振槽（回三频调谐） ]' : '[ + 展开第四谐振槽 · 碎空（●） ]';
    submitBtn.textContent = trueReady ? '✦ 嵌入三核 · 终结时间循环' : exp ? '✦ 启动四频星环谐振' : '✦ 启动恒星回响调谐';
    fillAllBtn.style.display = getActive().some((rt) => isKnown(rt.spec)) ? 'inline-flex' : 'none';
  }

  function refreshHint(): void {
    const act = getActive(), need = act.length, known = act.filter((r) => isKnown(r.spec)).length;
    const rc = (relicMask & 1) + ((relicMask >> 1) & 1) + ((relicMask >> 2) & 1);
    if (known === need) {
      setStatus(need === 4 && hasAllRelics() ? '✦ 三核就位、四频齐鸣！填入即可嵌入三核终结循环（真结局）。' : need === 4 ? `已集齐 4 频（核心 ${rc}/3）：可启星环结局，携齐三核进真结局。` : '日志已集齐 3 段共鸣频率！可一键填入并启动调谐。', 'ready');
    } else setStatus(known > 0 ? `已收录 ${known}/${need} 段频率，也可手动输入调谐。` : '日志尚未收录频率，懂规律者可直接手动调谐。', 'info');
  }

  function clearTimer(): void { if (pendingTimer !== null) { window.clearTimeout(pendingTimer); pendingTimer = null; } }

  function open(nextRelicMask = 0): void {
    clearTimer(); openFlag = true; isActivating = false; relicMask = nextRelicMask & 7;
    const allR = hasAllRelics(); let cnt = 0;
    for (let i = 0; i < RELIC_LIST.length; i++) {
      const r = RELIC_LIST[i], owned = (relicMask & r.bit) !== 0;
      if (owned) cnt++;
      relicSlotEls[i].classList.toggle('owned', owned);
      relicSlotEls[i].title = `${r.icon} ${r.name}（${r.origin} · ${owned ? '本轮已携带' : '本轮未获取'}）`;
    }
    relicWrap.classList.toggle('all-ready', allR);
    relicCountEl.textContent = allR ? '✦ 核心 3/3 就位' : `实体核心 ${cnt}/3`;
    fourthExpanded = isKnown(slots[3].spec) || allR;
    slots.forEach((rt, i) => {
      const known = isKnown(rt.spec);
      rt.symbolIdx = i % SYMBOLS.length; rt.numVal = 0;
      rt.cardEl.classList.remove('error', 'matched');
      rt.hintEl.textContent = known ? `日志已收录：${rt.spec[1]}` : `未收录：${rt.spec[3]}`;
      rt.hintEl.className = known ? 'console-slot-hint known' : 'console-slot-hint';
      rt.fillBtn.style.display = known ? 'block' : 'none';
      renderSlot(rt);
    });
    syncFourth(); refreshHint(); backdrop.classList.add('visible');
  }

  function close(): void {
    clearTimer(); if (!openFlag) return;
    openFlag = false; isActivating = false; backdrop.classList.remove('visible'); cb.onClose();
  }

  function submit(): void {
    if (!openFlag || isActivating) return;
    let bad = 0;
    for (const rt of getActive()) {
      const ok = SYMBOLS[rt.symbolIdx] === rt.spec[5] && rt.numVal === rt.spec[6];
      rt.cardEl.classList.toggle('error', !ok); rt.cardEl.classList.toggle('matched', ok);
      if (!ok) bad++;
    }
    if (bad > 0) {
      cb.onError();
      setStatus(`共鸣失谐（${bad} 处频率不匹配）— 请核对符文与两位数值，或退出查看飞船日志。`, 'error');
      return;
    }
    const kind: EndingKind = !fourthExpanded ? 'triad' : hasAllRelics() ? 'true' : 'tetrad';
    isActivating = true;
    setStatus(kind === 'true' ? '✦ 三核归位 · 四频闭合！正在彻底终结时间循环...' : kind === 'tetrad' ? '✦ 四频圆满共振！正在点亮黄金乡星环余晖...' : '✦ 三频完美共振！正在唤醒赫利俄斯回响场...', 'success');
    pendingTimer = window.setTimeout(() => {
      pendingTimer = null; if (!openFlag) return;
      openFlag = false; isActivating = false; backdrop.classList.remove('visible'); cb.onSuccess(kind);
    }, 520);
  }

  return { get isOpen() { return openFlag; }, open, close };
}
export type EndgameConsoleModal = ReturnType<typeof createEndgameConsoleModal>;
