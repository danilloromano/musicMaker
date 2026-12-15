// Timbres do usuário: o rack inteiro (pedais, amp, caixa e mics) guardado com um nome, para usar em qualquer
// projeto. Ficam nas preferências do app (localStorage), não no projeto. Os IRs carregados pelo usuário ficam
// fora: são arquivos do projeto, então quem aplica o timbre continua com os IRs da trilha.
import { pref, savePref } from '../store';
import type { AmpRig, RigInstrument } from '../types';
import { rigInstrument } from './amp';

export interface UserPreset {
  name: string;
  instrument: RigInstrument;
  rig: AmpRig;
}

const KEY = 'mm.userRigPresets';

/** Os timbres salvos (entradas estragadas são ignoradas). */
export function loadUserPresets(): UserPreset[] {
  try {
    const all: unknown = JSON.parse(pref(KEY) ?? '[]');
    if (!Array.isArray(all)) return [];
    return all.filter(
      (x): x is UserPreset =>
        !!x && typeof x.name === 'string' && !!x.name.trim() && (x.instrument === 'guitar' || x.instrument === 'bass') &&
        !!x.rig && typeof x.rig === 'object' && typeof x.rig.amp === 'string' && !!x.rig.pedals && !!x.rig.knobs,
    );
  } catch {
    return [];
  }
}

function store(all: UserPreset[]) {
  savePref(KEY, JSON.stringify(all));
}

/** Rack sem os IRs do usuário (são do projeto). */
function portable(rig: AmpRig): AmpRig {
  const { irId: _a, irName: _b, irB: _c, irBName: _d, ...rest } = rig;
  return JSON.parse(JSON.stringify(rest)) as AmpRig;
}

/** Salva o rack com esse nome (um timbre do mesmo instrumento com o mesmo nome é substituído). */
export function saveUserPreset(name: string, rig: AmpRig): UserPreset[] {
  const instrument = rigInstrument(rig);
  const p: UserPreset = { name: name.trim(), instrument, rig: { ...portable(rig), instrument } };
  const all = loadUserPresets();
  const i = all.findIndex((x) => x.instrument === instrument && x.name === p.name);
  if (i >= 0) all[i] = p;
  else all.push(p);
  store(all);
  return all;
}

export function deleteUserPreset(name: string, instrument: RigInstrument): UserPreset[] {
  const all = loadUserPresets().filter((x) => !(x.instrument === instrument && x.name === name));
  store(all);
  return all;
}

/** O rack que aplicar: o do timbre, mantendo os IRs que a trilha já tem. */
export function applyUserPreset(p: UserPreset, current: AmpRig): AmpRig {
  return { ...portable(p.rig), irId: current.irId, irName: current.irName, irB: current.irB, irBName: current.irBName };
}
