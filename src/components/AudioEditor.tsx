import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { engine } from '../audio/engine';
import { pref, savePref, useStore } from '../store';
import { AUDIO_GRIDS, detectOnsets, quantizeAudioRegion } from '../audio/quantizeAudio';
import { addMarker, beatAtTime, clearWarp, markTransients, moveMarker, needsWarp, quantizeMarkers, rebaseWarp, removeMarker, timeAtBeat } from '../audio/warp';
import { openTakeWarp, takeWhole, unwarpTake, warpTake } from '../audio/takes';
import { Region, barBeats, beatAt as beatOfSec, bpmAt, regionGainAt, regionLen, secAt as secOfBeat, secBetween } from '../types';
import { regionTempo } from '../audio/tempo';
import { gainDb } from './Timeline';
import { Slider, useRaf } from './ui';
import { shortcut } from '../platform';
import { tr, useT } from '../i18n';

const RULER_H = 20;
const HANDLE = 10; // alça de fade (px)
const EDGE = 5; // distância (px) para agarrar a borda de uma região
const MK_H = 12; // alça dos marcadores de warp (px, embaixo da forma de onda)
const MAX_PPS = 40000; // pixels por segundo no zoom máximo (amostras individuais visíveis)
const MAX_WIDTH = 30_000_000; // limite de largura de elemento do navegador
const STEPS = [0.001, 0.002, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300];

function fmt(sec: number, step: number) {
  const m = Math.floor(sec / 60);
  const s = sec - m * 60;
  const dec = step < 0.01 ? 3 : step < 0.1 ? 2 : step < 1 ? 1 : 0;
  return `${m}:${s.toFixed(dec).padStart(dec ? 3 + dec : 2, '0')}`;
}

const fmtLen = (sec: number) => (sec >= 1 ? `${tr().num(sec, 2)} s` : `${Math.round(sec * 1000)} ms`);

/** Editor de forma de onda com zoom profundo, para cortar regiões de áudio com precisão. */
export function AudioEditor() {
  const region = useStore((s) => s.project.regions.find((r) => r.id === s.audioEditId && r.bufferId));
  const track = useStore((s) => s.project.tracks.find((t) => t.id === region?.trackId));
  const regions = useStore((s) => s.project.regions);
  const bpm = useStore((s) => s.project.bpm);
  const tempoChanges = useStore((s) => s.project.tempoChanges);
  const st = useStore.getState();
  const T = useT();

  const scroll = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const head = useRef<HTMLDivElement>(null);
  const [pps, setPps] = useState(200);
  const [vzoom, setVzoom] = useState(1);
  const sel = useStore((s) => s.audioSel);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const anchor = useRef<{ sec: number; x: number } | null>(null);

  // marcadores de warp na própria forma de onda (região selecionada; num pedaço de take, os do take inteiro)
  const [warpMode, setWarpMode] = useState(false);
  const [hoverMk, setHoverMk] = useState<number | null>(null);
  const showWarp = warpMode && !!region?.warp;

  // quantização: grade, força e sensibilidade (lembradas entre sessões)
  const [qGrid, setQGrid] = useState(() => +(pref('mm.aqGrid') ?? 0.25) || 0.25);
  const [qStrength, setQStrength] = useState(() => +(pref('mm.aqStrength') ?? 1) || 1);
  const [qSens, setQSens] = useState(() => +(pref('mm.aqSens') ?? 0.5));
  /** ataques da região aberta (segundos a partir do começo dela), mostrados como marcas amarelas */
  const onsets = useMemo(() => {
    const buf = region?.bufferId && engine.buffers.get(region.bufferId);
    return buf ? detectOnsets(buf, region.offset ?? 0, region.duration ?? 0, qSens) : [];
  }, [region?.bufferId, region?.offset, region?.duration, qSens]);

  // eixo em segundos da música: tempo da música ↔ segundo pelo mapa de tempo (com as mudanças de BPM)
  const tempo = useMemo(() => ({ bpm, tempoChanges }), [bpm, tempoChanges]);
  const sOf = useCallback((b: number) => secOfBeat(tempo, b), [tempo]);
  const bOf = useCallback((sec: number) => beatOfSec(tempo, sec), [tempo]);
  /** segundos por tempo dentro do áudio com marcadores (renderizado no andamento da região) */
  const wspbOf = useCallback((r: Region) => 60 / regionTempo(tempo, r), [tempo]);
  const trackRegions = regions.filter((r) => r.trackId === track?.id && r.bufferId);
  const endSec = trackRegions.reduce((m, r) => Math.max(m, sOf(r.start) + (r.duration ?? 0)), 0);
  const totalSec = Math.max(endSec + 2, 4);
  const maxPps = Math.min(MAX_PPS, MAX_WIDTH / totalSec);
  const minPps = Math.max(0.5, size.w / totalSec);

  // tamanho visível do editor
  useEffect(() => {
    const sc = scroll.current;
    if (!sc) return;
    const ro = new ResizeObserver(() => setSize({ w: sc.clientWidth, h: sc.clientHeight }));
    ro.observe(sc);
    return () => ro.disconnect();
  }, [region?.id]);

  /** Muda o zoom mantendo fixo o instante que está sob a posição x (px a partir da borda esquerda). */
  const applyZoom = useCallback(
    (next: number, sec: number, x: number) => {
      const sc = scroll.current;
      if (!sc) return;
      const z = Math.min(maxPps, Math.max(minPps, next));
      if (z === pps) sc.scrollLeft = Math.max(0, sec * pps - x);
      else {
        anchor.current = { sec, x };
        setPps(z);
      }
    },
    [pps, maxPps, minPps],
  );
  const zoomTo = useCallback(
    (next: number, x?: number) => {
      const sc = scroll.current;
      if (!sc) return;
      const px = x ?? sc.clientWidth / 2;
      applyZoom(next, (sc.scrollLeft + px) / pps, px);
    },
    [pps, applyZoom],
  );

  useLayoutEffect(() => {
    const sc = scroll.current;
    const a = anchor.current;
    if (!sc || !a) return;
    anchor.current = null;
    sc.scrollLeft = Math.max(0, a.sec * pps - a.x);
  }, [pps]);

  /** Enquadra a região inteira na tela. */
  const fit = useCallback(() => {
    const sc = scroll.current;
    const r = useStore.getState().project.regions.find((x) => x.id === useStore.getState().audioEditId);
    if (!sc || !r || !sc.clientWidth) return;
    const dur = Math.max(0.05, r.duration ?? 0);
    const start = sOf(r.start);
    applyZoom((sc.clientWidth * 0.92) / dur, Math.max(0, start - dur * 0.04), 0);
  }, [sOf, applyZoom]);

  // ao trocar de região (ou abrir o editor), enquadra a região
  const fitted = useRef<string | null>(null);
  useEffect(() => {
    if (!region || !size.w || fitted.current === region.id) return;
    fitted.current = region.id;
    fit();
  }, [region, size.w, fit]);

  // roda do mouse = zoom no ponto do mouse; Shift + roda (ou rolagem lateral) = andar no tempo
  useEffect(() => {
    const sc = scroll.current;
    if (!sc) return;
    const wheel = (e: WheelEvent) => {
      if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
        if (e.shiftKey && !e.deltaX) {
          e.preventDefault();
          sc.scrollLeft += e.deltaY;
        }
        return;
      }
      e.preventDefault();
      zoomTo(pps * Math.pow(1.0018, -e.deltaY), e.clientX - sc.getBoundingClientRect().left);
    };
    sc.addEventListener('wheel', wheel, { passive: false });
    return () => sc.removeEventListener('wheel', wheel);
  }, [zoomTo, pps]);

  // ---------- desenho ----------
  const draw = useCallback(() => {
    const cv = canvas.current;
    const sc = scroll.current;
    if (!cv || !sc || !track || !size.w || !size.h) return;
    const dpr = window.devicePixelRatio || 1;
    const W = Math.round(size.w * dpr);
    const H = Math.round(size.h * dpr);
    if (cv.width !== W) cv.width = W;
    if (cv.height !== H) cv.height = H;
    cv.style.width = `${size.w}px`;
    cv.style.height = `${size.h}px`;
    const g = cv.getContext('2d')!;
    const dpps = pps * dpr; // pixels de tela por segundo
    const view0 = sc.scrollLeft / pps; // segundo na borda esquerda
    const xOf = (sec: number) => (sec - view0) * dpps;
    const top = RULER_H * dpr;
    const mid = top + (H - top) / 2;
    const amp = ((H - top) / 2 - 4 * dpr) * vzoom;

    g.fillStyle = '#25282c';
    g.fillRect(0, 0, W, H);

    // grade de tempos e compassos
    const beatPx = (60 / bpmAt(tempo, bOf(view0))) * dpps;
    if (beatPx >= 6) {
      const b0 = Math.floor(bOf(view0));
      const b1 = Math.ceil(bOf(view0 + W / dpps));
      for (let b = b0; b <= b1; b++) {
        const bb = barBeats(useStore.getState().project);
        g.fillStyle = Math.abs(b / bb - Math.round(b / bb)) < 1e-6 ? '#4b4f56' : '#34373c';
        g.fillRect(Math.round(xOf(sOf(b))), top, 1, H - top);
      }
    }

    // regiões da trilha
    const selId = useStore.getState().audioEditId;
    for (const r of trackRegions) {
      const buf = engine.buffers.get(r.bufferId!);
      if (!buf) continue;
      const rs = sOf(r.start);
      const dur = r.duration ?? 0;
      const x0 = Math.max(0, Math.floor(xOf(rs)));
      const x1 = Math.min(W, Math.ceil(xOf(rs + dur)));
      if (x1 <= 0 || x0 >= W) continue;
      const sel = r.id === selId;
      g.globalAlpha = sel ? 0.32 : 0.14;
      g.fillStyle = track.color;
      g.fillRect(x0, top, x1 - x0, H - top);
      g.globalAlpha = 1;

      const off = r.offset ?? 0;
      // com marcadores de warp, desenha o original passando pelos marcadores: a onda muda na hora ao arrastar
      // (o áudio renderizado fica pronto depois). O tempo 0 dos marcadores está em rs - off.
      const m = r.warp?.markers;
      const orig = r.warp && engine.buffers.get(r.warp.src);
      const src = m && orig ? orig : buf;
      const data = src.getChannelData(0);
      const sr = src.sampleRate;
      const origin = rs - off;
      /** posição (fracionária) da amostra que toca no segundo `sec` da música */
      const wspb = wspbOf(r);
      const sampleAt = m && orig ? (sec: number) => timeAtBeat(m, (sec - origin) / wspb) * sr : (sec: number) => (sec - rs + off) * sr;
      /** segundo da música em que toca a amostra `i` */
      const secOf = m && orig ? (i: number) => origin + beatAtTime(m, i / sr) * wspb : (i: number) => rs + (i / sr - off);
      const first = Math.max(0, Math.floor(sampleAt(rs)));
      const last = Math.min(data.length, Math.floor(sampleAt(rs + dur)));
      g.fillStyle = sel ? '#eef1f6' : '#9aa1ae';
      g.strokeStyle = g.fillStyle;
      const per = sr / dpps; // amostras por pixel

      if (per >= 1) {
        const stride = Math.max(1, Math.floor(per / 3000));
        for (let x = x0; x < x1; x++) {
          const a = Math.max(first, Math.floor(sampleAt(view0 + x / dpps)));
          const b = Math.min(last, Math.floor(sampleAt(view0 + (x + 1) / dpps)));
          let lo = 0, hi = 0;
          for (let i = a; i < b; i += stride) {
            const v = data[i];
            if (v < lo) lo = v;
            if (v > hi) hi = v;
          }
          // mostra o som como vai tocar: com o volume e os fades da região
          const env = regionGainAt(r, view0 + (x + 0.5) / dpps - rs);
          const yHi = mid - Math.min(1, hi * env * vzoom) * (amp / vzoom);
          const yLo = mid - Math.max(-1, lo * env * vzoom) * (amp / vzoom);
          g.fillRect(x, yHi, 1, Math.max(1, yLo - yHi));
        }
      } else {
        // zoom além de 1 amostra por pixel: liga as amostras com linhas (e marca cada uma quando há espaço)
        const a = Math.max(first, Math.floor(sampleAt(view0 + x0 / dpps)) - 1);
        const b = Math.min(last - 1, Math.ceil(sampleAt(view0 + x1 / dpps)) + 1);
        const xs = (i: number) => xOf(secOf(i));
        const ys = (i: number) =>
          mid - Math.max(-1, Math.min(1, data[i] * regionGainAt(r, secOf(i) - rs) * vzoom)) * (amp / vzoom);
        g.lineWidth = Math.max(1, dpr);
        g.beginPath();
        for (let i = a; i <= b; i++) (i === a ? g.moveTo : g.lineTo).call(g, xs(i), ys(i));
        g.stroke();
        if (1 / per >= 8) for (let i = a; i <= b; i++) g.fillRect(xs(i) - 1.5 * dpr, ys(i) - 1.5 * dpr, 3 * dpr, 3 * dpr);
      }

      // ataques detectados (o que a quantização vai puxar para a grade); com os marcadores à vista, só eles
      if (sel && !showWarp) {
        g.fillStyle = 'rgba(255, 207, 63, 0.85)';
        for (const t of onsets) {
          const x = Math.round(xOf(rs + t));
          if (x < x0 - 1 || x > x1) continue;
          g.fillRect(x, top, Math.max(1, dpr), 7 * dpr);
          g.fillRect(x, H - 7 * dpr, Math.max(1, dpr), 7 * dpr);
        }
      }

      // bordas e nome
      g.fillStyle = sel ? track.color : '#6a6f77';
      g.fillRect(Math.round(xOf(rs)), top, Math.max(1, dpr * (sel ? 2 : 1)), H - top);
      g.fillRect(Math.round(xOf(rs + dur)) - 1, top, Math.max(1, dpr * (sel ? 2 : 1)), H - top);
      g.fillStyle = '#d7dbe3';
      g.font = `${11 * dpr}px system-ui, sans-serif`;
      g.fillText(r.name, Math.max(x0, 0) + 6 * dpr, top + 26 * dpr);

      // curvas de fade e alças (quadrados no alto, arrastáveis)
      const fi = r.fadeIn ?? 0;
      const fo = r.fadeOut ?? 0;
      g.strokeStyle = 'rgba(255,255,255,0.8)';
      g.lineWidth = dpr;
      g.beginPath();
      if (fi > 0) {
        g.moveTo(xOf(rs), H);
        g.lineTo(xOf(rs + fi), top);
      }
      if (fo > 0) {
        g.moveTo(xOf(rs + dur - fo), top);
        g.lineTo(xOf(rs + dur), H);
      }
      g.stroke();
      const hs = HANDLE * dpr;
      g.fillStyle = '#fff';
      g.fillRect(xOf(rs + fi), top + dpr, hs, hs);
      g.fillRect(xOf(rs + dur - fo) - hs, top + dpr, hs, hs);
    }

    // linha do zero
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(0, Math.round(mid), W, 1);

    // marcadores de warp da região selecionada: linha amarela e alça embaixo (o primeiro fica preso no começo)
    const wr = showWarp ? trackRegions.find((r) => r.id === selId) : undefined;
    if (wr?.warp) {
      const origin = sOf(wr.start) - (wr.offset ?? 0);
      const wspb = wspbOf(wr);
      const ms = wr.warp.markers;
      const ht = MK_H * dpr;
      ms.forEach((mk, i) => {
        const x = Math.round(xOf(origin + mk.beat * wspb)) + 0.5;
        if (x < -10 || x > W + 10) return;
        const fixed = i === 0 || (wr.take !== undefined && i === ms.length - 1);
        g.strokeStyle = i === hoverMk ? '#ffffff' : fixed ? 'rgba(255,214,90,0.5)' : '#ffd65a';
        g.lineWidth = (i === hoverMk ? 2 : 1) * dpr;
        g.beginPath();
        g.moveTo(x, top);
        g.lineTo(x, H - ht);
        g.stroke();
        g.fillStyle = g.strokeStyle;
        g.beginPath();
        g.moveTo(x - 6 * dpr, H);
        g.lineTo(x + 6 * dpr, H);
        g.lineTo(x, H - ht);
        g.closePath();
        g.fill();
      });
      g.lineWidth = dpr;
    }

    // trecho selecionado
    if (sel && sel.trackId === track.id) {
      const a = xOf(sOf(sel.start));
      const b = xOf(sOf(sel.end));
      g.fillStyle = 'rgba(0,212,85,0.18)';
      g.fillRect(a, top, b - a, H - top);
      g.fillStyle = 'rgba(0,212,85,0.9)';
      g.fillRect(Math.round(a), top, dpr, H - top);
      g.fillRect(Math.round(b), top, dpr, H - top);
    }

    // régua em segundos
    g.fillStyle = '#33363b';
    g.fillRect(0, 0, W, top);
    g.fillStyle = '#4a4e55';
    g.fillRect(0, top - 1, W, 1);
    const step = STEPS.find((s) => s * pps >= 80) ?? 600;
    g.fillStyle = '#a7aaa6';
    g.font = `${10 * dpr}px system-ui, sans-serif`;
    for (let t = Math.floor(view0 / step) * step; t <= view0 + W / dpps; t += step) {
      const x = Math.round(xOf(t));
      g.fillRect(x, top - 7 * dpr, 1, 7 * dpr);
      g.fillText(fmt(t + 1e-9, step), x + 3 * dpr, 13 * dpr);
      for (let k = 1; k < 5; k++) g.fillRect(Math.round(xOf(t + (k * step) / 5)), top - 3 * dpr, 1, 3 * dpr);
    }
  }, [track, trackRegions, pps, vzoom, sOf, bOf, wspbOf, tempo, size, sel, onsets, showWarp, hoverMk]);

  useEffect(() => draw());
  useEffect(() => {
    const sc = scroll.current;
    if (!sc) return;
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(draw);
    };
    sc.addEventListener('scroll', on);
    return () => {
      sc.removeEventListener('scroll', on);
      cancelAnimationFrame(raf);
    };
  }, [draw]);

  // ---------- marcadores de warp ----------
  /** Região aberta no editor (a da loja, sempre atual). */
  const liveRegion = () => {
    const s = useStore.getState();
    return s.project.regions.find((x) => x.id === s.audioEditId);
  };
  /** O que os marcadores editam: a região aberta ou, num pedaço de take, o take inteiro. */
  const warpBase = (): Region | undefined => {
    const r = liveRegion();
    if (!r?.warp) return undefined;
    return r.take !== undefined ? takeWhole(useStore.getState().project, r.trackId, r.take) : r;
  };
  const saveWarp = (next: Region | undefined, history = true) => {
    const r = liveRegion();
    if (!r || !next?.warp) return;
    const n = r.take;
    if (n !== undefined) st.update((p) => warpTake(p, r.trackId, n, next.warp!), history);
    else st.updateRegion(r.id, next, history);
  };
  /** Segundo da música onde fica o tempo 0 dos marcadores. */
  const warpOrigin = (r: Region) => sOf(r.start) - (r.offset ?? 0);
  const secAtX = (clientX: number) => {
    const sc = scroll.current!;
    return (clientX - sc.getBoundingClientRect().left + sc.scrollLeft) / pps;
  };

  /** Marcador sob o mouse (-1: nenhum). Na alça de baixo pega qualquer um; no meio da onda, só os de dentro. */
  const markerAt = (clientX: number, clientY: number): number => {
    const r = liveRegion();
    if (!showWarp || !r?.warp) return -1;
    const sc = scroll.current!;
    const my = clientY - sc.getBoundingClientRect().top;
    if (my < RULER_H) return -1;
    const inStrip = my >= sc.clientHeight - MK_H - 4;
    const ms = r.warp.markers;
    const mx = secAtX(clientX) * pps;
    let best = -1;
    let d = inStrip ? 8 : 4;
    ms.forEach((mk, i) => {
      if (i === 0 || (r.take !== undefined && i === ms.length - 1)) return; // presos
      if (!inStrip && i === ms.length - 1) return; // fora da alça, a ponta é a borda da região (aparar)
      const dx = Math.abs((warpOrigin(r) + mk.beat * wspbOf(r)) * pps - mx);
      if (dx < d) [best, d] = [i, dx];
    });
    return best;
  };

  /** Arrasta o marcador `i`: gruda na grade da música (Alt/Shift: livre). O arrasto inteiro é um desfazer. */
  const dragMarker = (i: number) => {
    const r = liveRegion()!;
    const origin = warpOrigin(r); // segundo da música do marcador 0
    const wspb = wspbOf(r);
    const wbpm = regionTempo(tempo, r);
    let snapped = false;
    const move = (ev: PointerEvent) => {
      const song = bOf(secAtX(ev.clientX));
      const snappedBeat = ev.altKey || ev.shiftKey ? song : Math.round(song / qGrid) * qGrid;
      const beat = (sOf(snappedBeat) - origin) / wspb;
      const base = warpBase();
      if (!base) return;
      if (!snapped) {
        st.snapshot();
        snapped = true;
      }
      saveWarp(moveMarker(base, i, beat, wbpm), false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true });
  };

  /** Duplo clique: no marcador, apaga; dentro da região, cria um (prende o ponto do áudio que toca ali). */
  const dblWarp = (e: React.MouseEvent) => {
    const r = liveRegion();
    const base = warpBase();
    if (!showWarp || !r || !base) return;
    const i = markerAt(e.clientX, e.clientY);
    const wbpm = regionTempo(tempo, r);
    if (i > 0) return saveWarp(removeMarker(base, i, wbpm));
    const sec = secAtX(e.clientX);
    if (sec <= sOf(r.start) || sec >= sOf(r.start) + (r.duration ?? 0)) return;
    saveWarp(addMarker(base, (sec - warpOrigin(r)) / wspbOf(r), wbpm));
  };

  // Delete com o mouse sobre um marcador apaga o marcador (e não chega ao atalho global, que apagaria a região)
  const hoverRef = useRef<number | null>(null);
  hoverRef.current = showWarp ? hoverMk : null;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const i = hoverRef.current;
      if ((e.key !== 'Delete' && e.key !== 'Backspace') || i === null) return;
      if ((e.target as HTMLElement | null)?.closest?.('input, textarea, select')) return;
      e.stopImmediatePropagation();
      e.preventDefault();
      const base = warpBase();
      if (base) saveWarp(removeMarker(base, i, regionTempo(tempo, base)));
      setHoverMk(null);
    };
    window.addEventListener('keydown', key, true);
    return () => window.removeEventListener('keydown', key, true);
  });

  // cursor de reprodução; acompanha a música quando sai da tela
  useRaf(() => {
    const sc = scroll.current;
    if (!sc || !head.current) return;
    const x = sOf(engine.getBeat()) * pps;
    if (useStore.getState().playing && (x > sc.scrollLeft + sc.clientWidth - 20 || x < sc.scrollLeft)) {
      sc.scrollLeft = Math.max(0, x - 40);
    }
    const vx = x - sc.scrollLeft;
    head.current.style.display = vx >= 0 && vx <= sc.clientWidth ? 'block' : 'none';
    head.current.style.transform = `translateX(${vx}px)`;
  });

  type Grab = { r: Region; part: 'fadeIn' | 'fadeOut' | 'start' | 'end' };

  /** O que está sob o mouse: alça de fade (no alto da região) ou borda da região. */
  const grabAt = (clientX: number, clientY: number): Grab | null => {
    const sc = scroll.current!;
    const rect = sc.getBoundingClientRect();
    const mx = clientX - rect.left;
    const my = clientY - rect.top;
    const px = (sec: number) => sec * pps - sc.scrollLeft;
    const inHandleRow = my >= RULER_H && my <= RULER_H + HANDLE + 4;
    // a região selecionada tem prioridade quando duas bordas se encostam
    const sel = useStore.getState().audioEditId;
    const list = [...trackRegions].sort((a, b) => (a.id === sel ? -1 : b.id === sel ? 1 : 0));
    for (const r of list) {
      const rs = sOf(r.start);
      const d = r.duration ?? 0;
      if (inHandleRow) {
        const a = px(rs + (r.fadeIn ?? 0));
        if (mx >= a - 2 && mx <= a + HANDLE + 2) return { r, part: 'fadeIn' };
        const b = px(rs + d - (r.fadeOut ?? 0));
        if (mx >= b - HANDLE - 2 && mx <= b + 2) return { r, part: 'fadeOut' };
      }
    }
    if (my < RULER_H) return null;
    for (const r of list) {
      const rs = sOf(r.start);
      if (Math.abs(mx - px(rs)) <= EDGE) return { r, part: 'start' };
      if (Math.abs(mx - px(rs + (r.duration ?? 0))) <= EDGE) return { r, part: 'end' };
    }
    return null;
  };

  /** Arrasta alça de fade ou borda (corte), sem grade: precisão de amostra conforme o zoom. */
  const dragGrab = (e: React.PointerEvent, { r, part }: Grab) => {
    st.set({ audioEditId: r.id, selectedRegionId: r.id, selectedTrackId: r.trackId });
    fitted.current = r.id;
    const x0 = e.clientX;
    const rs = sOf(r.start);
    const off = r.offset ?? 0;
    const d = r.duration ?? 0;
    const bufDur = engine.buffers.get(r.bufferId!)?.duration ?? d + off;
    const MIN = 0.01;
    let snapped = false;
    const move = (ev: PointerEvent) => {
      const dx = (ev.clientX - x0) / pps;
      let patch: Partial<Region>;
      if (part === 'fadeIn') patch = { fadeIn: Math.max(0, (r.fadeIn ?? 0) + dx) };
      else if (part === 'fadeOut') patch = { fadeOut: Math.max(0, (r.fadeOut ?? 0) - dx) };
      else if (part === 'end') patch = { duration: Math.min(bufDur - off, Math.max(MIN, d + dx)) };
      else {
        // o início não pode passar do começo do áudio gravado nem do zero da música
        const shift = Math.min(d - MIN, Math.max(-off, -rs, dx));
        patch = { start: bOf(rs + shift), offset: off + shift, duration: d - shift };
      }
      if (!snapped) {
        st.snapshot();
        snapped = true;
      }
      st.updateRegion(r.id, patch, false);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', () => window.removeEventListener('pointermove', move), { once: true });
  };

  /**
   * Clique posiciona o cursor exatamente (sem grade) e seleciona a região clicada.
   * Na forma de onda, clicar e arrastar seleciona um trecho (apagado com Delete); na régua, arrastar move o cursor.
   */
  const press = (e: React.PointerEvent) => {
    if (e.button !== 0 || !track) return;
    const mk = markerAt(e.clientX, e.clientY);
    if (mk > 0) return dragMarker(mk);
    const grab = grabAt(e.clientX, e.clientY);
    if (grab) return dragGrab(e, grab);
    const sc = scroll.current!;
    const secAt = (cx: number) => Math.max(0, (cx - sc.getBoundingClientRect().left + sc.scrollLeft) / pps);
    const sec = secAt(e.clientX);
    const inRuler = e.clientY - sc.getBoundingClientRect().top < RULER_H;
    const hit = trackRegions.find((r) => sec >= sOf(r.start) && sec <= sOf(r.start) + (r.duration ?? 0));
    if (hit) st.set({ audioEditId: hit.id, selectedRegionId: hit.id, selectedTrackId: hit.trackId });
    fitted.current = hit?.id ?? fitted.current; // não reenquadra ao clicar em outra região
    st.set({ audioSel: null });
    engine.seek(bOf(sec));
    const x0 = e.clientX;
    let selecting = false;
    const move = (ev: PointerEvent) => {
      if (inRuler) return engine.seek(bOf(secAt(ev.clientX)));
      if (!selecting && Math.abs(ev.clientX - x0) < 4) return; // tremida do clique não vira seleção
      selecting = true;
      const s2 = secAt(ev.clientX);
      st.set({ audioSel: { trackId: track.id, start: bOf(Math.min(sec, s2)), end: bOf(Math.max(sec, s2)) } });
    };
    window.addEventListener('pointermove', move);
    window.addEventListener(
      'pointerup',
      () => {
        window.removeEventListener('pointermove', move);
        // o cursor vai para o início do trecho selecionado (Espaço toca a partir dali)
        const sel = useStore.getState().audioSel;
        if (selecting && sel) engine.seek(sel.start);
      },
      { once: true },
    );
  };

  // cursor do mouse indica o que dá para arrastar
  const hover = (e: React.PointerEvent) => {
    if (e.buttons) return;
    const mk = markerAt(e.clientX, e.clientY);
    if ((mk < 0 ? null : mk) !== hoverMk) setHoverMk(mk < 0 ? null : mk);
    const g = mk < 0 && grabAt(e.clientX, e.clientY);
    e.currentTarget.setAttribute('style', mk >= 0 || g ? 'cursor: ew-resize' : '');
  };

  if (!region || !track) {
    return <div className="empty">{T.audioEditor.empty}</div>;
  }

  /** Região da trilha sob o cursor (de preferência a selecionada). */
  const underCursor = (): { r: Region; cut: number } | null => {
    const beat = engine.getBeat();
    const p = useStore.getState().project;
    const sel = useStore.getState().audioEditId;
    const cands = p.regions
      .filter((r) => r.trackId === track.id && r.bufferId && beat > r.start && beat < r.start + regionLen(r, p))
      .sort((a, b) => (a.id === sel ? -1 : b.id === sel ? 1 : 0));
    return cands[0] ? { r: cands[0], cut: secBetween(p, cands[0].start, beat) } : null;
  };

  const split = () => {
    const u = underCursor();
    if (u) st.splitRegion(u.r.id, engine.getBeat());
  };
  const trimBefore = () => {
    const u = underCursor();
    if (!u) return;
    st.updateRegion(u.r.id, {
      start: engine.getBeat(),
      offset: (u.r.offset ?? 0) + u.cut,
      duration: (u.r.duration ?? 0) - u.cut,
    });
  };
  const trimAfter = () => {
    const u = underCursor();
    if (u) st.updateRegion(u.r.id, { duration: u.cut });
  };

  const quantize = () => {
    const buf = engine.buffers.get(region.bufferId!);
    if (!buf) return;
    const { project, slices } = quantizeAudioRegion(useStore.getState().project, region.id, buf, qGrid, qStrength, qSens);
    if (!slices) {
      alert(T.audioEditor.noOnsets);
      return;
    }
    st.update(() => project);
  };

  /** Liga/desliga os marcadores na onda. Ligar prepara a região (ou o take inteiro) para eles. */
  const toggleWarp = () => {
    if (showWarp) return setWarpMode(false);
    const n = region.take;
    if (n !== undefined) st.update((p) => openTakeWarp(p, region.trackId, n));
    else st.updateRegion(region.id, rebaseWarp(region, regionTempo(tempo, region)));
    setWarpMode(true);
  };
  const detectWarp = () => {
    const base = warpBase();
    const orig = base?.warp && engine.buffers.get(base.warp.src);
    if (base && orig) saveWarp(markTransients(base, orig, regionTempo(tempo, base)));
  };
  const quantizeWarp = () => {
    const base = warpBase();
    if (!base) return;
    const at = bOf(sOf(base.start) - (base.offset ?? 0)); // tempo da música do marcador 0
    saveWarp(quantizeMarkers(base, qGrid, regionTempo(tempo, base), { at, strength: qStrength, lockEnd: base.take !== undefined }));
  };
  const resetWarp = () => {
    const base = warpBase();
    const ms = base?.warp?.markers;
    if (base && ms) saveWarp({ ...base, warp: { ...base.warp!, markers: [ms[0], ms[ms.length - 1]] } });
  };

  const hasSel = !!sel && sel.trackId === track.id;
  const deleteSel = () => sel && st.deleteAudioRange(sel.trackId, sel.start, sel.end);

  const visible = size.w / pps;
  return (
    <div className="aed">
      <div className="roll-bar">
        <strong className="roll-name" title={track.name}>{region.name}</strong>
        <div className="aed-group">
          <button title={T.audioEditor.cutTitle(shortcut('T'))} onClick={split}>{T.audioEditor.cut}</button>
          <button title={T.audioEditor.trimBeforeTitle} onClick={trimBefore}>{T.audioEditor.trimBefore}</button>
          <button title={T.audioEditor.trimAfterTitle} onClick={trimAfter}>{T.audioEditor.trimAfter}</button>
          {hasSel ? (
            <button className="toggle on" title={T.audioEditor.deleteSelTitle} onClick={deleteSel}>
              {T.audioEditor.deleteSel(fmtLen(secBetween(tempo, sel.start, sel.end)))}
            </button>
          ) : (
            <button title={T.audioEditor.deleteRegionTitle} onClick={() => st.removeRegion(region.id)}>
              🗑
            </button>
          )}
        </div>
        <div className="aed-group">
          <button title={T.audioEditor.zoomOut} onClick={() => zoomTo(pps / 2)}>−</button>
          <button title={T.audioEditor.zoomIn} onClick={() => zoomTo(pps * 2)}>＋</button>
          <button title={T.audioEditor.fitTitle} onClick={fit}>{T.audioEditor.fit}</button>
          <small className="aed-info">{T.audioEditor.onScreen(visible >= 1 ? `${T.num(visible, 1)} s` : `${T.num(visible * 1000, visible < 0.01 ? 2 : 0)} ms`)}</small>
        </div>
        <label title={T.audioEditor.volumeTitle}>
          {T.audioEditor.volume}
          <Slider
            className="aed-gain"
            min={-24}
            max={12}
            step={0.5}
            value={Math.round(20 * Math.log10(Math.max(region.gain ?? 1, 1e-4)) * 2) / 2}
            reset={0}
            onChange={(db) => st.updateRegion(region.id, { gain: Math.pow(10, db / 20) }, false)}
          />
          <small className="aed-db">{gainDb(region.gain ?? 1)}</small>
        </label>
        <label>
          {T.audioEditor.height}
          <select value={vzoom} onChange={(e) => { setVzoom(+e.target.value); e.currentTarget.blur(); }}>
            {[1, 2, 4, 8, 16].map((v) => <option key={v} value={v}>{v}×</option>)}
          </select>
        </label>
        <div className="aed-group aed-tempo">
          <label title={T.audioEditor.followBpmTitle}>
            <input
              type="checkbox"
              checked={!region.fixedTempo}
              onChange={(e) => {
                // sem seguir o andamento não há marcadores de warp (eles prendem o áudio à grade)
                if (e.target.checked) return st.updateRegion(region.id, { fixedTempo: undefined });
                const n = region.take;
                if (n === undefined || !region.warp) return st.updateRegion(region.id, { ...clearWarp(region, regionTempo(tempo, region)), fixedTempo: true });
                // pedaço de take: o take inteiro perde os marcadores (eles são do take)
                st.update((p) => {
                  const q = unwarpTake(p, region.trackId, n);
                  return { ...q, regions: q.regions.map((r) => (r.id === region.id ? { ...r, fixedTempo: true } : r)) };
                });
              }}
            />
            {T.audioEditor.followBpm}
          </label>
          <select title={T.audioEditor.gridTitle} value={qGrid} onChange={(e) => { setQGrid(+e.target.value); savePref('mm.aqGrid', e.target.value); e.currentTarget.blur(); }}>
            {AUDIO_GRIDS.map((g) => <option key={g.name} value={g.beats}>{g.name}</option>)}
          </select>
          <select title={T.audioEditor.strengthTitle} value={qStrength} onChange={(e) => { setQStrength(+e.target.value); savePref('mm.aqStrength', e.target.value); e.currentTarget.blur(); }}>
            {[1, 0.75, 0.5, 0.25].map((v) => <option key={v} value={v}>{v * 100}%</option>)}
          </select>
          <select title={T.audioEditor.sensTitle} value={qSens} onChange={(e) => { setQSens(+e.target.value); savePref('mm.aqSens', e.target.value); e.currentTarget.blur(); }}>
            <option value={0.2}>{T.audioEditor.sensLow}</option>
            <option value={0.5}>{T.audioEditor.sensMid}</option>
            <option value={0.8}>{T.audioEditor.sensHigh}</option>
          </select>
          {!showWarp && (
            <button title={T.audioEditor.quantizeTitle(onsets.length)} onClick={quantize}>
              {T.audioEditor.quantize}
            </button>
          )}
          <button title={T.audioEditor.warpTitle} className={showWarp ? 'on' : ''} onClick={toggleWarp}>
            {T.audioEditor.warp}
            {region.warp ? ` (${region.warp.markers.length})` : ''}
          </button>
          {showWarp && (
            <>
              <button title={T.warp.detectTitle} onClick={detectWarp}>
                {T.warp.detect}
              </button>
              <button title={T.audioEditor.warpQuantizeTitle} onClick={quantizeWarp}>
                {T.audioEditor.warpQuantize}
              </button>
              <button title={T.warp.resetTitle} disabled={(region.warp?.markers.length ?? 0) <= 2} onClick={resetWarp}>
                {T.warp.reset}
              </button>
              {needsWarp(region, regionTempo(tempo, region)) && <small className="aed-info">{T.warp.rendering}</small>}
            </>
          )}
        </div>
        <span className="hint">
          {showWarp ? T.audioEditor.warpHint : T.audioEditor.hint}
        </span>
      </div>
      <div className="aed-view">
        <div
          className="aed-scroll"
          ref={scroll}
          onPointerDown={press}
          onPointerMove={hover}
          onPointerLeave={() => hoverMk !== null && setHoverMk(null)}
          onDoubleClick={dblWarp}
          onContextMenu={(e) => {
            const i = markerAt(e.clientX, e.clientY);
            const base = warpBase();
            if (i <= 0 || !base) return;
            e.preventDefault();
            saveWarp(removeMarker(base, i, regionTempo(tempo, base)));
          }}
        >
          <div style={{ width: totalSec * pps, height: '100%' }}>
            <canvas ref={canvas} className="aed-canvas" />
          </div>
        </div>
        <div className="aed-head" ref={head} />
      </div>
    </div>
  );
}
