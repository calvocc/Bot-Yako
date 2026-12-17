import { COPAS, type Copa, type Destino, type Formato, nombreCopa } from './config';
import { fechasDeLiga, partidosDeLiga } from './liga';

/**
 * El esquema del torneo (`docs/plan-torneos-saas.md` §5.3): grupos, a qué
 * copa va cada puesto y el cuadro de llaves de cada copa, con el total de
 * partidos y de fechas. Es el mismo cálculo que dibuja el mapa del paso 3
 * y la pestaña "Esquema" de la página pública.
 */

export interface PuestoGrupo {
  puesto: number;
  /** `tabla` cuando nadie pasa a llaves: la tabla define al campeón. */
  destino: Destino | 'tabla';
  /** Cuántos de este puesto (los mejores entre los grupos) completan la Copa 1. */
  mejores?: number;
}

export interface GrupoEsquema {
  /** "A", "B"…; vacío cuando es una liga (un solo grupo). */
  letra: string;
  tamano: number;
  /** Equipos repartidos en serpentina, si se dieron. */
  equipos: string[];
  puestos: PuestoGrupo[];
}

export interface CruceEsquema {
  /** P1, P2…: numeración única entre todas las copas. */
  numero: number | null;
  a: string;
  /** Nulo cuando `a` pasa directo (bye). */
  b: string | null;
  /** Fecha del torneo en que se juega (la ida, si es ida y vuelta). */
  fecha: number | null;
  tercerPuesto?: boolean;
}

export interface RondaEsquema {
  /** FINAL, SEMIFINAL, CUARTOS… */
  nombre: string;
  cruces: CruceEsquema[];
}

export interface CopaEsquema {
  id: Copa;
  nombre: string;
  equipos: number;
  rondas: RondaEsquema[];
  tercerPuesto: boolean;
  partidos: number;
}

export interface Esquema {
  equipos: number;
  grupos: GrupoEsquema[];
  copas: CopaEsquema[];
  partidosGrupos: number;
  fechasGrupos: number;
  partidos: number;
  fechas: number;
  /** Lo menos que juega un equipo. En fútbol infantil se busca al menos 3. */
  minimoPartidosPorEquipo: number;
}

const LETRAS = 'ABCDEFGHIJKLMNOP';
const NOMBRES_RONDA: Record<number, string> = {
  2: 'FINAL',
  4: 'SEMIFINAL',
  8: 'CUARTOS',
  16: 'OCTAVOS',
  32: 'DIECISEISAVOS',
};

const ordinal = (p: number): string => `${p}.º`;

/**
 * Orden estándar de un cuadro de `p` lugares (potencia de 2), por número de
 * siembra: para 8, 1-8, 4-5, 2-7, 3-6. Así el 1.º y el 2.º sembrado solo se
 * cruzan en la final, y los _byes_ caen en los mejores sembrados.
 */
export function ordenDeLlave(p: number): number[] {
  let orden = [1];
  while (orden.length < p) {
    const total = orden.length * 2 + 1;
    orden = orden.flatMap((s) => [s, total - s]);
  }
  return orden;
}

/** Grupo de un lugar sembrado ("2.º B" → "B"), o nulo si no viene de un grupo. */
const grupoDe = (lugar: string | null): string | null =>
  lugar ? (/^\d+\.º ([A-P])$/.exec(lugar)?.[1] ?? null) : null;

/** Puesto de un lugar sembrado ("2.º B" → 2), o nulo. */
const puestoDe = (lugar: string | null): number | null => {
  const m = lugar ? /^(\d+)\.º/.exec(lugar) : null;
  return m ? Number(m[1]) : null;
};

/**
 * Evita que dos equipos del mismo grupo se crucen en la primera ronda:
 * intercambia el segundo lugar con el de otro cruce del mismo puesto, si así
 * ninguno de los dos cruces queda con equipos del mismo grupo.
 */
export function separarMismoGrupo(pares: [string, string | null][]): [string, string | null][] {
  const r = pares.map(([a, b]) => [a, b] as [string, string | null]);
  const choca = ([a, b]: [string, string | null]) => {
    const ga = grupoDe(a);
    return ga !== null && ga === grupoDe(b);
  };
  for (let i = 0; i < r.length; i++) {
    if (!choca(r[i])) continue;
    for (let d = 1; d < r.length; d++) {
      const candidatos = [i + d, i - d].filter((j) => j >= 0 && j < r.length);
      const j = candidatos.find((k) => {
        if (puestoDe(r[k][1]) !== puestoDe(r[i][1])) return false;
        return !choca([r[i][0], r[k][1]]) && !choca([r[k][0], r[i][1]]);
      });
      if (j !== undefined) {
        [r[i][1], r[j][1]] = [r[j][1], r[i][1]];
        break;
      }
    }
  }
  return r;
}

/** Tamaños de los grupos: si no da exacto, los primeros llevan uno más. */
export function tamanosDeGrupos(n: number, grupos: number): number[] {
  const g = Math.max(1, Math.min(grupos, Math.max(1, Math.floor(n / 2))));
  const base = Math.floor(n / g);
  const extra = n % g;
  return Array.from({ length: g }, (_, i) => base + (i < extra ? 1 : 0));
}

/** Reparte en serpentina (A, B, C, C, B, A…) respetando los tamaños. */
export function repartirEnGrupos<T>(equipos: readonly T[], tamanos: readonly number[]): T[][] {
  const g = tamanos.length;
  const reparto: T[][] = tamanos.map(() => []);
  let gi = 0;
  let dir = 1;
  const avanzar = () => {
    gi += dir;
    if (gi >= g || gi < 0) {
      dir = -dir;
      gi += dir;
    }
  };
  for (const e of equipos) {
    let vueltas = 0;
    while (reparto[gi].length >= tamanos[gi] && vueltas++ < 2 * g) avanzar();
    if (reparto[gi].length >= tamanos[gi]) break;
    reparto[gi].push(e);
    avanzar();
  }
  return reparto;
}

/** El destino de un puesto del grupo según las respuestas 4 y 5. */
export function destinoDePuesto(
  formato: Formato,
  pasan: number,
  puesto: number,
): Destino | 'tabla' {
  if (pasan === 0) return 'tabla';
  if (puesto <= pasan) return 'C1';
  if (formato.resto !== 'copas') return 'eliminado';
  return formato.destinos[String(puesto)] ?? COPAS[Math.min(puesto - pasan, COPAS.length - 1)];
}

/**
 * Calcula el esquema para los equipos dados (nombres, ya en el orden del
 * sorteo) o para un número de equipos. Con `gruposArmados` (el reparto ya
 * hecho, manual o separando academias) usa esos grupos tal cual.
 */
export function calcularEsquema(
  formato: Formato,
  equiposONumero: readonly string[] | number,
  gruposArmados?: readonly (readonly string[])[],
): Esquema {
  const nombres = typeof equiposONumero === 'number' ? [] : [...equiposONumero];
  const n = typeof equiposONumero === 'number' ? equiposONumero : nombres.length;
  const idaVueltaGrupo = formato.vuelta === 'ida_vuelta';
  const idaVueltaCruce = formato.cruce === 'ida_vuelta';
  const conGrupos = formato.inicio === 'grupos';

  const tamanos =
    conGrupos && gruposArmados?.length
      ? gruposArmados.map((x) => x.length)
      : conGrupos && n >= 2
        ? tamanosDeGrupos(n, formato.grupos)
        : [];
  const g = tamanos.length;
  const maxGrupo = g ? Math.max(...tamanos) : 0;
  const minGrupo = g ? Math.min(...tamanos) : 0;
  const pasan = conGrupos ? Math.max(0, Math.min(minGrupo, formato.pasan)) : 0;
  // Los mejores del puesto siguiente que completan la Copa 1 (los "mejores terceros").
  const mejores =
    conGrupos && g >= 2 && pasan > 0 && pasan < minGrupo ? Math.min(formato.mejores ?? 0, g) : 0;

  // Equipos de cada copa, en orden de siembra: todos los 1.º, luego los 2.º…
  const sembrados = new Map<Copa, string[]>();
  const agregar = (d: Copa, lugar: string) => {
    const lista = sembrados.get(d) ?? [];
    lista.push(lugar);
    sembrados.set(d, lista);
  };
  if (conGrupos) {
    for (let puesto = 1; puesto <= maxGrupo; puesto++) {
      const d = destinoDePuesto(formato, pasan, puesto);
      if (mejores && puesto === pasan + 1) {
        // Los mejores van a la Copa 1, después de los clasificados directos;
        // los demás de ese puesto siguen a su destino.
        for (let k = 1; k <= mejores; k++) agregar('C1', `Mejor ${ordinal(puesto)} ${k}`);
        if (d !== 'eliminado' && d !== 'tabla') {
          const resto = tamanos.filter((t) => t >= puesto).length - mejores;
          // Uno solo no arma copa: juega la del puesto siguiente, como su mejor sembrado.
          const d2 = puesto < maxGrupo ? destinoDePuesto(formato, pasan, puesto + 1) : d;
          const destino = resto === 1 && d2 !== 'eliminado' && d2 !== 'tabla' ? d2 : d;
          for (let k = 1; k <= resto; k++) agregar(destino, `Otro ${ordinal(puesto)} ${k}`);
        }
        continue;
      }
      if (d === 'eliminado' || d === 'tabla') continue;
      for (let i = 0; i < g; i++) {
        if (puesto > tamanos[i]) continue;
        agregar(d, g === 1 ? `${ordinal(puesto)} de la tabla` : `${ordinal(puesto)} ${LETRAS[i]}`);
      }
    }
  } else if (n >= 2) {
    sembrados.set(
      'C1',
      nombres.length ? nombres : Array.from({ length: n }, (_, i) => `Equipo ${i + 1}`),
    );
  }

  const partidosGrupos = tamanos.reduce((s, t) => s + partidosDeLiga(t, idaVueltaGrupo), 0);
  const fechasGrupos = g ? fechasDeLiga(maxGrupo, idaVueltaGrupo) : 0;

  let numero = 0;
  let partidosCopas = 0;
  let fechasCopas = 0;
  const copas: CopaEsquema[] = [];
  for (const id of COPAS) {
    const eq = sembrados.get(id) ?? [];
    if (eq.length < 2) continue;
    const m = eq.length;
    let p = 1;
    while (p < m) p *= 2;
    // Siembra estándar: el sembrado s va en la posición de `ordenDeLlave`;
    // los que faltan para la potencia de 2 son _byes_ de los mejores.
    const orden = ordenDeLlave(p);
    let pares: [string, string | null][] = [];
    for (let i = 0; i < p; i += 2) {
      const [s1, s2] = [orden[i], orden[i + 1]];
      pares.push([eq[s1 - 1], s2 <= m ? eq[s2 - 1] : null]);
    }
    if (g >= 2) pares = separarMismoGrupo(pares);

    type Cruce = { numero: number | null; a: string; b: string | null };
    let actual: Cruce[] = [];
    for (const [a, b] of pares) {
      // Un bye no es partido: no lleva número ni fecha.
      actual.push({ numero: b ? ++numero : null, a, b });
    }
    const rondas: RondaEsquema[] = [];
    let tam = p;
    for (let ri = 0; ; ri++) {
      const fecha = fechasGrupos + (idaVueltaCruce ? 2 * ri + 1 : ri + 1);
      rondas.push({
        nombre: NOMBRES_RONDA[tam] ?? `RONDA DE ${tam}`,
        cruces: actual.map((c) => ({ ...c, fecha: c.b ? fecha : null })),
      });
      if (actual.length === 1) break;
      const siguiente: Cruce[] = [];
      for (let i = 0; i < actual.length; i += 2) {
        const etiqueta = (c: Cruce) => (c.b ? `Ganador P${c.numero}` : c.a);
        siguiente.push({ numero: ++numero, a: etiqueta(actual[i]), b: etiqueta(actual[i + 1]) });
      }
      actual = siguiente;
      tam /= 2;
    }

    const tercerPuesto = formato.tercerPuesto && m >= 4;
    if (tercerPuesto) {
      const final = rondas[rondas.length - 1];
      final.cruces.push({
        numero: ++numero,
        a: 'Perdedor semi 1',
        b: 'Perdedor semi 2',
        fecha: final.cruces[0].fecha,
        tercerPuesto: true,
      });
    }
    // Con ida y vuelta, todas las rondas son dobles menos la final.
    const partidos =
      (m - 1) * (idaVueltaCruce ? 2 : 1) - (idaVueltaCruce ? 1 : 0) + (tercerPuesto ? 1 : 0);
    partidosCopas += partidos;
    fechasCopas = Math.max(
      fechasCopas,
      rondas.length * (idaVueltaCruce ? 2 : 1) - (idaVueltaCruce ? 1 : 0),
    );
    copas.push({
      id,
      nombre: conGrupos ? nombreCopa(formato, id) : 'Eliminación directa',
      equipos: m,
      rondas,
      tercerPuesto,
      partidos,
    });
  }

  const reparto = gruposArmados?.length
    ? gruposArmados.map((x) => [...x])
    : nombres.length && g
      ? repartirEnGrupos(nombres, tamanos)
      : tamanos.map(() => []);
  const grupos: GrupoEsquema[] = tamanos.map((t, i) => ({
    letra: g === 1 ? '' : LETRAS[i],
    tamano: t,
    equipos: reparto[i],
    puestos: Array.from({ length: t }, (_, k) => ({
      puesto: k + 1,
      destino: destinoDePuesto(formato, pasan, k + 1),
      ...(mejores && k + 1 === pasan + 1 ? { mejores } : {}),
    })),
  }));

  // Lo menos que juega un equipo: el último de su grupo, más un partido si su puesto va a una copa.
  const juegaCopa = (puesto: number) => {
    const d = destinoDePuesto(formato, pasan, puesto);
    return d !== 'eliminado' && d !== 'tabla' && (sembrados.get(d)?.length ?? 0) >= 2;
  };
  const minimoPartidosPorEquipo = tamanos.length
    ? Math.min(...tamanos.map((t) => (t - 1) * (idaVueltaGrupo ? 2 : 1) + (juegaCopa(t) ? 1 : 0)))
    : !conGrupos && n >= 2
      ? 1
      : 0;

  return {
    equipos: n,
    grupos,
    copas,
    partidosGrupos,
    fechasGrupos,
    partidos: partidosGrupos + partidosCopas,
    fechas: fechasGrupos + fechasCopas,
    minimoPartidosPorEquipo,
  };
}
