export const GRAPH_FORCE_RUNTIME_DRAW = `
function drawArrowHead(g,x1,y1,x2,y2,size){
  const angle = Math.atan2(y2-y1, x2-x1);
  const t = 0.82;
  const ax = x1 + (x2-x1)*t;
  const ay = y1 + (y2-y1)*t;
  g.beginPath();
  g.moveTo(ax, ay);
  g.lineTo(ax - size*Math.cos(angle-0.4), ay - size*Math.sin(angle-0.4));
  g.lineTo(ax - size*Math.cos(angle+0.4), ay - size*Math.sin(angle+0.4));
  g.closePath();
  g.fill();
}

function nodeRadius(n){
  const nodeScale = appearance.nodeSize == null ? 1 : appearance.nodeSize;
  return (NODE_RADIUS_BASE + Math.min(NODE_RADIUS_MENTION_CAP, (n.mentionCount||1)*NODE_RADIUS_MENTION_SCALE))*nodeScale;
}
function isHubNode(n, degree){
  if(degree<=0) return appearance.showIsolatedNodes !== false;
  return degree >= (appearance.hubLabelMinDegree||3) || (n.mentionCount||0) >= (appearance.hubLabelMinMentions||5);
}

function drawCanvas2d(g){
  if(!g) return;
  g.clearRect(0,0,W,H);
  g.fillStyle = theme.background;
  g.fillRect(0,0,W,H);
  g.save();
  g.translate(transform.x, transform.y);
  g.scale(transform.k, transform.k);

  const lineScale = appearance.lineThickness == null ? 1 : appearance.lineThickness;
  const textAlpha = appearance.textOpacity == null ? 1 : appearance.textOpacity;
  const focusing = !!(selectedId && focusIds.size > 0);
  const k = transform.k;

  g.lineWidth = (1 * lineScale) / k;
  for(const l of links){
    const a=nodes[l.a], b=nodes[l.b];
    if(!a||!b) continue;
    const pending = l.reviewStatus==='pending';
    const edgeHi = highlightEdgeIds.has(l.id);
    const inFocusEdge = !focusing || edgeHi || (focusIds.has(a.id) && focusIds.has(b.id));
    if(focusing && !inFocusEdge) continue;
    g.globalAlpha = 1;
    g.strokeStyle = edgeHi ? theme.edgeHighlight : (pending ? theme.edgePending : theme.edge);
    g.fillStyle = g.strokeStyle;
    g.lineWidth = ((edgeHi ? 2.6 : 1) * lineScale) / k;
    g.setLineDash(pending ? [4/k, 4/k] : []);
    g.beginPath(); g.moveTo(a.x,a.y); g.lineTo(b.x,b.y); g.stroke();
    if(appearance.showArrows && !pending){
      drawArrowHead(g,a.x,a.y,b.x,b.y, (6*lineScale)/k);
    }
  }
  g.setLineDash([]);
  g.lineWidth = (1 * lineScale) / k;
  g.globalAlpha = 1;

  for(const n of nodes){
    const r=nodeRadius(n);
    const pending = n.reviewStatus==='pending';
    const highlighted = highlightIds.has(n.id) || n.id===selectedId;
    const inFocus = !focusing || focusIds.has(n.id);
    const dim = focusing && !inFocus;

    g.globalAlpha = dim ? 0.1 : (pending && !highlighted) ? 0.45 : 1;
    g.beginPath();
    g.fillStyle = TYPE_COLORS[n.nodeType] || theme.nodeFallback || NODE_COLOR_FALLBACK;
    g.arc(n.x,n.y,r,0,Math.PI*2);
    g.fill();

    if(highlighted){
      g.setLineDash(pending ? [3/k,3/k] : []);
      g.strokeStyle=theme.highlight;
      g.lineWidth=(2.5*lineScale)/k;
      g.stroke();
      g.setLineDash([]);
    } else if(pending && inFocus){
      g.setLineDash([3/k,3/k]);
      g.strokeStyle=theme.highlight;
      g.lineWidth=(1.5*lineScale)/k;
      g.stroke();
      g.setLineDash([]);
    }
    g.globalAlpha = 1;
  }
  g.restore();
  drawScreenLabels(g, textAlpha, focusing);
}

function drawOverlay(){
  const g = labelCtx;
  if(!g) return;
  g.clearRect(0,0,W,H);
  g.save();
  g.translate(transform.x, transform.y);
  g.scale(transform.k, transform.k);
  const lineScale = appearance.lineThickness == null ? 1 : appearance.lineThickness;
  const textAlpha = appearance.textOpacity == null ? 1 : appearance.textOpacity;
  const focusing = !!(selectedId && focusIds.size > 0);
  const k = transform.k;

  if(appearance.showArrows){
    for(const l of links){
      const a=nodes[l.a], b=nodes[l.b];
      if(!a||!b) continue;
      if(l.reviewStatus==='pending') continue;
      const edgeHi = highlightEdgeIds.has(l.id);
      const inFocusEdge = !focusing || edgeHi || (focusIds.has(a.id) && focusIds.has(b.id));
      if(focusing && !inFocusEdge) continue;
      g.fillStyle = edgeHi ? theme.edgeHighlight : theme.edge;
      drawArrowHead(g,a.x,a.y,b.x,b.y, (6*lineScale)/k);
    }
  }

  for(const n of nodes){
    const r=nodeRadius(n);
    const pending = n.reviewStatus==='pending';
    const highlighted = highlightIds.has(n.id) || n.id===selectedId;
    const inFocus = !focusing || focusIds.has(n.id);

    if(highlighted || (pending && inFocus)){
      g.beginPath();
      g.arc(n.x,n.y,r,0,Math.PI*2);
      g.strokeStyle=theme.highlight;
      g.lineWidth=((highlighted ? 2.5 : 1.5)*lineScale)/k;
      g.setLineDash(pending ? [3/k,3/k] : []);
      g.stroke();
      g.setLineDash([]);
    }
  }
  g.restore();
  drawScreenLabels(g, textAlpha, focusing);
}

function draw(){
  if(useGl){
    glDraw();
    drawOverlay();
  } else {
    drawCanvas2d(ctx || labelCtx);
  }
}

function kinetic(){
  let e = 0;
  for(const n of nodes) e += (n.vx||0)*(n.vx||0) + (n.vy||0)*(n.vy||0);
  return e;
}
function settleLayout(){
  settling = true;
  const maxSteps = nodes.length>1200?60:nodes.length>400?120:200;
  for(let i=0;i<maxSteps;i++){
    step();
    if(kinetic() < 0.08) break;
  }
  settling = false;
  for(const n of nodes){ n.vx=0; n.vy=0; }
  fitAllNodes();
}
function requestDraw(){
  draw();
}
settleLayout();
draw();
`
