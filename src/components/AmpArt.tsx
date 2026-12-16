// Ilustrações (SVG) dos cabeçotes e das caixas. Cada modelo tem forma, material e detalhes próprios;
// os visuais são originais (sem logotipos nem trade dress de marcas).
// O painel de controles (botões giratórios) é posicionado por cima, na área `panel` de cada desenho.
import { ReactNode, useId } from 'react';
import { tr } from '../i18n';

export interface Art {
  w: number;
  h: number;
  /** área do painel de controles, em px dentro do desenho */
  panel: { x: number; y: number; w: number; h: number };
  draw: (id: string, lit: boolean) => ReactNode;
}

/** Cantoneiras de metal nos quatro cantos. */
const corners = (w: number, h: number, s = 16, fill = 'url(#chrome)') => (
  <g fill={fill} stroke="#111" strokeWidth="0.8">
    <path d={`M0 ${s} V4 Q0 0 4 0 H${s} L${s} 4 Q4 4 4 ${s} Z`} />
    <path d={`M${w} ${s} V4 Q${w} 0 ${w - 4} 0 H${w - s} L${w - s} 4 Q${w - 4} 4 ${w - 4} ${s} Z`} />
    <path d={`M0 ${h - s} V${h - 4} Q0 ${h} 4 ${h} H${s} L${s} ${h - 4} Q4 ${h - 4} 4 ${h - s} Z`} />
    <path d={`M${w} ${h - s} V${h - 4} Q${w} ${h} ${w - 4} ${h} H${w - s} L${w - s} ${h - 4} Q${w - 4} ${h - 4} ${w - 4} ${h - s} Z`} />
  </g>
);

/** Definições compartilhadas (texturas e gradientes). Os ids levam um prefixo único por desenho. */
const defs = (p: string) => (
  <defs>
    <pattern id={`${p}tolex`} width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="4" fill="#161616" /><circle cx="1" cy="1" r="0.7" fill="#232323" /><circle cx="3" cy="3" r="0.6" fill="#0d0d0d" />
    </pattern>
    <pattern id={`${p}tolexRed`} width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="4" fill="#4a1418" /><circle cx="1" cy="1" r="0.7" fill="#5c1c21" /><circle cx="3" cy="3" r="0.6" fill="#350c10" />
    </pattern>
    <pattern id={`${p}tolexGreen`} width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="4" fill="#1f3a2a" /><circle cx="1" cy="1" r="0.7" fill="#2a4a37" /><circle cx="3" cy="3" r="0.6" fill="#15281d" />
    </pattern>
    <linearGradient id={`${p}gold`} x1="0" x2="1">
      <stop offset="0" stopColor="#8a6a2a" /><stop offset="0.5" stopColor="#e3c47a" /><stop offset="1" stopColor="#8a6a2a" />
    </linearGradient>
    <linearGradient id={`${p}smoke`} x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stopColor="#2a2a2e" /><stop offset="0.5" stopColor="#141417" /><stop offset="1" stopColor="#0a0a0c" />
    </linearGradient>
    <pattern id={`${p}sparkle`} width="6" height="6" patternUnits="userSpaceOnUse">
      <rect width="6" height="6" fill="#9ea3a8" /><path d="M0 0 L6 6 M6 0 L0 6" stroke="#c9ced3" strokeWidth="0.6" /><circle cx="3" cy="3" r="0.6" fill="#f4f6f8" />
    </pattern>
    <pattern id={`${p}weave`} width="6" height="6" patternUnits="userSpaceOnUse">
      <rect width="6" height="6" fill="#26231f" /><rect width="3" height="3" fill="#3a352d" /><rect x="3" y="3" width="3" height="3" fill="#3a352d" />
    </pattern>
    <pattern id={`${p}cloth`} width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="4" fill="#3b3833" /><path d="M0 4 L4 0" stroke="#4d4942" strokeWidth="0.7" /><path d="M0 0 L4 4" stroke="#2a2824" strokeWidth="0.5" />
    </pattern>
    <pattern id={`${p}wheat`} width="4" height="4" patternUnits="userSpaceOnUse">
      <rect width="4" height="4" fill="#b9ab8b" /><path d="M0 4 L4 0" stroke="#d3c7a9" strokeWidth="0.7" /><path d="M0 0 L4 4" stroke="#9c8f71" strokeWidth="0.5" />
    </pattern>
    <pattern id={`${p}perf`} width="5" height="5" patternUnits="userSpaceOnUse">
      <rect width="5" height="5" fill="#4a4e55" /><circle cx="2.5" cy="2.5" r="1.4" fill="#0b0b0c" />
    </pattern>
    <pattern id={`${p}diamond`} width="14" height="14" patternUnits="userSpaceOnUse">
      <rect width="14" height="14" fill="#2b2d30" />
      <path d="M2 5 L5 2 L6 3 L3 6 Z M9 12 L12 9 L13 10 L10 13 Z" fill="#4b4f55" />
      <path d="M9 2 L12 5 L11 6 L8 3 Z M2 9 L5 12 L4 13 L1 10 Z" fill="#4b4f55" />
    </pattern>
    <linearGradient id={`${p}wood`} x1="0" x2="1" y1="0" y2="0.2">
      <stop offset="0" stopColor="#6b4426" /><stop offset="0.3" stopColor="#8a5a33" /><stop offset="0.55" stopColor="#704628" />
      <stop offset="0.8" stopColor="#93623a" /><stop offset="1" stopColor="#5e3b20" />
    </linearGradient>
    <linearGradient id={`${p}copper`} x1="0" x2="1">
      <stop offset="0" stopColor="#8f5a35" /><stop offset="0.5" stopColor="#c98a5a" /><stop offset="1" stopColor="#8a5531" />
    </linearGradient>
    <linearGradient id={`${p}alu`} x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stopColor="#e3e6ea" /><stop offset="0.5" stopColor="#b9bec5" /><stop offset="1" stopColor="#9aa0a8" />
    </linearGradient>
    <linearGradient id={`${p}cream`} x1="0" x2="0" y1="0" y2="1">
      <stop offset="0" stopColor="#f3ead4" /><stop offset="1" stopColor="#dccfae" />
    </linearGradient>
    <linearGradient id="chrome" x1="0" x2="1" y1="0" y2="1">
      <stop offset="0" stopColor="#f5f5f5" /><stop offset="0.45" stopColor="#9a9a9a" /><stop offset="0.55" stopColor="#d6d6d6" /><stop offset="1" stopColor="#6d6d6d" />
    </linearGradient>
    <radialGradient id={`${p}glow`}>
      <stop offset="0" stopColor="#ff5a3a" stopOpacity="0.9" /><stop offset="1" stopColor="#ff2a10" stopOpacity="0" />
    </radialGradient>
  </defs>
);

const handle = (cx: number, y: number, w: number, color = '#1d1d1d') => (
  <path d={`M${cx - w / 2} ${y} q0 -12 10 -12 h${w - 20} q10 0 10 12`} fill="none" stroke={color} strokeWidth="6" strokeLinecap="round" />
);

const vents = (x: number, y: number, n: number, w: number, color: string) =>
  Array.from({ length: n }, (_, i) => <rect key={i} x={x + i * (w + 5)} y={y} width={w} height="4" rx="2" fill={color} />);

// ---------- Cabeçotes ----------

export const AMP_ART: Record<string, Art> = {
  // Limpo Americano: cabeçote largo e baixo, tolex preto, faixa de tela prateada, cantoneiras cromadas
  clean: {
    w: 470, h: 150, panel: { x: 16, y: 20, w: 438, h: 66 },
    draw: (p) => (
      <>
        {defs(p)}
        {handle(235, 14, 110)}
        <rect x="0" y="12" width="470" height="138" rx="8" fill={`url(#${p}tolex)`} />
        <rect x="10" y="18" width="450" height="72" rx="3" fill="#0f0f10" stroke="#8d9196" strokeWidth="1.5" />
        <rect x="10" y="96" width="450" height="46" rx="3" fill={`url(#${p}sparkle)`} />
        <rect x="10" y="96" width="450" height="46" rx="3" fill="none" stroke="#5f6368" strokeWidth="1.5" />
        <rect x="370" y="110" width="78" height="18" rx="3" fill="url(#chrome)" stroke="#555" />
        <text x="409" y="123" textAnchor="middle" fontFamily="Georgia, serif" fontStyle="italic" fontWeight="700" fontSize="11" fill="#222">Alien Studio</text>
        <g transform="translate(0 12)">{corners(470, 138)}</g>
      </>
    ),
  },
  // Combo Americano: cabeçote compacto em tolex marrom, painel preto com friso prata e tela trançada clara
  deluxe: {
    w: 430, h: 150, panel: { x: 16, y: 20, w: 398, h: 66 },
    draw: (p) => (
      <>
        {defs(p)}
        {handle(215, 14, 96, '#2a1a10')}
        <rect x="0" y="12" width="430" height="138" rx="10" fill="#5a3a24" />
        <rect x="0" y="12" width="430" height="138" rx="10" fill={`url(#${p}tolex)`} opacity="0.3" />
        <rect x="10" y="18" width="410" height="72" rx="4" fill="#121212" stroke="#c9ced3" strokeWidth="1.2" />
        <rect x="10" y="96" width="410" height="46" rx="4" fill={`url(#${p}wheat)`} stroke="#3a2616" strokeWidth="1.4" />
        <rect x="160" y="108" width="110" height="22" rx="11" fill="#5a3a24" stroke="#e8dcc0" strokeWidth="1.2" />
        <text x="215" y="123" textAnchor="middle" fontFamily="Georgia, serif" fontStyle="italic" fontWeight="700" fontSize="12" fill="#f2e8d0">Alien Studio</text>
      </>
    ),
  },
  // Tweed Anos 50: tecido de linho envernizado em diagonal, painel cromado em cima e tela marrom-escura
  tweed: {
    w: 450, h: 155, panel: { x: 16, y: 20, w: 418, h: 64 },
    draw: (p) => (
      <>
        {defs(p)}
        <pattern id={`${p}tw`} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
          <rect width="6" height="6" fill="#c9a66b" /><rect width="3" height="6" fill="#b48d52" /><path d="M0 0 H6" stroke="#8d6a38" strokeWidth="0.6" />
        </pattern>
        {handle(225, 14, 100, '#3a2412')}
        <rect x="0" y="12" width="450" height="143" rx="12" fill={`url(#${p}tw)`} stroke="#6b4a24" strokeWidth="2" />
        <rect x="0" y="12" width="450" height="143" rx="12" fill="#5a3a14" opacity="0.18" />
        <rect x="10" y="18" width="430" height="70" rx="4" fill="url(#chrome)" stroke="#555" strokeWidth="1.2" />
        <rect x="10" y="94" width="430" height="52" rx="6" fill={`url(#${p}cloth)`} stroke="#3a2412" strokeWidth="1.5" />
        <text x="225" y="126" textAnchor="middle" fontFamily="Brush Script MT, Georgia, serif" fontStyle="italic" fontWeight="700" fontSize="18" fill="#e8d6a8">Alien Studio</text>
      </>
    ),
  },
  // Jazz Limpo: caixa de madeira de cantos arredondados, alça de couro e painel creme embaixo
  jazz: {
    w: 400, h: 150, panel: { x: 16, y: 76, w: 368, h: 62 },
    draw: (p) => (
      <>
        {defs(p)}
        <path d="M150 14 q0 -12 14 -12 h72 q14 0 14 12" fill="none" stroke="#5a3418" strokeWidth="8" strokeLinecap="round" />
        <rect x="0" y="12" width="400" height="138" rx="22" fill={`url(#${p}wood)`} />
        <g stroke="#4a2c15" strokeOpacity="0.35" fill="none" strokeWidth="1.2">
          <path d="M8 34 C110 26 190 44 392 30" /><path d="M8 52 C140 60 260 40 392 50" /><path d="M10 64 C120 70 300 58 390 66" />
        </g>
        <rect x="10" y="22" width="380" height="44" rx="14" fill="#2a1a0e" opacity="0.85" />
        <rect x="16" y="28" width="368" height="32" rx="10" fill={`url(#${p}wheat)`} />
        <text x="200" y="49" textAnchor="middle" fontFamily="Georgia, serif" fontStyle="italic" fontWeight="700" fontSize="14" fill="#3b2a18">Alien Studio</text>
        <rect x="10" y="72" width="380" height="70" rx="10" fill={`url(#${p}cream)`} stroke="#8b6a43" strokeWidth="1.5" />
        {[[20, 80], [380, 80], [20, 134], [380, 134]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2.5" fill="#b8925a" stroke="#6b4c2a" strokeWidth="0.6" />)}
      </>
    ),
  },
  // Crunch Britânico: cabeçote alto em tolex vinho, grade em trama no alto e painel de cobre escovado
  crunch: {
    w: 470, h: 165, panel: { x: 18, y: 92, w: 434, h: 62 },
    draw: (p) => (
      <>
        {defs(p)}
        {handle(235, 14, 120, '#111')}
        <rect x="0" y="12" width="470" height="153" rx="6" fill={`url(#${p}tolexRed)`} />
        <rect x="4" y="16" width="462" height="145" rx="4" fill="none" stroke="#d8c8a8" strokeWidth="2" />
        <rect x="12" y="24" width="446" height="58" rx="2" fill={`url(#${p}weave)`} stroke="#1a1714" strokeWidth="1.5" />
        <rect x="186" y="42" width="98" height="22" rx="4" fill="#1a1512" stroke="#c98a5a" strokeWidth="1.2" />
        <text x="235" y="58" textAnchor="middle" fontFamily="Georgia, serif" fontStyle="italic" fontWeight="700" fontSize="13" fill="#e2b48a">Alien Studio</text>
        <rect x="12" y="88" width="446" height="70" rx="3" fill={`url(#${p}copper)`} stroke="#4a2a14" strokeWidth="1.2" />
        <g stroke="#ffffff" strokeOpacity="0.08">{Array.from({ length: 14 }, (_, i) => <line key={i} x1="12" x2="458" y1={91 + i * 5} y2={91 + i * 5} />)}</g>
        {[[20, 94], [450, 94], [20, 152], [450, 152]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2.2" fill="url(#chrome)" stroke="#333" strokeWidth="0.5" />)}
      </>
    ),
  },
  // Alto Ganho: chassi de aço chanfrado, frente em chapa xadrez e aberturas de ventilação que brilham em vermelho
  high: {
    w: 490, h: 160, panel: { x: 26, y: 58, w: 438, h: 64 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        <polygon points="22,0 468,0 490,22 490,138 468,160 22,160 0,138 0,22" fill="#141516" stroke="#3b3e42" strokeWidth="2" />
        <polygon points="26,6 464,6 484,26 484,134 464,154 26,154 6,134 6,26" fill={`url(#${p}diamond)`} />
        <rect x="28" y="16" width="434" height="30" rx="3" fill="#0b0b0c" stroke="#3b3e42" />
        {lit && <ellipse cx="245" cy="31" rx="220" ry="16" fill={`url(#${p}glow)`} />}
        {vents(40, 22, 24, 12, lit ? '#ff3b22' : '#3a1210').map((v) => v)}
        {vents(40, 32, 24, 12, lit ? '#d42a14' : '#2c0e0c').map((v) => v)}
        <rect x="20" y="54" width="450" height="72" rx="3" fill="#0e0e0f" stroke="#5a5d62" strokeWidth="1.2" />
        <rect x="28" y="132" width="434" height="14" rx="2" fill="#0b0b0c" />
        <text x="245" y="143" textAnchor="middle" fontFamily="Consolas, monospace" fontWeight="800" fontSize="10" letterSpacing="5" fill="#ff4a3d">ALIEN STUDIO · {tr().rack.highGain}</text>
        {[[14, 14], [476, 14], [14, 146], [476, 146]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="3" fill="#6a6e74" stroke="#111" />)}
      </>
    ),
  },
  // Britânico Lead: tolex azul-petróleo escuro, painel preto em cima com friso e faixa de luz verde-água, grade de
  // metal perfurado embaixo
  jubilee: {
    w: 480, h: 160, panel: { x: 20, y: 22, w: 440, h: 64 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {handle(240, 14, 120, '#0c1416')}
        <rect x="0" y="12" width="480" height="148" rx="5" fill="#1c3438" />
        <rect x="0" y="12" width="480" height="148" rx="5" fill={`url(#${p}tolex)`} opacity="0.4" />
        <rect x="10" y="18" width="460" height="72" rx="3" fill="#0d1112" stroke="#40bec8" strokeWidth="1.2" />
        <rect x="10" y="96" width="460" height="6" rx="2" fill={lit ? '#40bec8' : '#123a3e'} />
        {lit && <ellipse cx="240" cy="99" rx="200" ry="9" fill="#40bec8" opacity="0.18" />}
        <rect x="10" y="108" width="460" height="44" rx="3" fill={`url(#${p}perf)`} stroke="#0c1416" strokeWidth="1.5" />
        <rect x="180" y="119" width="120" height="22" rx="3" fill="#0d1112" stroke="#7fd6dc" strokeWidth="1" />
        <text x="240" y="134" textAnchor="middle" fontFamily="Trebuchet MS, sans-serif" fontWeight="800" fontSize="10" letterSpacing="3" fill="#bfe3e6">ALIEN STUDIO</text>
        <g transform="translate(0 12)">{corners(480, 148, 14)}</g>
      </>
    ),
  },
  // Britânico Anos 80: tolex cinza-chumbo, grade escura no alto com friso vermelho, painel de alumínio escovado
  // embaixo com parafusos e LED vermelho, cantoneiras cromadas
  brit80: {
    w: 480, h: 165, panel: { x: 20, y: 92, w: 440, h: 62 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {handle(240, 14, 124, '#101010')}
        <rect x="0" y="12" width="480" height="153" rx="5" fill="#3a3c40" />
        <rect x="0" y="12" width="480" height="153" rx="5" fill={`url(#${p}tolex)`} opacity="0.45" />
        <rect x="12" y="22" width="456" height="62" rx="2" fill={`url(#${p}cloth)`} />
        <rect x="12" y="22" width="456" height="62" rx="2" fill="#000" opacity="0.35" />
        <rect x="12" y="78" width="456" height="3" fill="#b3221c" />
        <rect x="188" y="38" width="104" height="24" rx="2" fill="#141414" stroke="#c7c9cc" strokeWidth="1.2" />
        <text x="240" y="54" textAnchor="middle" fontFamily="Arial Black, Arial, sans-serif" fontWeight="900" fontSize="10" letterSpacing="2.5" fill="#e9eaec">ALIEN STUDIO</text>
        <rect x="12" y="88" width="456" height="70" rx="3" fill={`url(#${p}alu)`} stroke="#2a2c30" strokeWidth="1.2" />
        <g stroke="#ffffff" strokeOpacity="0.18">{Array.from({ length: 14 }, (_, i) => <line key={i} x1="12" x2="468" y1={91 + i * 5} y2={91 + i * 5} />)}</g>
        {[[19, 95], [461, 95], [19, 151], [461, 151]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2.2" fill="#55585e" stroke="#222" strokeWidth="0.5" />)}
        <rect x="448" y="64" width="10" height="7" rx="1" fill={lit ? '#ff2a1a' : '#4a0e0a'} />
        {lit && <rect x="444" y="61" width="18" height="13" rx="3" fill="#ff2a1a" opacity="0.2" />}
        <g transform="translate(0 12)">{corners(480, 153, 14)}</g>
      </>
    ),
  },
  // Overdrive Boutique: tolex preto com friso dourado fino, painel de vidro fumê e plaqueta oval dourada
  boutique: {
    w: 470, h: 150, panel: { x: 18, y: 20, w: 434, h: 66 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {handle(235, 14, 100, '#0c0c0c')}
        <rect x="0" y="12" width="470" height="138" rx="10" fill={`url(#${p}tolex)`} />
        <rect x="5" y="17" width="460" height="128" rx="7" fill="none" stroke={`url(#${p}gold)`} strokeWidth="1.2" />
        <rect x="12" y="20" width="446" height="70" rx="4" fill={`url(#${p}smoke)`} stroke="#3a3a40" strokeWidth="1.2" />
        <path d="M14 22 H456" stroke="#ffffff" strokeOpacity="0.08" strokeWidth="2" />
        <rect x="12" y="98" width="446" height="40" rx="4" fill={`url(#${p}cloth)`} stroke="#0d0d0d" strokeWidth="1.2" />
        <ellipse cx="235" cy="118" rx="62" ry="13" fill="#111" stroke={`url(#${p}gold)`} strokeWidth="1.6" />
        {lit && <ellipse cx="235" cy="118" rx="58" ry="10" fill="#e3c47a" opacity="0.08" />}
        <text x="235" y="122" textAnchor="middle" fontFamily="Georgia, serif" fontStyle="italic" fontWeight="700" fontSize="12" fill="#e3c47a">Alien Studio</text>
      </>
    ),
  },
  // Limpo Boutique: caixa de madeira com laterais aparentes, painel de alumínio escovado e plaqueta de cobre na tela
  tworock: {
    w: 470, h: 155, panel: { x: 22, y: 24, w: 426, h: 62 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {handle(235, 14, 110, '#2a1a0e')}
        <rect x="0" y="12" width="470" height="143" rx="6" fill={`url(#${p}wood)`} stroke="#3a2412" strokeWidth="1.5" />
        <rect x="14" y="20" width="442" height="70" rx="3" fill={`url(#${p}alu)`} stroke="#4a4e55" strokeWidth="1.2" />
        <g stroke="#ffffff" strokeOpacity="0.18">{Array.from({ length: 13 }, (_, i) => <line key={i} x1="16" x2="454" y1={23 + i * 5.2} y2={23 + i * 5.2} />)}</g>
        <rect x="14" y="96" width="442" height="50" rx="3" fill={`url(#${p}weave)`} stroke="#2a1a0e" strokeWidth="1.6" />
        <rect x="175" y="110" width="120" height="22" rx="3" fill={`url(#${p}copper)`} stroke="#4a2c16" strokeWidth="1" />
        {lit && <rect x="178" y="113" width="114" height="16" rx="2" fill="#ffcf9a" opacity="0.12" />}
        <text x="235" y="125" textAnchor="middle" fontFamily="Trebuchet MS, sans-serif" fontWeight="700" fontSize="10" letterSpacing="3" fill="#2a1608">ALIEN STUDIO</text>
        {[[8, 20], [462, 20], [8, 146], [462, 146]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2.2" fill="#c9a85a" stroke="#3a2412" strokeWidth="0.5" />)}
      </>
    ),
  },
  // Britânico Encorpado: tolex verde-floresta, grade de tecido no alto e painel creme com parafusos de latão
  thick: {
    w: 480, h: 165, panel: { x: 20, y: 92, w: 440, h: 62 },
    draw: (p) => (
      <>
        {defs(p)}
        {handle(240, 14, 130, '#0f1a13')}
        <rect x="0" y="12" width="480" height="153" rx="4" fill={`url(#${p}tolexGreen)`} />
        <rect x="12" y="22" width="456" height="62" rx="2" fill={`url(#${p}wheat)`} stroke="#0f1a13" strokeWidth="2" />
        <g stroke="#7d7258" strokeOpacity="0.5">{Array.from({ length: 11 }, (_, i) => <line key={i} x1="12" x2="468" y1={27 + i * 5.5} y2={27 + i * 5.5} />)}</g>
        <rect x="178" y="40" width="124" height="26" rx="3" fill="#13261b" stroke="#c9a85a" strokeWidth="1.4" />
        <text x="240" y="58" textAnchor="middle" fontFamily="Trebuchet MS, sans-serif" fontWeight="800" fontSize="12" letterSpacing="2" fill="#e8dcbc">ALIEN STUDIO</text>
        <rect x="12" y="88" width="456" height="70" rx="3" fill={`url(#${p}cream)`} stroke="#5d5338" strokeWidth="1.4" />
        {[[22, 96], [458, 96], [22, 150], [458, 150]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2.4" fill={`url(#${p}gold)`} stroke="#4a3d1e" strokeWidth="0.5" />)}
      </>
    ),
  },
  // Lead Moderno: tolex grafite, painel de metal escovado escuro com frisos e luzes azuis nas laterais
  lead: {
    w: 480, h: 155, panel: { x: 20, y: 22, w: 440, h: 66 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {handle(240, 14, 120, '#0a0a0b')}
        <rect x="0" y="12" width="480" height="143" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="10" y="20" width="460" height="72" rx="3" fill="#1b1e23" stroke="#4b525c" strokeWidth="1.4" />
        <g stroke="#ffffff" strokeOpacity="0.05">{Array.from({ length: 14 }, (_, i) => <line key={i} x1="10" x2="470" y1={23 + i * 5} y2={23 + i * 5} />)}</g>
        <rect x="10" y="100" width="460" height="46" rx="3" fill={`url(#${p}perf)`} stroke="#0c0c0d" strokeWidth="1.4" />
        {[18, 458].map((x) => <rect key={x} x={x} y="108" width="4" height="30" rx="2" fill={lit ? '#4aa8ff' : '#1a2a3a'} />)}
        {lit && [20, 460].map((x) => <ellipse key={x} cx={x} cy="123" rx="10" ry="20" fill="#4aa8ff" opacity="0.15" />)}
        <rect x="180" y="112" width="120" height="22" rx="3" fill="#0d0f12" stroke="#4aa8ff" strokeWidth="1" />
        <text x="240" y="127" textAnchor="middle" fontFamily="Consolas, monospace" fontWeight="800" fontSize="10" letterSpacing="3" fill="#8cc8ff">ALIEN STUDIO</text>
      </>
    ),
  },
  // Britânico Vintage: tolex creme com friso marrom, painel de alumínio escovado e grade de tecido marrom
  vintage: {
    w: 480, h: 165, panel: { x: 20, y: 92, w: 440, h: 62 },
    draw: (p) => (
      <>
        {defs(p)}
        {handle(240, 14, 120, '#3a2a1a')}
        <rect x="0" y="12" width="480" height="153" rx="6" fill={`url(#${p}cream)`} stroke="#8a7550" strokeWidth="1.5" />
        <rect x="5" y="17" width="470" height="143" rx="4" fill="none" stroke="#6b4a2a" strokeWidth="2" />
        <rect x="14" y="24" width="452" height="60" rx="2" fill={`url(#${p}cloth)`} stroke="#2a2016" strokeWidth="1.5" />
        <rect x="186" y="42" width="108" height="22" rx="11" fill="#efe6d0" stroke="#6b4a2a" strokeWidth="1.2" />
        <text x="240" y="57" textAnchor="middle" fontFamily="Georgia, serif" fontWeight="700" fontSize="11" letterSpacing="1" fill="#4a3220">Alien Studio</text>
        <rect x="14" y="88" width="452" height="70" rx="3" fill={`url(#${p}alu)`} stroke="#5d5d5d" strokeWidth="1.2" />
        <g stroke="#ffffff" strokeOpacity="0.25">{Array.from({ length: 13 }, (_, i) => <line key={i} x1="14" x2="466" y1={91 + i * 5} y2={91 + i * 5} />)}</g>
        {[[22, 96], [458, 96], [22, 150], [458, 150]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="2.2" fill="url(#chrome)" stroke="#333" strokeWidth="0.5" />)}
      </>
    ),
  },
  // Britânico 50 Watts: cabeçote mais baixo e estreito em tolex marrom-chocolate, grade de palha no alto e painel
  // de vidro fumê com friso creme e lâmpada âmbar
  plexi50: {
    w: 450, h: 155, panel: { x: 18, y: 86, w: 414, h: 60 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {handle(225, 14, 110, '#2a1a10')}
        <rect x="0" y="12" width="450" height="143" rx="7" fill="#4a2e1c" />
        <rect x="0" y="12" width="450" height="143" rx="7" fill={`url(#${p}tolex)`} opacity="0.35" />
        <rect x="12" y="22" width="426" height="54" rx="3" fill={`url(#${p}wheat)`} stroke="#2a1a10" strokeWidth="1.5" />
        <rect x="171" y="37" width="108" height="22" rx="3" fill="#2a1a10" stroke="#efe6d0" strokeWidth="1" />
        <text x="225" y="52" textAnchor="middle" fontFamily="Georgia, serif" fontStyle="italic" fontWeight="700" fontSize="12" fill="#efe6d0">Alien Studio</text>
        <rect x="12" y="82" width="426" height="66" rx="3" fill={`url(#${p}smoke)`} stroke="#efe6d0" strokeWidth="1.2" />
        <circle cx="414" cy="48" r="5" fill={lit ? '#ffb347' : '#5a3a14'} stroke="#2a1a10" strokeWidth="1.5" />
        {lit && <circle cx="414" cy="48" r="11" fill="#ffb347" opacity="0.2" />}
      </>
    ),
  },
  // Retificador 150 Watts: cabeçote mais largo e alto em aço azul-chumbo, três barras de ventilação que acendem em
  // âmbar e painel preto fosco com parafusos
  rect150: {
    w: 510, h: 170, panel: { x: 22, y: 94, w: 466, h: 64 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {[110, 400].map((cx) => <g key={cx}>{handle(cx, 14, 80, '#0a0a0a')}</g>)}
        <rect x="0" y="12" width="510" height="158" rx="4" fill="#2b323a" stroke="#0c0e10" strokeWidth="2" />
        <rect x="0" y="12" width="510" height="158" rx="4" fill={`url(#${p}tolex)`} opacity="0.3" />
        <rect x="10" y="20" width="490" height="66" rx="2" fill="#14181c" stroke="#3d4650" strokeWidth="1.2" />
        {[0, 1, 2].map((i) => (
          <g key={i}>
            <rect x={22 + i * 160} y="30" width="146" height="14" rx="3" fill={lit ? '#ff9f30' : '#3a2810'} />
            {lit && <rect x={18 + i * 160} y="26" width="154" height="22" rx="6" fill="#ff9f30" opacity="0.18" />}
          </g>
        ))}
        <rect x="190" y="54" width="130" height="22" rx="2" fill="#0c0e10" stroke="#8a96a3" strokeWidth="1" />
        <text x="255" y="69" textAnchor="middle" fontFamily="Consolas, monospace" fontWeight="800" fontSize="10" letterSpacing="3" fill="#dfe4ea">ALIEN STUDIO</text>
        <rect x="10" y="90" width="490" height="72" rx="2" fill="#111315" stroke="#3d4650" strokeWidth="1.2" />
        {[[18, 98], [492, 98], [18, 154], [492, 154]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="3" fill="#7c8792" stroke="#111" />)}
      </>
    ),
  },
  // Retificador Americano: chassi preto, frente de aço grafite parafusada e grade de fendas horizontais
  rectifier: {
    w: 490, h: 160, panel: { x: 22, y: 24, w: 446, h: 66 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {handle(245, 14, 130, '#0a0a0a')}
        <rect x="0" y="12" width="490" height="148" rx="5" fill={`url(#${p}tolex)`} />
        <rect x="10" y="20" width="470" height="76" rx="2" fill="#2a2c30" stroke="#0c0c0d" strokeWidth="2" />
        <g stroke="#000" strokeOpacity="0.25">{Array.from({ length: 15 }, (_, i) => <line key={i} x1="10" x2="480" y1={22 + i * 5} y2={22 + i * 5} />)}</g>
        {[[18, 28], [472, 28], [18, 88], [472, 88]].map(([x, y]) => <g key={`${x}${y}`}><circle cx={x} cy={y} r="3.2" fill="#7c8088" stroke="#111" /><path d={`M${x - 2} ${y} h4`} stroke="#222" /></g>)}
        <rect x="10" y="102" width="470" height="50" rx="2" fill="#0a0a0b" />
        {Array.from({ length: 7 }, (_, i) => <rect key={i} x="20" y={107 + i * 6.3} width="450" height="3" rx="1.5" fill={lit && i === 3 ? '#e04b2a' : '#26272a'} />)}
        <rect x="190" y="116" width="110" height="20" rx="2" fill="#2a2c30" stroke="#7c8088" />
        <text x="245" y="130" textAnchor="middle" fontFamily="Consolas, monospace" fontWeight="800" fontSize="10" letterSpacing="3" fill="#d9dce0">ALIEN STUDIO</text>
      </>
    ),
  },
  // Classe A Britânico: tolex azul-marinho, faixa cromada no alto, grade de tecido prateado e cantoneiras
  classA: {
    w: 470, h: 160, panel: { x: 18, y: 24, w: 434, h: 64 },
    draw: (p) => (
      <>
        {defs(p)}
        {handle(235, 14, 110, '#0d1626')}
        <rect x="0" y="12" width="470" height="148" rx="8" fill="#1b2a44" />
        <rect x="0" y="12" width="470" height="148" rx="8" fill={`url(#${p}tolex)`} opacity="0.35" />
        <rect x="10" y="20" width="450" height="72" rx="3" fill={`url(#${p}alu)`} stroke="#4a5568" strokeWidth="1.4" />
        <rect x="10" y="98" width="450" height="52" rx="3" fill={`url(#${p}sparkle)`} stroke="#0d1626" strokeWidth="1.5" />
        <rect x="175" y="112" width="120" height="24" rx="12" fill="#1b2a44" stroke="#c9ced3" strokeWidth="1.2" />
        <text x="235" y="128" textAnchor="middle" fontFamily="Trebuchet MS, sans-serif" fontWeight="800" fontSize="11" letterSpacing="2" fill="#e8edf3">ALIEN STUDIO</text>
        <g transform="translate(0 12)">{corners(470, 148, 14)}</g>
      </>
    ),
  },
  // Metal Americano: tolex preto, frente de metal fosco cinza-chumbo com borda chanfrada e faixa vermelha embaixo
  metal: {
    w: 490, h: 160, panel: { x: 24, y: 26, w: 442, h: 66 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {handle(245, 14, 120, '#0a0a0a')}
        <rect x="0" y="12" width="490" height="148" rx="4" fill={`url(#${p}tolex)`} />
        <polygon points="18,20 472,20 482,30 482,96 472,104 18,104 8,96 8,30" fill="#3b3e43" stroke="#111" strokeWidth="1.5" />
        <polygon points="22,24 468,24 476,32 476,94 468,100 22,100 14,94 14,32" fill="#45494f" />
        <rect x="8" y="110" width="474" height="42" rx="2" fill={`url(#${p}cloth)`} stroke="#0a0a0a" strokeWidth="1.5" />
        <rect x="8" y="146" width="474" height="5" fill={lit ? '#d0221a' : '#5a0f0c'} />
        <rect x="180" y="118" width="130" height="22" rx="2" fill="#0d0d0e" stroke="#d0221a" strokeWidth="1.2" />
        <text x="245" y="133" textAnchor="middle" fontFamily="Impact, Arial Black, sans-serif" fontSize="12" letterSpacing="3" fill="#e8e8e8">ALIEN STUDIO</text>
      </>
    ),
  },
  // Britânico Modificado: tolex preto, grade de tecido escuro no alto com friso cobre e painel preto embaixo
  plexiMod: {
    w: 470, h: 165, panel: { x: 18, y: 92, w: 434, h: 62 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {handle(235, 14, 120, '#0c0c0c')}
        <rect x="0" y="12" width="470" height="153" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="12" y="22" width="446" height="62" rx="2" fill={`url(#${p}cloth)`} stroke={`url(#${p}copper)`} strokeWidth="2" />
        <rect x="183" y="42" width="104" height="22" rx="3" fill="#0c0c0c" stroke={`url(#${p}copper)`} strokeWidth="1.2" />
        <text x="235" y="57" textAnchor="middle" fontFamily="Georgia, serif" fontWeight="700" fontSize="11" letterSpacing="2" fill="#d49a68">ALIEN STUDIO</text>
        <rect x="12" y="88" width="446" height="70" rx="3" fill="#121212" stroke="#c98a5a" strokeWidth="1" />
        {lit && <rect x="440" y="96" width="10" height="10" rx="5" fill="#ff7a3a" />}
        <g transform="translate(0 12)">{corners(470, 153, 14)}</g>
      </>
    ),
  },
  // Britânico de Palco: cabeçote largo cinza-grafite, painel de aço claro em cima e grade preta com faixa branca
  stage: {
    w: 490, h: 155, panel: { x: 20, y: 22, w: 450, h: 66 },
    draw: (p) => (
      <>
        {defs(p)}
        {[80, 410].map((cx) => <g key={cx}>{handle(cx, 14, 70, '#1a1a1a')}</g>)}
        <rect x="0" y="12" width="490" height="143" rx="4" fill="#2c2e31" />
        <rect x="0" y="12" width="490" height="143" rx="4" fill={`url(#${p}tolex)`} opacity="0.4" />
        <rect x="10" y="20" width="470" height="72" rx="2" fill={`url(#${p}alu)`} stroke="#3a3d42" strokeWidth="1.4" />
        <rect x="10" y="98" width="470" height="48" rx="2" fill="#111" />
        <rect x="10" y="118" width="470" height="3" fill="#e8e8e8" />
        <rect x="190" y="110" width="110" height="20" rx="2" fill="#111" stroke="#e8e8e8" strokeWidth="1" />
        <text x="245" y="124" textAnchor="middle" fontFamily="Trebuchet MS, sans-serif" fontWeight="800" fontSize="10" letterSpacing="3" fill="#f2f2f2">ALIEN STUDIO</text>
      </>
    ),
  },
  // Californiano de Lead: cabeçote compacto em madeira escura, painel preto com friso vermelho e grade de palha
  mark: {
    w: 440, h: 150, panel: { x: 16, y: 20, w: 408, h: 66 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {handle(220, 14, 96, '#1a0f08')}
        <rect x="0" y="12" width="440" height="138" rx="8" fill={`url(#${p}wood)`} />
        <rect x="0" y="12" width="440" height="138" rx="8" fill="#1a0f08" opacity="0.45" />
        <rect x="10" y="18" width="420" height="72" rx="3" fill="#0e0e0f" stroke="#8a1c1c" strokeWidth="1.5" />
        <rect x="10" y="96" width="420" height="46" rx="3" fill={`url(#${p}wheat)`} stroke="#1a0f08" strokeWidth="1.5" />
        <rect x="160" y="108" width="120" height="22" rx="3" fill="#0e0e0f" stroke="#8a1c1c" strokeWidth="1.2" />
        {lit && <rect x="163" y="111" width="114" height="16" rx="2" fill="#ff3a2a" opacity="0.1" />}
        <text x="220" y="123" textAnchor="middle" fontFamily="Georgia, serif" fontStyle="italic" fontWeight="700" fontSize="12" fill="#e05a4a">Alien Studio</text>
      </>
    ),
  },
  // Alemão de Alto Ganho: chassi de metal cinza fosco, fendas de ventilação nas laterais e faixa roxa que acende
  german: {
    w: 490, h: 160, panel: { x: 46, y: 22, w: 398, h: 66 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {handle(245, 14, 120, '#0a0a0a')}
        <rect x="0" y="12" width="490" height="148" rx="3" fill="#2a2c2f" stroke="#111" strokeWidth="2" />
        {[8, 452].map((x) => Array.from({ length: 10 }, (_, i) => <rect key={`${x}${i}`} x={x} y={22 + i * 13} width="30" height="5" rx="2.5" fill="#0c0c0d" />))}
        <rect x="44" y="20" width="402" height="72" rx="2" fill="#18191b" stroke="#4a4d52" strokeWidth="1.2" />
        <rect x="44" y="98" width="402" height="8" rx="2" fill={lit ? '#9b5cff' : '#2b1a44'} />
        {lit && <ellipse cx="245" cy="102" rx="190" ry="10" fill="#9b5cff" opacity="0.18" />}
        <rect x="44" y="112" width="402" height="40" rx="2" fill={`url(#${p}perf)`} stroke="#0c0c0d" />
        <rect x="185" y="122" width="120" height="20" rx="2" fill="#18191b" stroke="#9b5cff" strokeWidth="1" />
        <text x="245" y="136" textAnchor="middle" fontFamily="Consolas, monospace" fontWeight="800" fontSize="10" letterSpacing="3" fill="#d6c4ff">ALIEN STUDIO</text>
      </>
    ),
  },
  // Baixo Vintage de Estúdio: caixa de cantos bem arredondados em tolex creme com friso marrom, painel cromado
  b15: {
    w: 430, h: 150, panel: { x: 16, y: 22, w: 398, h: 64 },
    draw: (p) => (
      <>
        {defs(p)}
        {handle(215, 14, 90, '#4a3220')}
        <rect x="0" y="12" width="430" height="138" rx="18" fill={`url(#${p}cream)`} stroke="#6b4a2a" strokeWidth="2" />
        <rect x="10" y="20" width="410" height="68" rx="8" fill="url(#chrome)" stroke="#555" strokeWidth="1.2" />
        <rect x="10" y="94" width="410" height="48" rx="12" fill={`url(#${p}cloth)`} stroke="#6b4a2a" strokeWidth="1.5" />
        <circle cx="215" cy="118" r="16" fill="#efe6d0" stroke="#6b4a2a" strokeWidth="1.5" />
        <text x="215" y="122" textAnchor="middle" fontFamily="Georgia, serif" fontWeight="700" fontSize="10" fill="#4a3220">AS</text>
        <text x="300" y="122" textAnchor="middle" fontFamily="Georgia, serif" fontStyle="italic" fontWeight="700" fontSize="10" fill="#d8ccb0">Alien Studio Bass</text>
      </>
    ),
  },
  // Baixo Moderno Hi-Fi: caixinha fina de alumínio claro, faixa de LED verde-água e laterais pretas
  hifi: {
    w: 440, h: 120, panel: { x: 30, y: 30, w: 380, h: 62 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        <rect x="0" y="8" width="440" height="112" rx="10" fill="#101113" />
        <rect x="18" y="14" width="404" height="100" rx="6" fill={`url(#${p}alu)`} stroke="#8a9098" />
        <rect x="18" y="14" width="404" height="10" rx="3" fill={lit ? '#2fe0c8' : '#1d3a36'} />
        {lit && <rect x="18" y="14" width="404" height="22" fill="#2fe0c8" opacity="0.1" />}
        <text x="220" y="108" textAnchor="middle" fontFamily="Trebuchet MS, sans-serif" fontWeight="700" fontSize="8" letterSpacing="5" fill="#3a3f46">ALIEN STUDIO · HI-FI BASS</text>
      </>
    ),
  },
  // Baixo Britânico: tolex verde-oliva escuro, painel creme com friso marrom e grade de tecido
  bassBrit: {
    w: 480, h: 160, panel: { x: 20, y: 22, w: 440, h: 64 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {handle(240, 14, 110, '#1c2214')}
        <rect x="0" y="12" width="480" height="148" rx="7" fill="#3a4a2a" />
        <rect x="0" y="12" width="480" height="148" rx="7" fill={`url(#${p}tolex)`} opacity="0.55" />
        <rect x="12" y="20" width="456" height="70" rx="3" fill={`url(#${p}cream)`} stroke="#5a3a1e" strokeWidth="1.5" />
        <rect x="12" y="96" width="456" height="56" rx="3" fill={`url(#${p}cloth)`} stroke="#1c2214" strokeWidth="1.5" />
        <rect x="175" y="112" width="130" height="24" rx="12" fill="#efe4c8" stroke="#5a3a1e" strokeWidth="1.2" />
        <text x="240" y="128" textAnchor="middle" fontFamily="Georgia, serif" fontWeight="700" fontSize="11" letterSpacing="1.5" fill="#5a3a1e">Alien Studio</text>
        {lit && <rect x="446" y="104" width="10" height="10" rx="5" fill="#ffb347" />}
      </>
    ),
  },
  // Baixo Moderno com Drive: chassi fino preto fosco, recorte de ventilação e barra de LED âmbar que acende
  bassDrive: {
    w: 460, h: 125, panel: { x: 24, y: 28, w: 412, h: 62 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        <rect x="0" y="8" width="460" height="117" rx="8" fill="#141518" stroke="#050506" strokeWidth="2" />
        <rect x="14" y="16" width="432" height="80" rx="4" fill="#1d1f23" stroke="#2c2f35" strokeWidth="1.2" />
        <rect x="14" y="100" width="432" height="6" rx="3" fill={lit ? '#ffab2e' : '#3a2a10'} />
        {lit && <ellipse cx="230" cy="103" rx="200" ry="8" fill="#ffab2e" opacity="0.18" />}
        <rect x="14" y="110" width="300" height="10" rx="2" fill={`url(#${p}perf)`} />
        <text x="380" y="119" textAnchor="middle" fontFamily="Consolas, monospace" fontWeight="800" fontSize="8" letterSpacing="3" fill="#8a8f98">ALIEN STUDIO · DRIVE</text>
      </>
    ),
  },
  // Baixo Transistor Anos 70: laterais de madeira, painel cinza-chumbo com friso prateado e grade preta trançada
  bass70s: {
    w: 470, h: 150, panel: { x: 30, y: 22, w: 410, h: 64 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {handle(235, 14, 100, '#2a1a10')}
        <rect x="0" y="12" width="470" height="138" rx="5" fill={`url(#${p}wood)`} />
        <rect x="20" y="18" width="430" height="74" rx="2" fill="#33363b" stroke="#b9bec6" strokeWidth="1.5" />
        <rect x="20" y="98" width="430" height="46" rx="2" fill={`url(#${p}weave)`} stroke="#111" strokeWidth="1.2" />
        <rect x="170" y="108" width="130" height="22" rx="2" fill="#33363b" stroke="#b9bec6" strokeWidth="1" />
        <text x="235" y="123" textAnchor="middle" fontFamily="Trebuchet MS, sans-serif" fontWeight="700" fontSize="10" letterSpacing="2" fill="#e8ebef">ALIEN STUDIO</text>
        {lit && <rect x="430" y="104" width="10" height="10" rx="2" fill="#ff4a3a" />}
      </>
    ),
  },
  // Baixo Valvulado: frente de alumínio com orelhas de rack e alças laterais, faixa azul e grade de ventilação
  bass: {
    w: 480, h: 160, panel: { x: 46, y: 72, w: 388, h: 64 },
    draw: (p) => (
      <>
        {defs(p)}
        <rect x="24" y="0" width="432" height="160" rx="4" fill="#121417" />
        <rect x="0" y="6" width="480" height="148" rx="4" fill={`url(#${p}alu)`} stroke="#6f757d" />
        {[8, 448].map((x) => (
          <g key={x}>
            <rect x={x} y="22" width="24" height="116" rx="12" fill="none" stroke="#2b2f35" strokeWidth="6" />
            <circle cx={x + 12} cy="14" r="3" fill="#555" /><circle cx={x + 12} cy="146" r="3" fill="#555" />
          </g>
        ))}
        <rect x="44" y="14" width="392" height="44" rx="3" fill="#1c2026" />
        <g>{Array.from({ length: 6 }, (_, i) => <rect key={i} x="54" y={19 + i * 6.5} width="372" height="3" rx="1.5" fill="#3a4049" />)}</g>
        <rect x="44" y="62" width="392" height="6" fill="#2f6fd6" />
        <rect x="44" y="70" width="392" height="68" rx="3" fill="#20252c" stroke="#0f1215" />
        <text x="240" y="152" textAnchor="middle" fontFamily="Consolas, monospace" fontWeight="800" fontSize="9" letterSpacing="4" fill="#2b2f35">ALIEN STUDIO BASS</text>
      </>
    ),
  },
  // Baixo de Palco: cabeçote alto e pesado em tolex preto, painel prateado escovado e grade de metal com fendas verticais
  svt: {
    w: 490, h: 170, panel: { x: 22, y: 96, w: 446, h: 64 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        {[60, 430].map((cx) => <g key={cx}>{handle(cx, 14, 70, '#111')}</g>)}
        <rect x="0" y="12" width="490" height="158" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="12" y="22" width="466" height="66" rx="3" fill="#0c0c0d" stroke="#3a3c40" strokeWidth="1.5" />
        {Array.from({ length: 30 }, (_, i) => <rect key={i} x={22 + i * 15.2} y="28" width="7" height="54" rx="3.5" fill={lit ? '#2a1410' : '#1c1d20'} />)}
        {lit && <ellipse cx="245" cy="55" rx="220" ry="26" fill={`url(#${p}glow)`} opacity="0.35" />}
        <rect x="12" y="94" width="466" height="68" rx="3" fill={`url(#${p}alu)`} stroke="#5d6066" strokeWidth="1.2" />
        <g stroke="#ffffff" strokeOpacity="0.25">{Array.from({ length: 13 }, (_, i) => <line key={i} x1="12" x2="478" y1={97 + i * 5} y2={97 + i * 5} />)}</g>
        <rect x="185" y="46" width="120" height="20" rx="2" fill="#0c0c0d" stroke="#c9ced3" strokeWidth="1" />
        <text x="245" y="60" textAnchor="middle" fontFamily="Consolas, monospace" fontWeight="800" fontSize="10" letterSpacing="3" fill="#e8edf3">ALIEN STUDIO</text>
        <g transform="translate(0 12)">{corners(490, 158, 16)}</g>
      </>
    ),
  },
  // Baixo Transistorizado: cabeçote baixo de rack em metal preto, frente de alumínio escovado com faixa laranja-âmbar
  // de LEDs e aberturas de ventilação laterais
  gk: {
    w: 480, h: 130, panel: { x: 46, y: 34, w: 388, h: 64 },
    draw: (p, lit) => (
      <>
        {defs(p)}
        <rect x="0" y="6" width="480" height="118" rx="4" fill="#0e0f11" stroke="#2a2c30" strokeWidth="2" />
        {[6, 450].map((x) => <rect key={x} x={x} y="14" width="24" height="102" rx="3" fill="#18191c" />)}
        {[6, 450].map((x) => Array.from({ length: 9 }, (_, i) => <rect key={`${x}${i}`} x={x + 5} y={20 + i * 10.5} width="14" height="4" rx="2" fill="#050506" />))}
        <rect x="36" y="12" width="408" height="106" rx="3" fill={`url(#${p}alu)`} stroke="#6f757d" />
        <rect x="36" y="16" width="408" height="10" fill="#1a1b1e" />
        {Array.from({ length: 10 }, (_, i) => <circle key={i} cx={60 + i * 10} cy="21" r="2.4" fill={lit ? (i < 7 ? '#ffb02e' : '#ff5a1f') : '#3a2a14'} />)}
        <rect x="36" y="104" width="408" height="10" fill="#1a1b1e" />
        <text x="240" y="112" textAnchor="middle" fontFamily="Consolas, monospace" fontWeight="800" fontSize="8" letterSpacing="4" fill="#ffb02e">ALIEN STUDIO · BASS</text>
      </>
    ),
  },
  // Sem amp: caixinha de linha direta
  none: {
    w: 300, h: 110, panel: { x: 16, y: 26, w: 268, h: 64 },
    draw: (p) => (
      <>
        {defs(p)}
        <rect x="0" y="10" width="300" height="100" rx="10" fill="#2b2d31" stroke="#45484e" strokeWidth="2" />
        <rect x="10" y="20" width="280" height="80" rx="6" fill="#1c1d20" />
        {[-6, 296].map((x) => <rect key={x} x={x} y="48" width="10" height="20" rx="2" fill="#555" />)}
      </>
    ),
  },
};

// ---------- Caixas ----------

const speaker = (cx: number, cy: number, r: number, alpha = 0.5) => (
  <g opacity={alpha}>
    <circle cx={cx} cy={cy} r={r} fill="#141414" />
    <circle cx={cx} cy={cy} r={r * 0.92} fill="#2e2e2e" />
    <circle cx={cx} cy={cy} r={r * 0.55} fill="#1d1d1d" />
    <circle cx={cx} cy={cy} r={r * 0.2} fill="#5a5a5a" />
  </g>
);

const casters = (w: number, h: number) => (
  <g fill="#1b1b1b" stroke="#444">
    <rect x={w * 0.14 - 7} y={h - 10} width="14" height="6" rx="2" /><circle cx={w * 0.14} cy={h - 3} r="4" />
    <rect x={w * 0.86 - 7} y={h - 10} width="14" height="6" rx="2" /><circle cx={w * 0.86} cy={h - 3} r="4" />
  </g>
);

const grid = (x: number, y: number, w: number, h: number, cols: number, rows: number, alpha: number) => {
  const r = Math.min(w / cols, h / rows) / 2 - 3;
  const out = [];
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) out.push(<g key={`${i}${j}`}>{speaker(x + (w / cols) * (i + 0.5), y + (h / rows) * (j + 0.5), r, alpha)}</g>);
  return out;
};

export const CAB_ART: Record<string, { w: number; h: number; draw: (p: string) => ReactNode }> = {
  // 1x12 aberta: combo pequeno com fresta no alto e tela clara
  '1x12': {
    w: 150, h: 150,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="150" height="150" rx="8" fill={`url(#${p}tolex)`} />
        <rect x="10" y="10" width="130" height="16" rx="2" fill="#0a0a0a" />
        <rect x="10" y="32" width="130" height="108" rx="4" fill={`url(#${p}wheat)`} />
        {speaker(75, 86, 46, 0.35)}
        {corners(150, 150, 14)}
      </>
    ),
  },
  // 2x12 combo: larga, tela escura, debrum claro
  '2x12': {
    w: 210, h: 140,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="210" height="140" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="8" y="8" width="194" height="124" rx="4" fill={`url(#${p}cloth)`} stroke="#c9c2b0" strokeWidth="2" />
        {grid(8, 8, 194, 124, 2, 1, 0.45)}
        {corners(210, 140, 14)}
      </>
    ),
  },
  // 4x12 fechada: topo inclinado (parte de cima recuada), alças laterais e cantoneiras
  '4x12': {
    w: 180, h: 168,
    draw: (p) => (
      <>
        {defs(p)}
        <polygon points="12,0 168,0 180,30 180,168 0,168 0,30" fill={`url(#${p}tolex)`} />
        <polygon points="18,6 162,6 172,32 8,32" fill={`url(#${p}cloth)`} opacity="0.75" />
        <rect x="8" y="34" width="164" height="126" rx="3" fill={`url(#${p}cloth)`} stroke="#0c0c0c" strokeWidth="1.5" />
        {grid(8, 8, 164, 152, 2, 2, 0.4)}
        <rect x="-4" y="78" width="6" height="30" rx="3" fill="#222" /><rect x="178" y="78" width="6" height="30" rx="3" fill="#222" />
        <g transform="translate(0 30)">{corners(180, 138, 14)}</g>
      </>
    ),
  },
  // 1x8 pequena: caixinha com alça de couro em cima
  '1x8': {
    w: 112, h: 118,
    draw: (p) => (
      <>
        {defs(p)}
        <path d="M30 18 q0 -14 14 -14 h24 q14 0 14 14" fill="none" stroke="#6b3d1e" strokeWidth="6" strokeLinecap="round" />
        <rect y="16" width="112" height="102" rx="10" fill="#26303a" />
        <rect x="8" y="24" width="96" height="86" rx="6" fill={`url(#${p}wheat)`} />
        {speaker(56, 67, 34, 0.35)}
      </>
    ),
  },
  // 4x10 de baixo: grade de metal perfurada, rodinhas
  '4x10b': {
    w: 168, h: 166,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="168" height="158" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="8" y="8" width="152" height="142" rx="4" fill={`url(#${p}perf)`} stroke="#0a0a0a" strokeWidth="1.5" />
        {grid(8, 8, 152, 142, 2, 2, 0.35)}
        {corners(168, 158, 14)}
        {casters(168, 166)}
      </>
    ),
  },
  // 8x10 de baixo: "geladeira" alta e estreita, alças grandes, rodinhas
  '8x10b': {
    w: 112, h: 172,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="112" height="164" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="7" y="7" width="98" height="150" rx="3" fill={`url(#${p}perf)`} stroke="#0a0a0a" strokeWidth="1.5" />
        {grid(7, 7, 98, 150, 2, 4, 0.3)}
        <rect x="-4" y="40" width="6" height="34" rx="3" fill="#222" /><rect x="110" y="40" width="6" height="34" rx="3" fill="#222" />
        {corners(112, 164, 12)}
        {casters(112, 172)}
      </>
    ),
  },
  // 1x10 tweed: combinho antigo de tela clara, painel no alto
  '1x10': {
    w: 120, h: 126,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="120" height="126" rx="8" fill={`url(#${p}wheat)`} stroke="#8a6a3a" strokeWidth="2" />
        <rect x="8" y="8" width="104" height="12" rx="2" fill="#2a1d10" />
        <rect x="8" y="26" width="104" height="92" rx="4" fill={`url(#${p}cloth)`} stroke="#c9b48a" strokeWidth="2" />
        {speaker(60, 72, 38, 0.4)}
      </>
    ),
  },
  // 1x12 fechada: cubo preto, tela escura, sem fresta
  '1x12c': {
    w: 150, h: 150,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="150" height="150" rx="8" fill={`url(#${p}tolex)`} />
        <rect x="10" y="10" width="130" height="130" rx="4" fill={`url(#${p}cloth)`} stroke="#0c0c0c" strokeWidth="1.5" />
        {speaker(75, 75, 52, 0.4)}
        {corners(150, 150, 14)}
      </>
    ),
  },
  // 2x10 combo: larga e baixa, tela clara, painel em cima
  '2x10': {
    w: 190, h: 126,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="190" height="126" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="8" y="8" width="174" height="14" rx="2" fill="#0a0a0a" />
        <rect x="8" y="28" width="174" height="90" rx="4" fill={`url(#${p}wheat)`} />
        {grid(8, 28, 174, 90, 2, 1, 0.35)}
        {corners(190, 126, 12)}
      </>
    ),
  },
  // 4x10 combo: alto, tela clara, painel em cima (o clássico de blues)
  '4x10': {
    w: 168, h: 182,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="168" height="182" rx="8" fill={`url(#${p}wheat)`} stroke="#8a6a3a" strokeWidth="2" />
        <rect x="8" y="8" width="152" height="14" rx="2" fill="#2a1d10" />
        <rect x="8" y="28" width="152" height="146" rx="4" fill={`url(#${p}cloth)`} stroke="#c9b48a" strokeWidth="2" />
        {grid(8, 28, 152, 146, 2, 2, 0.38)}
      </>
    ),
  },
  // 4x12 vintage: frente reta, tela clara e alças
  '4x12v': {
    w: 180, h: 168,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="180" height="168" rx="5" fill={`url(#${p}tolex)`} />
        <rect x="8" y="8" width="164" height="152" rx="3" fill={`url(#${p}wheat)`} stroke="#0c0c0c" strokeWidth="1.5" />
        {grid(8, 8, 164, 152, 2, 2, 0.35)}
        <rect x="-4" y="68" width="6" height="30" rx="3" fill="#222" /><rect x="178" y="68" width="6" height="30" rx="3" fill="#222" />
        {corners(180, 168, 14)}
      </>
    ),
  },
  // 1x15 de baixo: alta, um falante grande, rodinhas
  '1x15b': {
    w: 140, h: 172,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="140" height="164" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="8" y="8" width="124" height="148" rx="4" fill={`url(#${p}perf)`} stroke="#0a0a0a" strokeWidth="1.5" />
        {speaker(70, 82, 58, 0.35)}
        {corners(140, 164, 12)}
        {casters(140, 172)}
      </>
    ),
  },
  // 2x10 de baixo: caixinha em pé, dois falantes empilhados
  '2x10b': {
    w: 116, h: 160,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="116" height="160" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="7" y="7" width="102" height="146" rx="3" fill={`url(#${p}perf)`} stroke="#0a0a0a" strokeWidth="1.5" />
        {grid(7, 7, 102, 146, 1, 2, 0.35)}
        {corners(116, 160, 12)}
      </>
    ),
  },
  // 4x10 de baixo com tweeter: corneta no meio dos quatro falantes, rodinhas
  '4x10t': {
    w: 168, h: 166,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="168" height="158" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="8" y="8" width="152" height="142" rx="4" fill={`url(#${p}perf)`} stroke="#0a0a0a" strokeWidth="1.5" />
        {grid(8, 8, 152, 142, 2, 2, 0.35)}
        <rect x="70" y="65" width="28" height="28" rx="4" fill="#161616" stroke="#555" />
        <rect x="76" y="75" width="16" height="8" rx="2" fill="#3a3a3a" />
        {corners(168, 158, 14)}
        {casters(168, 166)}
      </>
    ),
  },
  // 1x12 de baixo compacta: cubinho baixo, tela de metal e um falante só
  '1x12b': {
    w: 136, h: 136,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="136" height="136" rx="8" fill={`url(#${p}tolex)`} />
        <rect x="8" y="8" width="120" height="120" rx="5" fill={`url(#${p}perf)`} stroke="#0a0a0a" strokeWidth="1.5" />
        {speaker(68, 68, 48, 0.35)}
        <rect x="56" y="120" width="24" height="4" rx="2" fill="#5fa0ff" opacity="0.7" />
        {corners(136, 136, 12)}
      </>
    ),
  },
  // 2x12 de baixo: caixa larga, dois falantes lado a lado, rodinhas
  '2x12b': {
    w: 196, h: 142,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="196" height="134" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="8" y="8" width="180" height="118" rx="4" fill={`url(#${p}perf)`} stroke="#0a0a0a" strokeWidth="1.5" />
        {grid(8, 8, 180, 118, 2, 1, 0.35)}
        {corners(196, 134, 14)}
        {casters(196, 142)}
      </>
    ),
  },
  // 2x15 de baixo: torre alta, dois falantes grandes empilhados, rodinhas
  '2x15b': {
    w: 140, h: 214,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="140" height="206" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="8" y="8" width="124" height="190" rx="4" fill={`url(#${p}perf)`} stroke="#0a0a0a" strokeWidth="1.5" />
        {speaker(70, 56, 46, 0.35)}
        {speaker(70, 150, 46, 0.35)}
        {corners(140, 206, 12)}
        {casters(140, 214)}
      </>
    ),
  },
  // 6x10 de baixo: "meia geladeira", seis falantes em 2x3, alças laterais e rodinhas
  '6x10b': {
    w: 124, h: 160,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="124" height="152" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="7" y="7" width="110" height="138" rx="3" fill={`url(#${p}perf)`} stroke="#0a0a0a" strokeWidth="1.5" />
        {grid(7, 7, 110, 138, 2, 3, 0.3)}
        <rect x="-4" y="44" width="6" height="30" rx="3" fill="#222" /><rect x="122" y="44" width="6" height="30" rx="3" fill="#222" />
        {corners(124, 152, 12)}
        {casters(124, 160)}
      </>
    ),
  },
  // IR do usuário: caixa genérica com etiqueta
  user: {
    w: 190, h: 140,
    draw: (p) => (
      <>
        {defs(p)}
        <rect width="190" height="140" rx="6" fill={`url(#${p}tolex)`} />
        <rect x="8" y="8" width="174" height="124" rx="4" fill={`url(#${p}cloth)`} />
        {grid(8, 8, 174, 124, 2, 1, 0.4)}
        {corners(190, 140, 14)}
      </>
    ),
  },
  // sem caixa: caixa direta (DI) com dois conectores
  none: {
    w: 110, h: 76,
    draw: () => (
      <>
        <rect y="6" width="110" height="70" rx="8" fill="#3a3d42" stroke="#5a5e65" strokeWidth="2" />
        <rect x="-4" y="30" width="10" height="16" rx="2" fill="#666" /><rect x="104" y="30" width="10" height="16" rx="2" fill="#666" />
        <text x="55" y="42" textAnchor="middle" fontFamily="Consolas, monospace" fontWeight="800" fontSize="18" fill="#e5e5e5">DI</text>
        <text x="55" y="60" textAnchor="middle" fontFamily="Consolas, monospace" fontWeight="700" fontSize="8" letterSpacing="1" fill="#aaa">{tr().rack.noCab}</text>
      </>
    ),
  },
};

/** Desenho SVG com prefixo único para os ids das texturas. */
export function ArtSvg({ w, h, draw, lit = false, className }: { w: number; h: number; draw: (p: string, lit: boolean) => ReactNode; lit?: boolean; className?: string }) {
  const p = useId().replace(/[^a-zA-Z0-9]/g, '');
  return (
    <svg className={className} width={w} height={h} viewBox={`-6 -2 ${w + 12} ${h + 4}`} style={{ width: w + 12, height: h + 4 }} aria-hidden="true">
      {draw(p, lit)}
    </svg>
  );
}
