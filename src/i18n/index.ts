// Idiomas da interface: português, inglês e espanhol. Cada idioma é um objeto com os textos agrupados por área
// (pt.ts é a referência: en.ts e es.ts têm o mesmo formato, e o TypeScript acusa qualquer texto faltando).
// Textos com valores são funções: t.export.failed(msg).
//
// - componentes React: const t = useT();  → redesenha ao trocar o idioma
// - código fora do React (alertas, mensagens do motor): tr().xxx → o idioma atual
import { create } from 'zustand';
import { pt, type Messages } from './pt';
import { en } from './en';
import { es } from './es';

export type Lang = 'pt' | 'en' | 'es';
export type { Messages };

export const LANGS: { id: Lang; name: string }[] = [
  { id: 'pt', name: 'Português' },
  { id: 'en', name: 'English' },
  { id: 'es', name: 'Español' },
];

const DICTS: Record<Lang, Messages> = { pt, en, es };
const PREF = 'mm.lang';

/** Idioma salvo; sem escolha salva, o do sistema (português, espanhol ou, para os demais, inglês). */
function initialLang(): Lang {
  try {
    const saved = localStorage.getItem(PREF);
    if (saved === 'pt' || saved === 'en' || saved === 'es') return saved;
  } catch {
    /* sem armazenamento: segue o sistema */
  }
  const prefs = typeof navigator !== 'undefined' ? (navigator.languages?.length ? navigator.languages : [navigator.language]) : [];
  for (const l of prefs) {
    const base = l?.toLowerCase().split('-')[0];
    if (base === 'pt' || base === 'es' || base === 'en') return base;
  }
  return 'en';
}

interface LangState {
  lang: Lang;
  setLang: (l: Lang) => void;
}

/** Avisa a página (atributo lang, leitores de tela) e o app desktop (menu do Mac). */
function announce(l: Lang) {
  if (typeof document !== 'undefined') document.documentElement.lang = l === 'pt' ? 'pt-BR' : l;
  (globalThis as { appLang?: { set: (l: Lang) => void } }).appLang?.set(l);
}

export const useLang = create<LangState>((set) => ({
  lang: initialLang(),
  setLang: (lang) => {
    try {
      localStorage.setItem(PREF, lang);
    } catch {
      /* ignora */
    }
    announce(lang);
    set({ lang });
  },
}));
announce(useLang.getState().lang);

/** Textos no idioma atual, para componentes (redesenha ao trocar o idioma). */
export const useT = (): Messages => DICTS[useLang((s) => s.lang)];

/** Textos no idioma atual, para código fora do React. */
export const tr = (): Messages => DICTS[useLang.getState().lang];

/**
 * Posição de um nome de seção (Intro, Verso/Verse/Verso, Refrão/Chorus/Estribillo…) na lista sugerida, em
 * qualquer idioma; -1 se não for um deles. Assim a cor e a próxima sugestão não mudam ao trocar o idioma.
 */
/** Uma seção sugerida (em qualquer idioma) com o nome no idioma atual; outros nomes ficam como estão. */
export function sectionName(name: string): string {
  const k = sectionIndex(name);
  return k >= 0 ? tr().sections.names[k] : name;
}

export function sectionIndex(name: string): number {
  const n = name.trim().toLowerCase();
  for (const d of Object.values(DICTS)) {
    const k = d.sections.names.findIndex((x) => x.toLowerCase() === n);
    if (k >= 0) return k;
  }
  return -1;
}
