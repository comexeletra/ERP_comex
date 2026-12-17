/* Motor de fluxograma Eletra.
   Lê window.FLOW (ver references/modelo-de-dados.md), monta a página no padrão visual,
   mede o layout no navegador e desenha as ligações (setas ortogonais).
   Confere sobreposições e publica em window.__problemas; window.__pronto = true no fim. */
(function () {
  const F = window.FLOW, app = document.getElementById('app');
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, m => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
  const COR = { azul: '#019FD0', verde: '#9EC716', ambar: '#E8A317', cinza: '#6F8591', transito: '#0A5C78', paralelo: '#0A5C78' };
  const NS = 'http://www.w3.org/2000/svg';

  /* ---------- peças ---------- */
  const area = a => {
    const o = typeof a === 'string' ? { n: a } : a;
    return `<span class="area${o.ext ? ' ext' : ''}">${esc(o.n)}</span>`;
  };
  const areas = (de, para) => {
    if (!de && !para) return '';
    const l = (de || []).map(area).join('');
    const r = (para || []).map(area).join('');
    return `<div class="areas">${l}${l && r ? '<span class="seta">→</span>' : ''}${r}</div>`;
  };
  const chips = n => {
    const c = [];
    (n.canal || []).forEach(x => c.push(`<span class="chip canal">${esc(x)}</span>`));
    (n.sistema || []).forEach(x => c.push(`<span class="chip sistema">${esc(x)}</span>`));
    if (n.fisico) c.push('<span class="chip fisico">Physical</span>');
    if (n.automatico) c.push('<span class="chip auto">Automatic</span>');
    if (n.prazo) c.push(`<span class="chip prazo">${esc(n.prazo)}</span>`);
    if (n.prazoDefinir) c.push('<span class="chip definir">Deadline to be defined</span>');
    return c.length ? `<div class="chips">${c.join('')}</div>` : '';
  };
  const nodeHTML = n => {
    const pos = `style="grid-column:${n.col || 1};grid-row:${n.linha || 1}"`;
    if (n.tipo === 'decisao') {
      const resp = n.responsavel ? area(n.responsavel) : '';
      const pz = n.prazo ? `<span class="chip prazo">${esc(n.prazo)}</span>` : '';
      return `<div class="node dec" id="n-${esc(n.id)}" ${pos}><div class="dia"><span class="q">${esc(n.titulo)}</span>${resp}${pz}</div></div>`;
    }
    const cls = ['node', 'card', n.tipo === 'inicio' ? 'inicio' : n.tipo === 'fim' ? 'fim' : '', n.automatico ? 'auto' : '', n.tipo === 'doc' ? 'doc' : ''].join(' ');
    if (n.tipo === 'inicio' || n.tipo === 'fim')
      return `<div class="${cls}" id="n-${esc(n.id)}" ${pos}><div class="ttl">${esc(n.titulo)}</div></div>`;
    return `<div class="${cls}" id="n-${esc(n.id)}" ${pos}>
      <div class="cab"><span class="num">${esc(n.id)}</span><div class="ttl">${esc(n.titulo)}</div></div>
      ${areas(n.de, n.para)}${n.desc ? `<div class="desc">${esc(n.desc)}</div>` : ''}${chips(n)}</div>`;
  };
  const bandHTML = e => {
    const nos = F.nos.filter(n => n.etapa === e.id).map(nodeHTML).join('');
    const selos = e.selos || (e.prazo ? [e.prazo] : []);
    const sec = selos.slice(1).map(s => `<span class="seal sec">${esc(s)}</span>`).join('');
    return `<section class="band cor-${e.cor || 'azul'}" id="band-${esc(e.id)}">
      <div class="bh"><div class="bt">${esc(e.nome)}${e.subtitulo ? `<small>${esc(e.subtitulo)}</small>` : ''}</div>${selos[0] ? `<span class="seal">${esc(selos[0])}</span>` : ''}</div>
      <div class="grid">${nos}</div>${sec}</section>`;
  };
  const tableHTML = t => `<div class="tt">${esc(t.titulo)}</div>${t.nota ? `<div class="nota">${esc(t.nota)}</div>` : ''}
    <table><tr>${t.colunas.map(c => `<th>${esc(c)}</th>`).join('')}</tr>${t.linhas.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table>`;
  const list = a => `<ul class="lista">${(a || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;

  const legenda = `<div class="legenda">
    <span class="it"><span class="area">Internal area</span></span>
    <span class="it"><span class="area ext">External</span></span>
    <span class="it"><span class="chip canal">Channel</span></span>
    <span class="it"><span class="chip sistema">System</span></span>
    <span class="it"><span class="chip prazo">Deadline</span></span>
    <span class="it"><span class="chip definir">Deadline to be defined</span></span>
    <span class="it"><span class="chip fisico">Physical</span></span>
    <span class="it"><span class="chip auto">Automatic</span></span>
    <span class="it">Diamond = decision (owner on the label)</span>
    <span class="it">Stage seal = total deadline of the stage</span></div>`;

  app.innerHTML = `<div id="page">
    <img class="logo" src="${esc(F.logo || 'logo_oficial.webp')}" alt="Hexing · Eletra · Livoltek">
    <h1>${esc(F.titulo[0])}${F.titulo[1] ? `<small>${esc(F.titulo[1])}</small>` : ''}</h1>
    <div class="rev">${esc(F.revisao || '')}</div>
    <div class="kpis">${(F.kpis || []).map(k => `<div class="kpi"><b>${esc(k.v)}</b><span>${esc(k.r)}</span></div>`).join('')}</div>
    ${legenda}
    <h2>${esc(F.rotuloMapa || 'Mapa do processo')}</h2>
    <div class="mapa">${F.etapas.map(e => `<a href="#band-${esc(e.id)}" style="border-color:${COR[e.cor || 'azul']};background:${COR[e.cor || 'azul']}18"><b>${esc(e.nome)}</b><span>${esc((e.selos || [e.prazo || ''])[0] || '')}</span></a>`).join('')}</div>
    <h2>${esc(F.rotuloFluxo || 'Fluxo')}</h2>
    <div id="flow">${F.etapas.map(bandHTML).join('')}<svg id="links"></svg></div>
    <h2>${esc(F.rotuloConclusao || 'Conclusão')}</h2>
    ${(F.tabelas || []).map(tableHTML).join('')}
    ${F.atencao && F.atencao.length ? `<h2>Points of attention</h2><div class="atencao">${list(F.atencao)}</div>` : ''}
    ${F.confirmar && F.confirmar.length ? `<h2>To be confirmed</h2><div class="confirmar">${list(F.confirmar)}</div>` : ''}
    ${F.fonte ? `<p class="nota" style="margin-top:18px">${esc(F.fonte)}</p>` : ''}</div><div class="debug" id="debug"></div>`;

  /* ---------- ligações ---------- */
  const flow = document.getElementById('flow'), svg = document.getElementById('links');
  let S = 1;
  const rect = e => { const r = e.getBoundingClientRect(), o = flow.getBoundingClientRect(); return { l: (r.left - o.left) / S, t: (r.top - o.top) / S, r: (r.right - o.left) / S, b: (r.bottom - o.top) / S }; };
  const anchorEl = id => { const n = document.getElementById('n-' + id); return n && (n.querySelector('.dia') || n); };
  const hit = (a, b, r) => { // segmento axis-aligned contra retângulo (com folga negativa de 2px)
    const x1 = Math.min(a[0], b[0]), x2 = Math.max(a[0], b[0]), y1 = Math.min(a[1], b[1]), y2 = Math.max(a[1], b[1]);
    return x2 > r.l + 2 && x1 < r.r - 2 && y2 > r.t + 2 && y1 < r.b - 2;
  };

  function draw() {
    const pg = document.getElementById('page');
    pg.style.zoom = 1;
    const vw = window.innerWidth, base = 1290;
    if (!matchMedia('print').matches && vw < base) pg.style.zoom = Math.max(0.5, vw / base);
    S = flow.getBoundingClientRect().width / flow.offsetWidth || 1;
    const W = flow.offsetWidth, H = flow.offsetHeight;
    svg.setAttribute('width', W); svg.setAttribute('height', H); svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.innerHTML = `<defs><marker id="ah" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#4A4A4A" stroke="none"/></marker>
      <marker id="ahs" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#5E8B00" stroke="none"/></marker>
      <marker id="ahn" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="#C2571A" stroke="none"/></marker></defs>`;
    const problemas = [];
    const cards = F.nos.map(n => ({ id: n.id, r: rect(anchorEl(n.id)) }));
    const heads = Array.from(flow.querySelectorAll('.bh > *')).map(e => ({ id: 'cabeçalho "' + e.textContent.trim().slice(0, 24) + '"', r: rect(e) }));

    // 1) lados de saída/entrada
    const E = (F.ligacoes || []).map((l, i) => {
      const s = rect(anchorEl(l.de)), t = rect(anchorEl(l.para));
      const scx = (s.l + s.r) / 2, tcx = (t.l + t.r) / 2, scy = (s.t + s.b) / 2, tcy = (t.t + t.b) / 2;
      let kind, so, ti;
      if (l.rota === 'sob') { kind = 'sob'; so = 'b'; ti = 'b'; }
      else if (l.saida && l.entrada) { kind = 'L'; so = l.saida; ti = l.entrada; }
      else if (l.rota === 'direita' || l.rota === 'esquerda') { kind = l.rota; so = l.rota === 'direita' ? 'r' : 'l'; ti = so; }
      else if (t.t >= s.b - 2) { kind = 'v'; so = 'b'; ti = 't'; }
      else if (Math.abs(scy - tcy) <= 14 && t.l >= s.r - 2) { kind = 'h'; so = 'r'; ti = 'l'; }
      else if (Math.abs(scy - tcy) <= 14 && t.r <= s.l + 2) { kind = 'hl'; so = 'l'; ti = 'r'; }
      else if (t.b <= s.t + 2 && Math.abs(scx - tcx) < 30) { kind = 'up'; so = 't'; ti = 'b'; }
      else { kind = scx < W / 2 ? 'esquerda' : 'direita'; so = kind === 'direita' ? 'r' : 'l'; ti = so; }
      return { ...l, i, s, t, kind, so, ti };
    });
    // 2) espalha âncoras que compartilham o mesmo lado de um nó
    const grp = {};
    E.forEach(e => { (grp[e.de + ':' + e.so + ':o'] = grp[e.de + ':' + e.so + ':o'] || []).push(e); (grp[e.para + ':' + e.ti + ':i'] = grp[e.para + ':' + e.ti + ':i'] || []).push(e); });
    const off = (e, who) => { const k = who === 'o' ? e.de + ':' + e.so + ':o' : e.para + ':' + e.ti + ':i'; const g = grp[k]; return (g.indexOf(e) - (g.length - 1) / 2) * 18; };
    const pt = (r, side, o) => side === 'b' ? [(r.l + r.r) / 2 + o, r.b] : side === 't' ? [(r.l + r.r) / 2 + o, r.t] : side === 'r' ? [r.r, (r.t + r.b) / 2 + o] : [r.l, (r.t + r.b) / 2 + o];
    const laneR = { n: 0 }, laneL = { n: 0 };
    const obst = (e, extra) => cards.filter(c => c.id !== e.de && c.id !== e.para).concat(heads);
    const score = (pts, e) => { let c = 0; for (let k = 0; k < pts.length - 1; k++) obst(e).forEach(o => { if (hit(pts[k], pts[k + 1], o.r)) c++; }); return c; };
    const labels = [];

    E.forEach(e => {
      const a = pt(e.s, e.so, off(e, 'o')), b = pt(e.t, e.ti, off(e, 'i'));
      let pts;
      if (e.kind === 'L') pts = (e.so === 'r' || e.so === 'l') ? [a, [b[0], a[1]], b] : [a, [a[0], b[1]], b];
      else if (e.kind === 'up') { const m = (a[1] + b[1]) / 2; pts = Math.abs(a[0] - b[0]) < 1 ? [a, b] : [a, [a[0], m], [b[0], m], b]; }
      else if (e.kind === 'h' || e.kind === 'hl') pts = Math.abs(a[1] - b[1]) < 1 ? [a, b] : [a, [(a[0] + b[0]) / 2, a[1]], [(a[0] + b[0]) / 2, b[1]], b];
      else if (e.kind === 'v') {
        if (Math.abs(a[0] - b[0]) < 1) pts = [a, b];
        else {
          const gi = grp[e.para + ':' + e.ti + ':i'], rk = gi.indexOf(e);
          const gap = Math.max(10, Math.min(14 + rk * 10, (b[1] - a[1]) / 2));
          const A = [a, [a[0], a[1] + gap], [b[0], a[1] + gap], b];
          const B = [a, [a[0], b[1] - gap], [b[0], b[1] - gap], b];
          pts = score(A, e) <= score(B, e) ? A : B;
        }
      } else if (e.kind === 'sob') { const y = Math.max(e.s.b, e.t.b) + 22; pts = [a, [a[0], y], [b[0], y], b]; }
      else if (e.kind === 'direita') { const x = W - 8 - 10 * (laneR.n++ % 4); pts = [a, [x, a[1]], [x, b[1]], b]; }
      else { const x = 8 + 10 * (laneL.n++ % 4); pts = [a, [x, a[1]], [x, b[1]], b]; }
      e.pts = pts;
      const sc = score(pts, e);
      if (sc) problemas.push(`Ligação ${e.de} → ${e.para} cruza ${sc} bloco(s)/cabeçalho(s): mude coluna/linha ou use "rota"`);
      const p = document.createElementNS(NS, 'path');
      p.setAttribute('d', 'M' + pts.map(q => q.map(v => Math.round(v * 10) / 10).join(' ')).join(' L'));
      const cls = [e.tipo || '', e.tracejada ? 'tracejada' : ''].join(' ').trim();
      if (cls) p.setAttribute('class', cls);
      p.setAttribute('marker-end', e.tipo === 'sim' ? 'url(#ahs)' : e.tipo === 'nao' ? 'url(#ahn)' : 'url(#ah)');
      svg.appendChild(p);
    });

    // 3) rótulos (Sim/Não e outros): testa posições e evita blocos e outros rótulos
    E.filter(e => e.rotulo).forEach(e => {
      const g = document.createElementNS(NS, 'g'); g.setAttribute('class', 'lab ' + (e.tipo || ''));
      const rc = document.createElementNS(NS, 'rect'), tx = document.createElementNS(NS, 'text');
      tx.textContent = e.rotulo; g.appendChild(rc); g.appendChild(tx); svg.appendChild(g);
      const bb = tx.getBBox(), w = bb.width + 10, h = bb.height + 4;
      const segs = []; for (let k = 0; k < e.pts.length - 1; k++) segs.push([e.pts[k], e.pts[k + 1]]);
      const cand = [];
      segs.forEach(s => { const len = Math.abs(s[1][0] - s[0][0]) + Math.abs(s[1][1] - s[0][1]); if (len < 14) return;
        [Math.min(26, len / 2), len / 2, len - Math.min(26, len / 2)].forEach(d => { const u = [Math.sign(s[1][0] - s[0][0]), Math.sign(s[1][1] - s[0][1])]; cand.push([s[0][0] + u[0] * d, s[0][1] + u[1] * d]); }); });
      let best = null;
      for (const c of cand) {
        const r = { l: c[0] - w / 2, r: c[0] + w / 2, t: c[1] - h / 2, b: c[1] + h / 2 };
        const bad = cards.some(o => hit([r.l, r.t], [r.r, r.b], o.r)) || labels.some(o => hit([r.l, r.t], [r.r, r.b], o));
        if (!bad) { best = { c, r }; break; }
      }
      if (!best) { const c = cand[0] || e.pts[0]; best = { c, r: { l: c[0] - w / 2, r: c[0] + w / 2, t: c[1] - h / 2, b: c[1] + h / 2 } }; problemas.push(`Rótulo "${e.rotulo}" (${e.de} → ${e.para}) sobrepõe algo: encurte o texto ou mude a ligação`); }
      labels.push(best.r);
      rc.setAttribute('x', best.r.l); rc.setAttribute('y', best.r.t); rc.setAttribute('width', w); rc.setAttribute('height', h); rc.setAttribute('rx', 6);
      tx.setAttribute('x', best.c[0] - bb.width / 2); tx.setAttribute('y', best.c[1] + bb.height / 4 + 1);
    });

    // 4) blocos que vazam da faixa
    flow.querySelectorAll('.band').forEach(b => { const br = rect(b); F.nos.forEach(n => { const nr = rect(anchorEl(n.id)); const nb = document.getElementById('n-' + n.id); if (b.contains(nb) && (nr.r > br.r - 2 || nr.l < br.l + 2)) problemas.push(`Bloco ${n.id} passa da borda da faixa`); }); });
    // ligações que apontam para ids inexistentes
    (F.ligacoes || []).forEach(l => { if (!anchorEl(l.de) || !anchorEl(l.para)) problemas.push(`Ligação com id inexistente: ${l.de} → ${l.para}`); });

    window.__problemas = problemas;
    const dbg = document.getElementById('debug');
    if (problemas.length && /debug/.test(location.search)) { dbg.style.display = 'block'; dbg.innerHTML = '<b>Problemas de layout</b><br>' + problemas.map(esc).join('<br>'); }
    window.__pronto = true;
  }

  const go = () => { try { draw(); } catch (err) { window.__problemas = ['Erro no motor: ' + err.message]; window.__pronto = true; console.error(err); } };
  const img = app.querySelector('.logo');
  Promise.all([document.fonts ? document.fonts.ready : 0, new Promise(r => { if (img.complete) r(); else { img.onload = r; img.onerror = r; } })]).then(go);
  let tm; window.addEventListener('resize', () => { clearTimeout(tm); tm = setTimeout(go, 120); });
})();
