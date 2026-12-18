// Editor dos marcadores de warp de um clipe de áudio da Session View: a forma de onda desenhada sobre a grade
// de tempos (como ela toca agora). Arrastar um marcador leva aquele ponto do áudio para outro tempo; duplo
// clique cria (no áudio) ou apaga (no marcador). Detectar põe marcadores nos transientes; Quantizar puxa todos
// para a grade. O som novo é renderizado em segundo plano (ver audio/warp.ts).
import { useEffect, useMemo, useRef, useState } from 'react';
import { engine } from '../audio/engine';
import { addMarker, markTransients, moveMarker, needsWarp, quantizeMarkers, removeMarker, timeAtBeat } from '../audio/warp';
import { useStore } from '../store';
import { Project, Region, barBeats, findRegion, regionLen } from '../types';
import { regionTempo } from '../audio/tempo';
import { parseTakeWarpKey, takeWhole, warpTake } from '../audio/takes';
import { useT } from '../i18n';
import { useRaf } from './ui';

const H = 200; // altura do desenho
const HANDLE = 14; // faixa de cima, onde ficam as alças dos marcadores
const GRIDS = [1, 0.5, 0.25];

/** Região que o editor mostra: um clipe, uma região da timeline ou um take inteiro (ver audio/takes.ts). */
function target(p: Project, id: string): Region | undefined {
  const tk = parseTakeWarpKey(id);
  return tk ? takeWhole(p, tk[0], tk[1]) : findRegion(p, id);
}

export function WarpEditor({ clipId, onClose }: { clipId: string; onClose: () => void }) {
  const project = useStore((s) => s.project);
  const clip = useMemo(() => target(project, clipId), [project, clipId]);
  const take = parseTakeWarpKey(clipId);
  /** grava a mudança: no take, os marcadores vão para todos os pedaços dele */
  const save = (r: Region, history = true) => {
    const s = useStore.getState();
    if (take && r.warp) s.update((p) => warpTake(p, take[0], take[1], r.warp!), history);
    else s.updateRegion(r.id, r, history);
  };
  const color = useStore((s) => s.project.tracks.find((t) => t.id === clip?.trackId)?.color ?? '#7aa2ff');
  const t = useT();
  const canvas = useRef<HTMLCanvasElement>(null);

  const [grid, setGrid] = useState(0.25);
  const [hover, setHover] = useState<number | null>(null);
  const [width, setWidth] = useState(900);
  /** escala travada durante o arrasto (mexer no último marcador muda o tamanho do clipe) */
  const [lockedLen, setLockedLen] = useState<number | null>(null);
  // o áudio com marcadores é renderizado no andamento da região (com mudanças de BPM, o do lugar dela)
  const bpm = clip ? regionTempo(project, clip) : project.bpm;
  const bb = barBeats(project);
  const markers = clip?.warp?.markers;
  const len = markers ? markers[markers.length - 1].beat : 0;
  const viewLen = lockedLen ?? Math.max(bb, Math.ceil(len / bb) * bb + bb);
  const ppb = width / viewLen;
  const orig = clip?.warp ? engine.buffers.get(clip.warp.src) : undefined;

  useEffect(() => {
    const el = canvas.current?.parentElement;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(300, el.clientWidth)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // teclas: Esc fecha; Delete apaga o marcador sob o mouse (e nunca chega ao atalho global, que apagaria o clipe)
  const hoverRef = useRef<number | null>(null);
  hoverRef.current = hover;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        onClose();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.stopImmediatePropagation();
        e.preventDefault();
        const c = target(useStore.getState().project, clipId);
        const i = hoverRef.current;
        if (c && i !== null) save(removeMarker(c, i, regionTempo(useStore.getState().project, c)));
      }
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  }, [onClose, clipId]);

  // forma de onda: cada coluna de pixels mostra o pedaço do original que toca naquele trecho de tempos
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !markers || !orig) return;
    const dpr = window.devicePixelRatio || 1;
    cv.width = width * dpr;
    cv.height = H * dpr;
    const g = cv.getContext('2d')!;
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, width, H);
    // grade: compassos, tempos e a subdivisão escolhida
    for (let b = 0; b <= viewLen + 1e-9; b += grid) {
      const x = Math.round(b * ppb) + 0.5;
      const bar = Math.abs(b / bb - Math.round(b / bb)) < 1e-6;
      const beat = Math.abs(b - Math.round(b)) < 1e-6;
      g.strokeStyle = bar ? 'rgba(255,255,255,0.28)' : beat ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.05)';
      g.beginPath();
      g.moveTo(x, HANDLE);
      g.lineTo(x, H);
      g.stroke();
      if (bar) {
        g.fillStyle = 'rgba(255,255,255,0.5)';
        g.font = '10px monospace';
        g.fillText(String(Math.round(b / bb) + 1), x + 3, HANDLE + 11);
      }
    }
    // fora do clipe (depois do último marcador)
    g.fillStyle = 'rgba(0,0,0,0.35)';
    g.fillRect(len * ppb, HANDLE, width - len * ppb, H - HANDLE);
    const ch = orig.getChannelData(0);
    const sr = orig.sampleRate;
    const mid = HANDLE + (H - HANDLE) / 2, amp = (H - HANDLE) / 2 - 4;
    g.fillStyle = color;
    for (let x = 0; x < Math.min(width, len * ppb); x++) {
      const s0 = Math.max(0, Math.floor(timeAtBeat(markers, x / ppb) * sr));
      const s1 = Math.min(ch.length, Math.max(s0 + 1, Math.floor(timeAtBeat(markers, (x + 1) / ppb) * sr)));
      let lo = 0, hi = 0;
      const step = Math.max(1, Math.floor((s1 - s0) / 400)); // colunas largas: amostra uma parte
      for (let i = s0; i < s1; i += step) {
        const v = ch[i];
        if (v < lo) lo = v;
        if (v > hi) hi = v;
      }
      g.fillRect(x, mid - hi * amp, 1, Math.max(1, (hi - lo) * amp));
    }
    // marcadores
    markers.forEach((m, i) => {
      const x = Math.round(m.beat * ppb) + 0.5;
      const edge = i === 0 || i === markers.length - 1;
      g.strokeStyle = i === hover ? '#ffffff' : edge ? 'rgba(255,214,90,0.6)' : '#ffd65a';
      g.lineWidth = i === hover ? 2 : 1;
      g.beginPath();
      g.moveTo(x, HANDLE);
      g.lineTo(x, H);
      g.stroke();
      g.lineWidth = 1;
      g.fillStyle = g.strokeStyle;
      g.beginPath();
      g.moveTo(x - 6, 0);
      g.lineTo(x + 6, 0);
      g.lineTo(x, HANDLE - 1);
      g.closePath();
      g.fill();
    });
  }, [markers, orig, width, ppb, viewLen, len, grid, bb, color, hover]);

  // cursor de reprodução do clipe
  const playhead = useRef<HTMLDivElement>(null);
  useRaf(() => {
    const el = playhead.current;
    if (!el) return;
    // clipe: posição na volta; região da timeline: cursor da música dentro dela
    const r = target(useStore.getState().project, clipId);
    let b: number | null = null;
    if (r?.slot !== undefined) b = engine.clipBeat(clipId);
    else if (r && useStore.getState().playing) {
      const x = engine.getBeat() - r.start;
      b = x >= 0 && x < regionLen(r, useStore.getState().project) ? x : null;
    }
    el.style.display = b === null ? 'none' : 'block';
    if (b !== null) el.style.transform = `translateX(${b * ppb}px)`;
  });

  if (!clip?.warp || !markers) return null;
  const st = useStore.getState();
  const put = save;
  const live = () => target(useStore.getState().project, clipId);
  const beatOf = (e: { clientX: number }) => (e.clientX - canvas.current!.getBoundingClientRect().left) / ppb;
  const near = (e: { clientX: number }) => {
    const x = e.clientX - canvas.current!.getBoundingClientRect().left;
    let best = -1, d = 7;
    markers.forEach((m, i) => {
      const dx = Math.abs(m.beat * ppb - x);
      // no take o fim fica preso (os pedaços têm lugar e tamanho fixos na timeline)
      if (i > 0 && !(take && i === markers.length - 1) && dx < d) [best, d] = [i, dx];
    });
    return best;
  };
  const snap = (b: number, e: { altKey: boolean; shiftKey: boolean }) => (e.altKey || e.shiftKey ? b : Math.round(b / grid) * grid);

  const down = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0) return;
    const i = near(e);
    if (i < 0) return;
    e.preventDefault();
    st.snapshot(); // o arrasto inteiro é uma etapa de desfazer
    setLockedLen(viewLen);
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const c = live();
      if (c) put(moveMarker(c, i, snap(beatOf(ev), ev), bpm), false);
    };
    const up = () => {
      setLockedLen(null);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  const dbl = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const i = near(e);
    if (i > 0) put(removeMarker(clip, i, bpm));
    else put(addMarker(clip, beatOf(e), bpm));
  };

  const busy = needsWarp(clip, bpm);
  return (
    <div className="modal-back" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal warp-modal" role="dialog" aria-label={t.warp.title}>
        <div className="modal-head">
          <h3>
            {t.warp.title} · {clip.name}
          </h3>
          <button className="modal-x" title={t.modal.close} onClick={onClose}>
            ✕
          </button>
        </div>
        <div className="warp-tools">
          <button title={t.warp.detectTitle} disabled={!orig} onClick={() => orig && put(markTransients(clip, orig, bpm))}>
            {t.warp.detect}
          </button>
          <span className="warp-sep" />
          <span>{t.warp.grid}</span>
          {GRIDS.map((g) => (
            <button key={g} className={g === grid ? 'on' : ''} onClick={() => setGrid(g)}>
              {t.warp.gridName(g)}
            </button>
          ))}
          <button title={t.warp.quantizeTitle} onClick={() => put(quantizeMarkers(clip, grid, bpm, { at: clip.slot !== undefined ? 0 : clip.start - ((clip.offset ?? 0) * bpm) / 60, lockEnd: !!take }))}>
            {t.warp.quantize}
          </button>
          <span className="warp-sep" />
          <button
            title={t.warp.resetTitle}
            disabled={markers.length <= 2}
            onClick={() => put({ ...clip, ...{ warp: { ...clip.warp!, markers: [markers[0], markers[markers.length - 1]] } } })}
          >
            {t.warp.reset}
          </button>
          <span className="warp-status">{busy ? t.warp.rendering : t.warp.markers(markers.length)}</span>
        </div>
        <div className="warp-canvas">
          <canvas
            ref={canvas}
            style={{ width, height: H, cursor: hover !== null ? 'ew-resize' : 'crosshair' }}
            onPointerDown={down}
            onPointerMove={(e) => {
              const i = near(e);
              setHover(i < 0 ? null : i);
            }}
            onPointerLeave={() => setHover(null)}
            onDoubleClick={dbl}
            onContextMenu={(e) => {
              e.preventDefault();
              const i = near(e);
              if (i > 0) put(removeMarker(clip, i, bpm));
            }}
          />
          <div className="warp-playhead" ref={playhead} />
        </div>
        <p className="warp-hint">{t.warp.hint}</p>
      </div>
    </div>
  );
}
