// Tradução dos catálogos de áudio (pedais, amps, instrumentos, loops, presets…). Os dados continuam escritos em
// português nos seus arquivos; `tl` troca os campos de texto de cada item por leitores que devolvem o texto no
// idioma atual. A tradução é procurada primeiro pela chave do item (para textos iguais com sentidos diferentes)
// e depois pelo próprio texto em português (o mesmo "Mix" ou "Nível" se traduz uma vez só).
//
// Onde o código compara um desses campos (agrupar, achar um loop pelo nome salvo na região…), ele usa `orig`
// (o texto original) ou `anyLang` (o texto em qualquer idioma), então trocar o idioma não quebra nada.
import { useLang, type Lang } from './index';
import { catalogEn } from './catalog.en';
import { catalogEs } from './catalog.es';

export interface CatalogTexts {
  /** texto em português → tradução */
  text: Record<string, string>;
  /** chave do campo (ex.: "pedal.tremolo.p2.label") → tradução, quando o mesmo texto muda de sentido */
  byKey: Record<string, string>;
}

const CATALOGS: Partial<Record<Lang, CatalogTexts>> = { en: catalogEn, es: catalogEs };

/** Todos os textos registrados: chave do campo → texto em português (para conferir se as traduções estão completas). */
export const catalogRegistry = new Map<string, string>();

const originals = new WeakMap<object, Record<string, unknown>>();

/** Tradução de um texto do catálogo no idioma dado (sem tradução: o próprio português). */
export function translate(key: string, pt: string, lang: Lang = useLang.getState().lang): string {
  if (lang === 'pt') return pt;
  const c = CATALOGS[lang];
  return c?.byKey[key] ?? c?.text[pt] ?? pt;
}

/**
 * Torna traduzíveis os campos de texto `fields` de `obj` (strings ou listas de strings), identificados por `key`.
 * Devolve o próprio objeto (para usar na declaração dos dados).
 */
export function tl<T extends object>(obj: T, key: string, fields: string[]): T {
  // já traduzível (ex.: os botões de um pedal com modelos são os do 1º modelo): não registra de novo
  if (originals.has(obj)) return obj;
  const rec = obj as Record<string, unknown>;
  const orig = originals.get(obj) ?? {};
  for (const f of fields) {
    const v = rec[f];
    if (typeof v === 'string') {
      const k = `${key}.${f}`;
      catalogRegistry.set(k, v);
      orig[f] = v;
      Object.defineProperty(obj, f, { get: () => translate(k, v), enumerable: true, configurable: true });
    } else if (Array.isArray(v) && v.every((s) => typeof s === 'string')) {
      const list = [...(v as string[])];
      list.forEach((s, i) => catalogRegistry.set(`${key}.${f}.${i}`, s));
      orig[f] = list;
      Object.defineProperty(obj, f, {
        get: () => list.map((s, i) => translate(`${key}.${f}.${i}`, s)),
        enumerable: true,
        configurable: true,
      });
    }
  }
  originals.set(obj, orig);
  return obj;
}

/** `tl` em cada item de uma lista; a chave de cada um vem de `keyOf`. */
export function tlAll<L extends readonly object[]>(list: L, keyOf: (x: L[number], i: number) => string, fields: string[]): L {
  list.forEach((x, i) => tl(x, keyOf(x, i), fields));
  return list;
}

/** O texto original (em português) de um campo traduzível — para comparar, agrupar e salvar como chave. */
export function orig<T extends object>(obj: T, field: keyof T & string): T[keyof T & string] {
  const o = originals.get(obj);
  return (o && field in o ? o[field] : (obj as Record<string, unknown>)[field]) as T[keyof T & string];
}

/** O texto de um campo em todos os idiomas (para reconhecer um nome salvo em qualquer um deles). */
export function anyLang<T extends object>(obj: T, field: keyof T & string, key: string): string[] {
  const pt = String(orig(obj, field));
  return [...new Set((['pt', 'en', 'es'] as const).map((l) => translate(`${key}.${field}`, pt, l)))];
}
