import { useEffect } from 'react';
import { engine } from './audio/engine';
import { BottomPanel, KEY_ROW } from './components/BottomPanel';
import { LoadingOverlay } from './components/ShipProgress';
import { UpdateBanner } from './components/UpdateBanner';
import { ErrorToast, ReportDialog } from './components/ErrorReport';
import { jumpMarker } from './components/Markers';
import { Timeline } from './components/Timeline';
import { SessionView } from './components/SessionView';
import { LyricsSide } from './components/LyricsPanel';
import { Transport, saveProject } from './components/Transport';
import { setView, useStore } from './store';
import { handleMidi } from './audio/midiMap';
import { MidiLearnBar } from './components/MidiLearn';
import { WarpEditor } from './components/WarpEditor';
import { findRegion } from './types';

const isTyping = (el: EventTarget | null) => {
  if (!(el instanceof HTMLElement)) return false;
  if (el instanceof HTMLInputElement) return el.type !== 'range';
  return el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement;
};

// campos onde a barra de espaço digita um espaço de verdade
const typesText = (el: EventTarget | null) =>
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLElement && el.isContentEditable) ||
  (el instanceof HTMLInputElement && ['text', 'search', 'email', 'url', 'tel', 'password'].includes(el.type));

function useShortcuts() {
  useEffect(() => {
    const held = new Map<string, number>(); // tecla → nota que ela disparou

    const down = (e: KeyboardEvent) => {
      // Espaço toca/pausa de qualquer lugar (lista de entradas, BPM, botões…), exceto ao digitar texto
      if (e.code === 'Space' && !e.ctrlKey && !e.metaKey && !e.altKey && !typesText(e.target)) {
        e.preventDefault();
        if (e.repeat) return;
        (document.activeElement as HTMLElement | null)?.blur?.();
        engine.toggle();
        return;
      }
      // Ctrl+S salva até no meio da digitação (letra, nomes…)
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 's') {
        e.preventDefault();
        saveProject();
        return;
      }
      if (isTyping(e.target)) return;
      const s = useStore.getState();
      const k = e.key.toLowerCase();

      if (e.ctrlKey || e.metaKey) {
        if (k === 'z') (e.shiftKey ? s.redo : s.undo)();
        else if (k === 'y') s.redo();
        else if (k === 's') saveProject();
        else if (k === 'd' && s.selectedRegionId) s.duplicateRegion(s.selectedRegionId);
        else if (k === 't' && s.selectedRegionId) {
          // áudio é cortado exatamente no cursor; MIDI, na grade de 1/16
          const audio = s.project.regions.find((r) => r.id === s.selectedRegionId)?.bufferId;
          s.splitRegion(s.selectedRegionId, audio ? engine.getBeat() : Math.round(engine.getBeat() * 4) / 4);
        }
        else return;
        e.preventDefault();
        return;
      }
      if (e.altKey) return;

      // Tab: alterna entre o arranjo (timeline) e a sessão (grade de clipes)
      if (k === 'tab' && !e.shiftKey) {
        e.preventDefault();
        setView(s.view === 'session' ? 'arrange' : 'session');
        return;
      }

      if (k === 'enter') engine.seek(0);
      else if (k === 'c' && !e.repeat) s.toggleLoop(engine.getBeat());
      else if (k === 'm' && !e.repeat) s.addMarker(engine.getBeat());
      else if (k === 'i' && !e.repeat) s.togglePunch(engine.getBeat());
      else if (k === ',') jumpMarker(-1);
      else if (k === '.') jumpMarker(1);
      else if (k === 'r' && !e.repeat) void engine.toggleRecord();
      // Esc: tira a seleção do editor de áudio, se houver; senão volta o cursor ao início
      else if (k === 'escape') {
        if (s.audioSel) s.set({ audioSel: null });
        else engine.seek(0);
      }
      else if ((k === 'delete' || k === 'backspace') && s.audioSel && s.bottomTab === 'audio') {
        // trecho selecionado no editor de áudio: apaga só ele
        s.deleteAudioRange(s.audioSel.trackId, s.audioSel.start, s.audioSel.end);
      } else if (k === 'delete' || k === 'backspace') {
        const region = findRegion(s.project, s.editingRegionId);
        if (s.selectedNoteId && region?.notes?.some((n) => n.id === s.selectedNoteId)) {
          s.setNotes(region.id, region.notes.filter((n) => n.id !== s.selectedNoteId));
          s.set({ selectedNoteId: null });
        } else if (s.selectedRegionId) s.removeRegion(s.selectedRegionId);
      } else if (k === 'z') s.set({ octave: Math.max(0, s.octave - 1) });
      else if (k === 'x') s.set({ octave: Math.min(7, s.octave + 1) });
      else {
        const i = KEY_ROW.indexOf(k);
        if (i < 0 || e.repeat || held.has(k)) return;
        const pitch = (s.octave + 1) * 12 + i;
        held.set(k, pitch);
        engine.noteOn(pitch);
      }
    };

    const up = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      const pitch = held.get(k);
      if (pitch !== undefined) {
        held.delete(k);
        engine.noteOff(pitch);
      }
    };

    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);
}

/** Teclado controlador MIDI (só no app desktop, onde a permissão é concedida automaticamente). */
function useMidiInput() {
  useEffect(() => {
    if (!navigator.userAgent.includes('Electron') || !navigator.requestMIDIAccess) return;
    navigator
      .requestMIDIAccess()
      .then((access) => {
        const hook = () =>
          access.inputs.forEach((input) => {
            input.onmidimessage = (m) => {
              if (!m.data) return;
              // mapeamentos do MIDI learn primeiro (o botão mapeado não toca nota)
              if (handleMidi(m.data)) return;
              const [status, pitch, vel] = m.data;
              const cmd = status & 0xf0;
              if (cmd === 0x90 && vel > 0) engine.noteOn(pitch, vel);
              else if (cmd === 0x80 || cmd === 0x90) engine.noteOff(pitch);
            };
          });
        const sync = () => {
          hook();
          useStore.getState().set({ midiInputs: access.inputs.size });
        };
        sync();
        access.onstatechange = sync;
      })
      .catch(() => {});
  }, []);
}

/** Mantém a lista de entradas de áudio em dia: detecta placas conectadas/desconectadas com o app aberto. */
function useAudioDevices() {
  useEffect(() => {
    const refresh = () => void engine.refreshInputs();
    refresh();
    navigator.mediaDevices?.addEventListener('devicechange', refresh);
    return () => navigator.mediaDevices?.removeEventListener('devicechange', refresh);
  }, []);
}

export function App() {
  useShortcuts();
  useMidiInput();
  useAudioDevices();
  const lyricsOpen = useStore((s) => s.lyricsOpen);
  const view = useStore((s) => s.view);
  return (
    <div className="app">
      <Transport />
      <div className="workspace">
        <div className="workspace-main">
          {view === 'session' ? <SessionView /> : <Timeline />}
          <BottomPanel />
        </div>
        {lyricsOpen && <LyricsSide />}
      </div>
      <MidiLearnBar />
      <WarpEditorHost />
      <UpdateBanner />
      <ErrorToast />
      <ReportDialog />
      <LoadingOverlay />
    </div>
  );
}

/** Editor de marcadores de warp (região da timeline ou clipe da Session View), quando aberto. */
function WarpEditorHost() {
  const id = useStore((s) => s.warpEditId);
  return id ? <WarpEditor clipId={id} onClose={() => useStore.getState().set({ warpEditId: null })} /> : null;
}
