// Modo MIDI learn: os controles que dá para mapear (atributo data-midi) ficam marcados; clicar num deles o escolhe
// e o próximo botão/knob mexido no controlador fica ligado a ele. Botão direito tira o mapeamento.
import { useEffect } from 'react';
import { useStore } from '../store';
import { bindingLabel, clearBindings, unbind } from '../audio/midiMap';
import { useT } from '../i18n';

export function MidiLearnBar() {
  const learn = useStore((s) => s.midiLearn);
  const map = useStore((s) => s.project.midiMap);
  const inputs = useStore((s) => s.midiInputs);
  const t = useT();

  // marca os controles: classe no corpo da página, o escolhido e o rótulo de cada mapeado
  useEffect(() => {
    if (!learn.on) return;
    document.body.classList.add('midi-learn');
    let raf = 0;
    const decorate = () => {
      raf = 0;
      const labels = new Map((useStore.getState().project.midiMap ?? []).map((b) => [b.target, bindingLabel(b)]));
      const target = useStore.getState().midiLearn.target;
      document.querySelectorAll<HTMLElement>('[data-midi]').forEach((el) => {
        const id = el.dataset.midi!;
        const label = labels.get(id);
        if (label) el.setAttribute('data-midi-map', label);
        else el.removeAttribute('data-midi-map');
        el.classList.toggle('midi-target', id === target);
      });
    };
    decorate();
    // painéis que abrem depois (outra aba, outra trilha) também ganham as marcas
    const obs = new MutationObserver(() => (raf ||= requestAnimationFrame(decorate)));
    obs.observe(document.body, { childList: true, subtree: true });
    const unsub = useStore.subscribe((s, p) => {
      if (s.midiLearn !== p.midiLearn || s.project.midiMap !== p.project.midiMap) decorate();
    });

    // clique num controle mapeável: escolhe (o controle não reage); botão direito: tira o mapeamento
    const pick = (e: PointerEvent) => {
      const el = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-midi]');
      if (!el || el.closest('.midi-bar')) return;
      e.preventDefault();
      e.stopPropagation();
      const id = el.dataset.midi!;
      if (e.button === 2) unbind(id);
      else useStore.getState().set({ midiLearn: { on: true, target: id } });
    };
    const block = (e: Event) => {
      const el = (e.target as HTMLElement | null)?.closest('[data-midi]');
      if (el && !el.closest('.midi-bar')) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') useStore.getState().set({ midiLearn: { on: false, target: null } });
    };
    window.addEventListener('pointerdown', pick, true);
    for (const ev of ['click', 'dblclick', 'contextmenu', 'mousedown']) window.addEventListener(ev, block, true);
    window.addEventListener('keydown', key);
    return () => {
      document.body.classList.remove('midi-learn');
      document.querySelectorAll('.midi-target').forEach((el) => el.classList.remove('midi-target'));
      obs.disconnect();
      cancelAnimationFrame(raf);
      unsub();
      window.removeEventListener('pointerdown', pick, true);
      for (const ev of ['click', 'dblclick', 'contextmenu', 'mousedown']) window.removeEventListener(ev, block, true);
      window.removeEventListener('keydown', key);
    };
  }, [learn.on]);

  if (!learn.on) return null;
  const count = map?.length ?? 0;
  return (
    <div className="midi-bar">
      <strong>🎛 {t.midiLearn.title}</strong>
      <span className="midi-bar-msg">
        {!inputs ? t.midiLearn.noDevice : learn.target ? t.midiLearn.waiting : t.midiLearn.pick}
      </span>
      <span className="midi-bar-count">{t.midiLearn.count(count)}</span>
      <button disabled={!count} onClick={() => confirm(t.midiLearn.clearConfirm) && clearBindings()}>{t.midiLearn.clear}</button>
      <button className="primary" onClick={() => useStore.getState().set({ midiLearn: { on: false, target: null } })}>{t.midiLearn.done}</button>
    </div>
  );
}
