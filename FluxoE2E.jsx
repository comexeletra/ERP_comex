import { useEffect, useState } from 'react';
import './FluxoE2E.css';
import defaultLogo from './eletra-logo.png';

/* ---------- PRAZOS PADRÃO (podem ser sobrescritos pela prop `config`) ---------- */
const DEFAULT_CFG = {
  horizonte: 120,    // dias entre a entrega do plano comercial e a data de necessidade
  sc: 8,             // T1 · PCM aprova a Solicitação de Compra
  po: 7,             // T2 · Comex cria, aprova e envia a PO
  prodMts: 45,       // T3 · produção HQ — MTS (Make to Stock)
  prodNaoMts: 30,    // T3 · produção HQ — não MTS
  maritimo: 55,      // T4 · transporte SEA
  aereo: 10,         // T4 · transporte AIR
  desembaraco: 10,   // T5 · pós-embarque até a chegada na empresa
  intervaloMs: 4000, // tempo de cada fase na animação
  autoplay: true,
};

const COL = { lime: '#7FA51C', blue: '#0A86BF' };

const ICON = {
  plan: (<><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 3h6v3H9z" /><path d="M9 12h6M9 16h4" /></>),
  cart: (<><circle cx="9" cy="20" r="1.5" /><circle cx="17" cy="20" r="1.5" /><path d="M3 4h2l2.4 11h11l2-8H6.2" /></>),
  send: (<><path d="M21 3L10 14" /><path d="M21 3l-7 18-4-7-7-4z" /></>),
  factory: (<><path d="M3 21V10l6 4v-4l6 4V6l6 3v12z" /><path d="M3 21h18" /></>),
  ship: (<><path d="M3 15h18l-2.5 5h-13z" /><path d="M6 15V9h12v6" /><path d="M12 9V4" /><path d="M9 6h6" /></>),
  plane: (<path d="M2 13l8-2 4-7h2l-2 7 6 1 2-3h1.5l-1 4 1 4H22l-2-3-6 1 2 7h-2l-4-7-8-2z" />),
  truck: (<><path d="M2 6h11v10H2z" /><path d="M13 9h4l4 4v3h-8" /><circle cx="6.5" cy="18" r="1.8" /><circle cx="17" cy="18" r="1.8" /></>),
  pause: (<path d="M8 5v14M16 5v14" />),
  play: (<path d="M7 4l13 8-13 8z" />),
  prev: (<path d="M15 18l-6-6 6-6" />),
  next: (<path d="M9 18l6-6-6-6" />),
};

function Icon({ name, size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ICON[name]}
    </svg>
  );
}

function Arrow({ color, w = 34, h = 14 }) {
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} fill="none" stroke={color} strokeWidth="2.2"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={`M2 ${h / 2}h${w - 6}M${w - 10} 2l6 ${h / 2 - 2}-6 ${h / 2 - 2}`} />
    </svg>
  );
}

const dl = (v) => (v > 0 ? `D-${v}` : v === 0 ? 'D-0' : `D+${-v}`);
const center = (k) => `(${(((2 * k + 1) / 12) * 100).toFixed(4)}% + ${(((2 * k - 5) * 16) / 12).toFixed(3)}px)`;

export default function FluxoE2E({ config, logoSrc = defaultLogo, title = 'End-to-End' }) {
  const CFG = { ...DEFAULT_CFG, ...config };

  const [i, setI] = useState(0);
  const [playing, setPlaying] = useState(CFG.autoplay);
  const [mts, setMts] = useState(false);
  const [air, setAir] = useState(false);

  useEffect(() => {
    if (!playing) return undefined;
    const t = setInterval(() => setI((v) => (v + 1) % 6), CFG.intervaloMs);
    return () => clearInterval(t);
  }, [playing, CFG.intervaloMs]);

  const goTo = (k) => { setI(k); setPlaying(false); };

  /* ---------- cálculos ---------- */
  const H = CFG.horizonte, sc = CFG.sc, po = CFG.po, clr = CFG.desembaraco;
  const prod = mts ? CFG.prodMts : CFG.prodNaoMts;
  const tr = air ? CFG.aereo : CFG.maritimo;
  const total = sc + po + prod + tr + clr;
  const slack = H - total;
  const m = [H, H, H - sc];
  m.push(m[2] - po); m.push(m[3] - prod); m.push(m[4] - tr); m.push(m[5] - clr);
  const meses = Math.round(H / 30);

  const P = [
    { code: 'T0', icon: 'plan', name: 'Plano comercial', from: 'Plano comercial', to: 'Solicitação de Compra', owner: 'Comercial', lt: `D-${H}`,
      title: 'Plano comercial', dFrom: 'Plano comercial', dTo: 'Solicitação de Compra (SC)', win: `Entrega em D-${H}`,
      rule: `Comercial · entregar o plano ${meses} meses antes da data de necessidade da matéria-prima na fábrica.`,
      docs: ['Plano comercial', 'Data de necessidade', 'Solicitação de Compra'] },
    { code: 'T1', icon: 'cart', name: 'Aprovação da SC', from: 'Solicitação de Compra pelo PCM', to: 'Purchase Order', owner: 'PCM', lt: `${sc} dias`,
      title: 'Aprovação da Solicitação de Compra', dFrom: 'SC emitida pelo PCM', dTo: 'Purchase Order', win: `${dl(m[1])} → ${dl(m[2])}`,
      rule: `PCM · ${sc} dias para aprovar a Solicitação de Compra.`, docs: ['Solicitação de Compra', 'Aprovação PCM'] },
    { code: 'T2', icon: 'send', name: 'Emissão da PO', from: 'Criação e envio da PO', to: 'Início da produção', owner: 'Comex', lt: `${po} dias`,
      title: 'Emissão da Purchase Order', dFrom: 'Criação e envio da PO', dTo: 'Início da produção', win: `${dl(m[2])} → ${dl(m[3])}`,
      rule: `Comex · ${po} dias para criar, aprovar e enviar a PO à HQ na China.`, docs: ['Purchase Order', 'Aprovação', 'Envio à HQ'] },
    { code: 'T3', icon: 'factory', name: 'Produção HQ', from: 'Produção na HQ', to: 'Embarque', owner: `HQ · ${mts ? 'MTS' : 'Não MTS'}`, lt: `${prod} dias`,
      title: 'Produção na HQ', dFrom: 'Início da produção', dTo: 'Embarque', win: `${dl(m[3])} → ${dl(m[4])}`,
      rule: `HQ · ${CFG.prodMts} dias para produtos MTS (Make to Stock) e ${CFG.prodNaoMts} dias para produtos não MTS.`,
      docs: ['Order confirmation', 'Commercial invoice', 'Packing list'] },
    { code: 'T4', icon: air ? 'plane' : 'ship', name: air ? 'Transporte aéreo' : 'Transporte marítimo', from: 'Embarque na China',
      to: air ? 'Chegada no aeroporto' : 'Chegada no porto', owner: `Transp. · ${air ? 'AIR' : 'SEA'}`, lt: `${tr} dias`,
      title: `${air ? 'Transporte aéreo' : 'Transporte marítimo'} China → Brasil`, dFrom: 'Embarque na China',
      dTo: air ? 'Chegada no aeroporto' : 'Chegada no porto', win: `${dl(m[4])} → ${dl(m[5])}`,
      rule: `Transportadora · ${CFG.maritimo} dias via marítima (SEA) ou ${CFG.aereo} dias via aérea (AIR).`,
      docs: [air ? 'AWB' : 'Bill of Lading', 'Tracking', 'Aviso de chegada'] },
    { code: 'T5', icon: 'truck', name: 'Desembaraço e entrega', from: 'Desembarque e desembaraço', to: 'Chegada na empresa', owner: 'Pós-embarque', lt: `${clr} dias`,
      title: 'Desembaraço aduaneiro e entrega', dFrom: 'Desembarque', dTo: 'Chegada na empresa', win: `${dl(m[5])} → ${dl(m[6])}`,
      rule: `Pós-embarque · ${clr} dias após o desembarque para desembaraçar e entregar na empresa.`,
      docs: ['DUIMP / DI', 'Liberação aduaneira', 'NF de entrada'] },
  ];
  const ph = P[i];
  const br = i <= 2;

  /* régua */
  const Hd = Math.max(H, total);
  const pos = (v) => `${(((H - v) / Hd) * 100).toFixed(3)}%`;
  const durs = [sc, po, prod, tr, clr];
  const ticks = [{ label: dl(H), left: '0%', tf: 'none' }];
  for (let v = H - 30; v > 0; v -= 30) ticks.push({ label: dl(v), left: pos(v), tf: 'translateX(-50%)' });
  if (slack < 0) {
    ticks.push({ label: 'D-0', left: pos(0), tf: 'translateX(-50%)', color: 'var(--ink)' });
    ticks.push({ label: `D+${-slack}`, left: '100%', tf: 'translateX(-100%)', color: 'var(--red)' });
  } else {
    ticks.push({ label: 'D-0 · necessidade', left: '100%', tf: 'translateX(-100%)', color: 'var(--ink)' });
  }
  const slackPct = (Math.max(0, slack) / Hd) * 100;

  const msLabels = ['Plano comercial entregue', 'Solicitação de Compra emitida', 'SC aprovada pelo PCM', 'PO enviada · início da produção',
    'Embarque na China', air ? 'Chegada no aeroporto' : 'Chegada no porto', 'Chegada na empresa'];

  return (
    <div id="e2e-fluxo" style={{ '--marker': br ? COL.lime : COL.blue }}>
      <div className="wrap">

        {/* Cabeçalho */}
        <header className="hdr">
          <div className="brand">
            <img className="logo" src={logoSrc} alt="Eletra Energy Solutions" />
            <div className="vr" />
            <div className="ttl">
              <div className="eyebrow mono"><span className="blink" /><span>Supply chain Brasil ⇄ China · lead time end-to-end</span></div>
              <h1>{title}</h1>
            </div>
          </div>
          <div className="ctls">
            <span className="mono counter">Fase <b>{i + 1}</b> de 6</span>
            <button type="button" className="ctl sq" aria-label="Fase anterior" onClick={() => goTo((i + 5) % 6)}><Icon name="prev" size={18} /></button>
            <button type="button" className="ctl play" aria-label={playing ? 'Pausar animação' : 'Iniciar animação'} onClick={() => setPlaying((p) => !p)}>
              <Icon name={playing ? 'pause' : 'play'} size={16} /><span>{playing ? 'Pausar' : 'Animar'}</span>
            </button>
            <button type="button" className="ctl sq" aria-label="Próxima fase" onClick={() => goTo((i + 1) % 6)}><Icon name="next" size={18} /></button>
          </div>
        </header>

        {/* Cenário */}
        <div className="scen">
          <div className="grp">
            <span className="mono lbl">PRODUTO</span>
            <div className="segctl">
              <button type="button" aria-pressed={!mts} onClick={() => setMts(false)}>Não MTS · {CFG.prodNaoMts} d</button>
              <button type="button" aria-pressed={mts} onClick={() => setMts(true)}>MTS · {CFG.prodMts} d</button>
            </div>
          </div>
          <div className="grp">
            <span className="mono lbl">MODAL</span>
            <div className="segctl">
              <button type="button" aria-pressed={!air} onClick={() => setAir(false)}>Marítimo · {CFG.maritimo} d</button>
              <button type="button" aria-pressed={air} onClick={() => setAir(true)}>Aéreo · {CFG.aereo} d</button>
            </div>
          </div>
          <div className="kpis">
            <div className="kpi"><span className="mono lbl">LEAD TIME TOTAL</span><span className="v">{total} dias</span></div>
            <div className={`kpi ${slack >= 0 ? 'ok' : 'late'}`}>
              <span className="mono lbl">FOLGA ATÉ D-0</span>
              <span className="v">{slack > 0 ? `+${slack} dias` : slack === 0 ? '0 dia · no limite' : `${-slack} dias de atraso`}</span>
            </div>
          </div>
        </div>

        {/* Sentidos */}
        <div className="grid6">
          <div className={`dir br${br ? ' on' : ''}`}>
            <div className="route">Brasil <Arrow color="#7FA51C" /> China</div>
            <span className="mono lbl">T0 – T2 · FLUXO DE INFORMAÇÃO E COMPRA · {sc + po} DIAS</span>
          </div>
          <div className={`dir cn${!br ? ' on' : ''}`}>
            <div className="route">China <Arrow color="#19B4E0" /> Brasil</div>
            <span className="mono lbl">T3 – T5 · FLUXO FÍSICO DA CARGA · {prod + tr + clr} DIAS</span>
          </div>
        </div>

        {/* Trilho animado */}
        <div className="rail">
          <div className="base" style={{ left: `calc${center(0)}`, right: `calc(100% - ${center(5)})` }} />
          <div className="prog" style={{ left: `calc${center(0)}`, width: `calc(${center(i)} - ${center(0)})` }} />
          <div className="dots grid6">
            {[0, 1, 2, 3, 4, 5].map((k) => {
              const c = k <= 2 ? COL.lime : COL.blue;
              return (
                <div key={k}><div className="dot" style={{ borderColor: k <= i ? c : '#C3D4DD', background: k < i ? c : undefined }} /></div>
              );
            })}
          </div>
          <div className="marker" style={{ left: `calc${center(i)}` }}>
            <div className="ring" />
            <div className="disc"><Icon name={ph.icon} size={26} /></div>
          </div>
        </div>

        {/* Cartões */}
        <div className="grid6">
          {P.map((p, k) => (
            <button type="button" key={p.code} onClick={() => goTo(k)}
              className={`card ${k <= 2 ? 'side-br' : 'side-cn'}${k === i ? ' is-active' : ''}${k < i ? ' is-done' : ''}`}>
              <div className="bar" />
              <div className="top">
                <span className="mono code">{p.code}</span>
                <span className="mono status">{k === i ? 'Em curso' : k < i ? 'Concluída' : 'Próxima'}</span>
              </div>
              <div className="head"><div className="ico"><Icon name={p.icon} /></div><div className="name">{p.name}</div></div>
              <div className="ft">
                <div><span className="k">DE</span><span>{p.from}</span></div>
                <div><span className="k">ATÉ</span><span>{p.to}</span></div>
              </div>
              <div className="foot"><span className="mono owner">{p.owner}</span><span className="lt">{p.lt}</span></div>
            </button>
          ))}
        </div>

        {/* Régua do horizonte */}
        <div className="panel ruler">
          <div className="hd">
            <span className="mono eyebrow">Horizonte de abastecimento · {meses} meses</span>
            <span className="sub">D-{H} plano comercial entregue → D-0 data de necessidade na fábrica</span>
          </div>
          <div className="bars">
            {durs.map((d, s) => {
              const k = s + 1, pct = (d / Hd) * 100;
              return (
                <div key={k} className={`sg ${k <= 2 ? 'br' : 'cn'}${k === i ? ' active' : ''}${k < i ? ' done' : ''}`} style={{ width: `${pct.toFixed(3)}%` }}>
                  {pct >= 6 ? `T${k} · ${d}d` : `T${k}`}
                </div>
              );
            })}
            <div className="sg slack" style={{ width: `${slackPct.toFixed(3)}%` }}>
              {slack > 0 ? (slackPct >= 8 ? `Folga · ${slack}d` : `${slack}d`) : ''}
            </div>
            {slack < 0 && <div className="over" style={{ display: 'flex', left: pos(0) }}>+{-slack}d</div>}
          </div>
          <div className="ticks">
            {ticks.map((t) => (
              <span key={t.label} style={{ left: t.left, transform: t.tf, color: t.color }}>{t.label}</span>
            ))}
          </div>
        </div>

        {/* Detalhe + marcos */}
        <div className="bottom">
          <div className="panel detail">
            <div className="l">
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <span className="mono eyebrow">Fase ativa</span>
                <span className={`pill ${br ? 'br' : 'cn'}`}>{br ? 'BRASIL → CHINA' : 'CHINA → BRASIL'}</span>
              </div>
              <div className="bigcode">{ph.code}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="mono lbl" style={{ textTransform: 'uppercase' }}>Prazo</span>
                <span style={{ fontSize: 22, fontWeight: 700 }}>{ph.lt}</span>
              </div>
            </div>
            <div className="r">
              <div className="tt"><div className="t">{ph.title}</div><span className="w mono">{ph.win}</span></div>
              <div className="fromto">
                <div className="box"><div className="mono lbl">INÍCIO</div><div className="v">{ph.dFrom}</div></div>
                <Arrow color="#19B4E0" w={28} h={16} />
                <div className="box end"><div className="mono lbl">FIM</div><div className="v">{ph.dTo}</div></div>
              </div>
              <div><div className="mono lbl">RESPONSÁVEL · REGRA</div><div className="rule">{ph.rule}</div></div>
              <div className="docs">{ph.docs.map((d) => <span key={d}>{d}</span>)}</div>
            </div>
          </div>

          <div className="panel ms">
            <div className="hd">
              <span className="mono eyebrow">Marcos e datas-limite</span>
              <span className="mono lbl">{mts ? 'MTS' : 'Não MTS'} · {air ? 'Aéreo' : 'Marítimo'}</span>
            </div>
            <ul>
              {msLabels.map((label, k) => {
                const cls = [k <= i ? 'reached' : k === i + 1 ? 'target' : '', k === 6 ? `final ${slack >= 0 ? 'ok' : 'late'}` : '']
                  .filter(Boolean).join(' ');
                return (
                  <li key={k} className={cls} style={{ '--c': k <= 3 ? COL.lime : COL.blue }}>
                    <span className="b" /><span className="id">M{k}</span><span className="n">{label}</span><span className="d">{dl(m[k])}</span>
                  </li>
                );
              })}
            </ul>
          </div>
        </div>

      </div>
    </div>
  );
}
