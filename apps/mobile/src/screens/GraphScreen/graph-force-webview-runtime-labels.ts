import { mobileTypography } from '@baishou/ui/theme/tokens'

const LABEL_FONT_PX = mobileTypography.caption.fontSize
const SUBTITLE_FONT_PX = Math.max(10, LABEL_FONT_PX - 1)

export const GRAPH_FORCE_RUNTIME_LABELS = `
const LABEL_FONT_STACK = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Hiragino Sans GB', system-ui, sans-serif";
const LABEL_PILL_PAD_X = 7;
const LABEL_PILL_PAD_Y = 3.5;
const LABEL_PILL_GAP = 9;
const LABEL_PLAIN_GAP = 5.5;
const LABEL_POS_EPS_SQ = 0.35 * 0.35;
const LABEL_ZOOM_REL_EPS = 0.002;
const LABEL_FADE_IN_MS = 100;
const LABEL_FADE_OUT_MS = 120;
const LABEL_DRAG_OUT_MS = 75;
const LABEL_DRAG_IN_MS = 160;
const LABEL_MIN_ALPHA = 0.025;

const labelWidthCache = new Map();
const baselineOffsetCache = new Map();
let cachedLabelKey = '';
let cachedLabelZoomK = 0;
let cachedSnapById = new Map();
let cachedWinnersById = new Map();
let cachedWinnerOrder = [];
let cachedSlotById = new Map();
const labelAlphaById = new Map();
let labelsInitialized = false;
let lastLabelStepMs = 0;
let dragLabelVis = 1;
let labelAnimRaf = null;

function resetLabelController(){
  cachedLabelKey = '';
  cachedLabelZoomK = 0;
  cachedSnapById.clear();
  cachedWinnersById.clear();
  cachedWinnerOrder = [];
  cachedSlotById.clear();
  labelAlphaById.clear();
  labelsInitialized = false;
  lastLabelStepMs = 0;
  dragLabelVis = 1;
}

function isWideCp(cp){
  return (cp>=0x2e80&&cp<=0x9fff)||(cp>=0xac00&&cp<=0xd7af)||(cp>=0xf900&&cp<=0xfaff)||(cp>=0xff00&&cp<=0xffef)||cp>=0x1f300;
}

function formatGraphLabelText(raw, expanded){
  const cleaned = String(raw||'').trim().replace(/\\s+/g, ' ');
  if(!cleaned) return '';
  const chars = Array.from(cleaned);
  if(expanded){
    return chars.length > 42 ? chars.slice(0, 41).join('') + '…' : cleaned;
  }
  let units = 0;
  let cut = chars.length;
  for(let i=0;i<chars.length;i++){
    const cp = chars[i].codePointAt(0)||0;
    units += isWideCp(cp) ? 1 : 0.62;
    if(i+1 > 13 || units > 11.8){ cut = i; break; }
  }
  if(cut >= chars.length) return cleaned;
  return chars.slice(0, Math.max(1, cut)).join('').trimEnd() + '…';
}

function measureLabelTextWidth(g, text, weight, sizePx){
  const key = weight + ':' + sizePx + ':' + text;
  const hit = labelWidthCache.get(key);
  if(hit != null) return hit;
  let w = 0;
  if(g && typeof g.measureText === 'function'){
    g.font = weight + ' ' + sizePx + 'px ' + LABEL_FONT_STACK;
    const m = g.measureText(text);
    if(m && Number.isFinite(m.width) && m.width > 0) w = Math.ceil(m.width);
  }
  if(w <= 0){
    let u = 0;
    for(const ch of text){ u += isWideCp(ch.codePointAt(0)||0) ? 1.02 : 0.58; }
    w = Math.ceil(u * sizePx);
  }
  if(labelWidthCache.size >= 1500) labelWidthCache.clear();
  labelWidthCache.set(key, w);
  return w;
}

function resolveMiddleY(g, text, centerY, key){
  if(baselineOffsetCache.has(key)) return centerY + baselineOffsetCache.get(key);
  let off = 0;
  if(g && typeof g.measureText === 'function'){
    const m = g.measureText(text);
    const asc = m && m.actualBoundingBoxAscent;
    const desc = m && m.actualBoundingBoxDescent;
    if(typeof asc === 'number' && typeof desc === 'number' && asc + desc > 0){
      off = (asc - desc) * 0.5;
    }
  }
  if(baselineOffsetCache.size >= 512) baselineOffsetCache.clear();
  baselineOffsetCache.set(key, off);
  return centerY + off;
}

function boxesCollide(a, b){
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

function insetRect(b, dx, dy){
  if(dx <= 0 && dy <= 0) return b;
  const sx = Math.min(dx, Math.max(0, (b.maxX - b.minX)*0.4));
  const sy = Math.min(dy, Math.max(0, (b.maxY - b.minY)*0.4));
  return { minX: b.minX + sx, maxX: b.maxX - sx, minY: b.minY + sy, maxY: b.maxY - sy };
}

function serializeSet(s){
  if(!s || s.size === 0) return '';
  return Array.from(s).sort().join('\\u0001');
}

function resolveCandidateTier(n, degree, dim, inFocus, focusing, highlighted, k){
  if(n.id === dragNode || n.id === selectedId) return 0;
  if(highlighted) return 1;
  if(dim) return null;
  if(focusing && inFocus) return 2;
  const isolated = degree <= 0;
  if(!isolated && isHubNode(n, degree) && k >= LABEL_ZOOM_HUB) return 3;
  if(isolated && isHubNode(n, degree) && k >= LABEL_ZOOM_ISOLATED) return 4;
  if(!isolated && degree >= 2 && k >= 1.5) return 4;
  if(!isolated && degree >= 1 && k >= 1.85) return 4;
  return null;
}

function shouldShowLabel(n, degree, dim, inFocus, focusing, highlighted){
  const textAlpha = appearance.textOpacity == null ? 1 : appearance.textOpacity;
  if(textAlpha <= 0.01) return false;
  return resolveCandidateTier(n, degree, dim, inFocus, focusing, highlighted, transform.k || 1) != null;
}

function planLabelsForFrame(g, liveList, focusing, k){
  const candidates = [];
  const discs = [];
  for(const item of liveList){
    const n = item.node;
    const highlighted = highlightIds.has(n.id) || n.id === selectedId;
    const inFocus = !focusing || focusIds.has(n.id);
    const dim = focusing && !inFocus && n.id !== dragNode;
    const sr = nodeRadius(n) * k;
    if(!dim){
      discs.push({ id: n.id, x: item.sx, y: item.sy, r: Math.max(4, Math.min(18, sr + 2.5)) });
    }
    const tier = resolveCandidateTier(n, item.degree, dim, inFocus, focusing, highlighted, k);
    if(tier != null){
      candidates.push({ item, tier, sr, pending: n.reviewStatus === 'pending' });
    }
  }
  candidates.sort((a, b) => {
    if(a.tier !== b.tier) return a.tier - b.tier;
    if(b.item.degree !== a.item.degree) return b.item.degree - a.item.degree;
    const ma = a.item.node.mentionCount||0, mb = b.item.node.mentionCount||0;
    if(mb !== ma) return mb - ma;
    return a.item.node.id < b.item.node.id ? -1 : 1;
  });

  const occupied = [];
  const planned = [];
  for(const c of candidates){
    const n = c.item.node;
    const pinned = c.tier <= 1;
    const showPill = c.tier === 0;
    const fontWeight = pinned ? 600 : 500;
    const fontSize = ${LABEL_FONT_PX};
    const mainText = formatGraphLabelText(n.name, showPill);
    if(!mainText) continue;
    const subText = (showPill || k >= 1.65) && n.discriminator
      ? formatGraphLabelText(n.discriminator, showPill)
      : '';
    const mainW = measureLabelTextWidth(g, mainText, fontWeight, fontSize);
    const subW = subText ? measureLabelTextWidth(g, subText, 500, ${SUBTITLE_FONT_PX}) : 0;
    const width = Math.max(mainW, subW);
    const lineH = Math.ceil(fontSize * 1.28);
    const subH = subText ? Math.ceil(${SUBTITLE_FONT_PX} * 1.24) + 2 : 0;
    const height = lineH + subH;
    const gap = showPill ? LABEL_PILL_GAP : LABEL_PLAIN_GAP;
    const padX = showPill ? LABEL_PILL_PAD_X + 2 : 4;
    const padY = showPill ? LABEL_PILL_PAD_Y + 2 : 2;
    const prevSlot = cachedSlotById.get(n.id);
    const slots = prevSlot === 'above' ? ['above', 'below'] : ['below', 'above'];

    let chosenSlot = 'below';
    let chosenTopY = c.item.sy + c.sr + gap;
    let accepted = false;

    for(const slot of slots){
      const topY = slot === 'below' ? c.item.sy + c.sr + gap : c.item.sy - c.sr - gap - height;
      const rawBox = {
        minX: c.item.sx - width/2 - padX,
        maxX: c.item.sx + width/2 + padX,
        minY: topY - padY,
        maxY: topY + height + padY
      };
      const testBox = prevSlot === slot ? insetRect(rawBox, 2, 1.5) : rawBox;
      if(pinned){
        chosenSlot = slot;
        chosenTopY = topY;
        occupied.push(rawBox);
        accepted = true;
        break;
      }
      let hit = false;
      for(const ob of occupied){
        if(boxesCollide(testBox, ob)){ hit = true; break; }
      }
      if(!hit){
        for(const d of discs){
          if(d.id === n.id) continue;
          const db = { minX: d.x - d.r, maxX: d.x + d.r, minY: d.y - d.r, maxY: d.y + d.r };
          if(boxesCollide(testBox, db)){ hit = true; break; }
        }
      }
      if(!hit){
        chosenSlot = slot;
        chosenTopY = topY;
        occupied.push(rawBox);
        accepted = true;
        break;
      }
    }
    if(!accepted) continue;
    planned.push({
      id: n.id,
      text: mainText,
      subText,
      lineH,
      width,
      height,
      fontSize,
      fontWeight,
      tier: c.tier,
      pinned,
      showPill,
      pending: c.pending,
      slot: chosenSlot,
      relTopY: chosenTopY - c.item.sy
    });
  }
  return planned;
}

function drawPillRect(g, x, y, w, h, r){
  const rad = Math.min(r, w/2, h/2);
  g.beginPath();
  g.moveTo(x + rad, y);
  g.lineTo(x + w - rad, y);
  g.quadraticCurveTo(x + w, y, x + w, y + rad);
  g.lineTo(x + w, y + h - rad);
  g.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  g.lineTo(x + rad, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - rad);
  g.lineTo(x, y + rad);
  g.quadraticCurveTo(x, y, x + rad, y);
  g.closePath();
}

function scheduleLabelAnim(){
  if(labelAnimRaf != null) return;
  labelAnimRaf = requestAnimationFrame(function(){
    labelAnimRaf = null;
    draw();
  });
}

function drawScreenLabels(g, textAlpha, focusing){
  if(!g || textAlpha <= 0.01 || nodes.length === 0){
    resetLabelController();
    return;
  }
  const k = transform.k || 1;
  const tx = transform.x || 0;
  const ty = transform.y || 0;
  const isGestureMoving = !!(interacting && touchMoved);
  const liveById = new Map();
  const liveList = [];
  for(const n of nodes){
    const degree = degreeById.get(n.id) || 0;
    const sx = n.x * k;
    const sy = n.y * k;
    const meta = n.name + '\\u0001' + (n.discriminator||'') + '\\u0001' + (n.mentionCount||0) + '\\u0001' + (n.reviewStatus||'') + '\\u0001' + degree;
    const entry = { node: n, sx, sy, degree, meta };
    liveById.set(n.id, entry);
    liveList.push(entry);
  }

  const showIso = appearance.showIsolatedNodes !== false ? 1 : 0;
  const nbKey = focusing ? serializeSet(focusIds) : '';
  const interKey = [
    selectedId||'',
    dragNode||'',
    serializeSet(highlightIds),
    nbKey,
    Number(appearance.nodeSize||1).toFixed(3),
    appearance.hubLabelMinDegree||3,
    appearance.hubLabelMinMentions||5,
    showIso
  ].join('|');

  let canReuse = labelsInitialized
    && interKey === cachedLabelKey
    && cachedLabelZoomK > 0
    && Math.abs(k - cachedLabelZoomK) <= cachedLabelZoomK * LABEL_ZOOM_REL_EPS
    && liveById.size === cachedSnapById.size;

  if(canReuse){
    for(const item of liveList){
      const snap = cachedSnapById.get(item.node.id);
      const dx = snap ? item.sx - snap.sx : 1;
      const dy = snap ? item.sy - snap.sy : 1;
      const drifted = !isGestureMoving && (dx*dx + dy*dy > LABEL_POS_EPS_SQ);
      if(!snap || snap.meta !== item.meta || drifted){
        canReuse = false;
        break;
      }
    }
  }

  if(!canReuse){
    const nextSnaps = new Map();
    for(const item of liveList){
      nextSnaps.set(item.node.id, { sx: item.sx, sy: item.sy, meta: item.meta });
    }
    const planned = planLabelsForFrame(g, liveList, focusing, k);
    const nextWinners = new Map();
    const nextSlots = new Map();
    const nextOrder = [];
    for(const lbl of planned){
      nextWinners.set(lbl.id, lbl);
      nextSlots.set(lbl.id, lbl.slot);
      nextOrder.push(lbl.id);
    }
    cachedSnapById = nextSnaps;
    cachedWinnersById = nextWinners;
    cachedSlotById = nextSlots;
    cachedWinnerOrder = nextOrder;
    cachedLabelKey = interKey;
    cachedLabelZoomK = k;
  }

  const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const targetDragVis = isGestureMoving ? 0 : 1;
  let animating = false;
  if(!labelsInitialized){
    labelAlphaById.clear();
    for(const id of cachedWinnerOrder){
      const w = cachedWinnersById.get(id);
      if(w) labelAlphaById.set(id, { alpha: 1, winner: w });
    }
    dragLabelVis = targetDragVis;
    labelsInitialized = true;
    lastLabelStepMs = nowMs;
  } else {
    const dt = Math.min(50, Math.max(4, nowMs - lastLabelStepMs || 16));
    lastLabelStepMs = nowMs;
    if(dragLabelVis !== targetDragVis){
      if(isGestureMoving){
        const step = dt / LABEL_DRAG_OUT_MS;
        dragLabelVis = dragLabelVis - step <= LABEL_MIN_ALPHA ? 0 : dragLabelVis - step;
      } else {
        const step = dt / LABEL_DRAG_IN_MS;
        dragLabelVis = dragLabelVis + step >= 0.995 ? 1 : dragLabelVis + step;
      }
      if(dragLabelVis !== targetDragVis) animating = true;
    }
    const inStep = dt / LABEL_FADE_IN_MS;
    const outStep = dt / LABEL_FADE_OUT_MS;
    for(const id of cachedWinnerOrder){
      const w = cachedWinnersById.get(id);
      const prev = labelAlphaById.has(id) ? labelAlphaById.get(id).alpha : 0;
      const next = w.pinned || prev + inStep >= 0.995 ? 1 : prev + inStep;
      if(next < 1) animating = true;
      labelAlphaById.set(id, { alpha: next, winner: w });
    }
    for(const [id, entry] of Array.from(labelAlphaById.entries())){
      if(cachedWinnersById.has(id)) continue;
      const next = liveById.has(id) ? entry.alpha - outStep : 0;
      if(next <= LABEL_MIN_ALPHA) labelAlphaById.delete(id);
      else { entry.alpha = next; animating = true; }
    }
  }

  const emitIds = cachedWinnerOrder.slice();
  for(const id of labelAlphaById.keys()){
    if(!cachedWinnersById.has(id)) emitIds.push(id);
  }

  g.save();
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.lineJoin = 'round';
  g.miterLimit = 2;

  for(let i = emitIds.length - 1; i >= 0; i--){
    const id = emitIds[i];
    const state = labelAlphaById.get(id);
    const live = liveById.get(id);
    if(!state || !live) continue;
    const lbl = state.winner;
    const fadeAlpha = lbl.pinned ? state.alpha : state.alpha * dragLabelVis;
    const alpha = (lbl.pending && !lbl.pinned ? 0.58 : 1) * textAlpha * fadeAlpha;
    if(alpha <= 0.01) continue;

    const x = live.sx + tx;
    const topY = live.sy + lbl.relTopY + ty;
    const pad = lbl.showPill ? 10 : 4;
    if(x + lbl.width/2 + pad < 0 || x - lbl.width/2 - pad > W || topY - pad > H || topY + lbl.height + pad < 0){
      continue;
    }

    g.globalAlpha = alpha;
    g.font = lbl.fontWeight + ' ' + lbl.fontSize + 'px ' + LABEL_FONT_STACK;
    const mainCenterY = topY + lbl.lineH * 0.5;
    const drawMainY = resolveMiddleY(g, lbl.text, mainCenterY, lbl.fontWeight + ':' + lbl.fontSize + ':' + lbl.text);

    if(lbl.showPill){
      drawPillRect(
        g,
        x - lbl.width/2 - LABEL_PILL_PAD_X,
        topY - LABEL_PILL_PAD_Y,
        lbl.width + LABEL_PILL_PAD_X * 2,
        lbl.height + LABEL_PILL_PAD_Y * 2,
        6
      );
      g.fillStyle = theme.pillBg || theme.background;
      g.fill();
      g.strokeStyle = theme.pillBorder || theme.edge;
      g.lineWidth = 1;
      g.stroke();
      g.fillStyle = theme.label;
      g.fillText(lbl.text, x, drawMainY);
    } else {
      g.strokeStyle = theme.textHalo || theme.background;
      g.lineWidth = 3.2;
      g.strokeText(lbl.text, x, drawMainY);
      g.fillStyle = lbl.tier <= 2 ? theme.label : (theme.labelSecondary || theme.label);
      g.fillText(lbl.text, x, drawMainY);
    }

    if(lbl.subText){
      g.font = '500 ${SUBTITLE_FONT_PX}px ' + LABEL_FONT_STACK;
      const subCenterY = topY + lbl.lineH + 2 + (lbl.height - lbl.lineH - 2) * 0.5;
      const drawSubY = resolveMiddleY(g, lbl.subText, subCenterY, '500:${SUBTITLE_FONT_PX}:' + lbl.subText);
      if(!lbl.showPill){
        g.strokeStyle = theme.textHalo || theme.background;
        g.lineWidth = 2.8;
        g.strokeText(lbl.subText, x, drawSubY);
      }
      g.fillStyle = theme.labelSecondary || theme.hint || theme.label;
      g.fillText(lbl.subText, x, drawSubY);
    }
  }

  g.globalAlpha = 1;
  g.restore();
  if(animating) scheduleLabelAnim();
}
`
