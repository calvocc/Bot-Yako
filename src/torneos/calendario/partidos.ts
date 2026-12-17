import { calcularEsquema, type Esquema, type Formato, generarLiga } from '../formato';

/**
 * Los partidos de una categoría (`docs/plan-torneos-saas.md` §5.2 y §5.3), a
 * partir del formato y del reparto ya hecho (`formato/reparto.ts`). Trabaja
 * con ids de inscripción: donde todavía no se sabe quién juega ("Ganador P3",
 * "1.º A") deja la etiqueta.
 */

export type Lado = 'local' | 'visitante';

export interface PartidoPlan {
  /** Clave única en la categoría: `fase:numero`. */
  clave: string;
  /** Índice de la fase: 0 es la primera (grupos, o la única de llaves). */
  fase: number;
  /** Índice del grupo dentro de la fase de grupos; nulo en llaves. */
  grupo: number | null;
  /** Fecha del grupo, o ronda de la llave (1 = la primera). */
  ronda: number;
  /** Fecha del torneo en que se juega: la que reparte la agenda. */
  fechaTorneo: number;
  /** Único dentro de la fase. */
  numero: number;
  /** El número P del esquema; nulo en grupos. */
  llave: number | null;
  vuelta: boolean;
  localId: string | null;
  visitanteId: string | null;
  etiquetaLocal: string | null;
  etiquetaVisitante: string | null;
  /** A qué partido (clave) avanza el ganador, y de qué lado. */
  siguiente: { clave: string; lado: Lado } | null;
  tercerPuesto: boolean;
}

export interface FasePlan {
  tipo: 'grupos' | 'llaves';
  /** Orden de la copa (1 = Copa 1) en llaves con grupos; nulo en otro caso. */
  copaOrden: number | null;
  copaNombre: string | null;
}

export interface PlanCategoria {
  fases: FasePlan[];
  /** Grupos con ids de inscripción, en orden (vacío sin grupos). */
  grupos: { nombre: string; equipos: string[] }[];
  partidos: PartidoPlan[];
  esquema: Esquema;
}

/**
 * Arma el plan de partidos. `orden` son los ids en orden de siembra y
 * `grupos` el reparto (ids), ambos de `repartir()`.
 */
export function planDePartidos(
  formato: Formato,
  orden: readonly string[],
  grupos: readonly (readonly string[])[],
): PlanCategoria {
  const conGrupos = formato.inicio === 'grupos';
  const esquema = calcularEsquema(formato, orden, conGrupos ? grupos : undefined);
  const ids = new Set(orden);
  const fases: FasePlan[] = [];
  const partidos: PartidoPlan[] = [];

  if (conGrupos) {
    fases.push({ tipo: 'grupos', copaOrden: null, copaNombre: null });
    let numero = 0;
    esquema.grupos.forEach((g, gi) => {
      for (const fecha of generarLiga(g.equipos, formato.vuelta === 'ida_vuelta')) {
        for (const p of fecha.partidos) {
          numero++;
          partidos.push({
            clave: `0:${numero}`,
            fase: 0,
            grupo: gi,
            ronda: fecha.numero,
            fechaTorneo: fecha.numero,
            numero,
            llave: null,
            vuelta: false,
            localId: p.local,
            visitanteId: p.visitante,
            etiquetaLocal: null,
            etiquetaVisitante: null,
            siguiente: null,
            tercerPuesto: false,
          });
        }
      }
    });
  }

  const idaVuelta = formato.cruce === 'ida_vuelta';
  esquema.copas.forEach((copa, ci) => {
    const fase = fases.length;
    fases.push({
      tipo: 'llaves',
      copaOrden: conGrupos ? ci + 1 : null,
      copaNombre: conGrupos ? copa.nombre : null,
    });
    // Primero todos los partidos; después los punteros al siguiente.
    const porLlave = new Map<number, PartidoPlan[]>();
    let numero = 0;
    const lado = (etiqueta: string | null) =>
      etiqueta && ids.has(etiqueta)
        ? { id: etiqueta, etiqueta: null }
        : { id: null, etiqueta: etiqueta };
    copa.rondas.forEach((ronda, ri) => {
      const final = ri === copa.rondas.length - 1;
      for (const c of ronda.cruces) {
        if (c.numero === null || c.b === null || c.fecha === null) continue; // bye
        const fecha = c.fecha;
        const a = lado(c.a);
        const b = lado(c.b);
        const piernas = idaVuelta && !final ? [false, true] : [false];
        const lista: PartidoPlan[] = piernas.map((vuelta) => {
          numero++;
          const [l, v] = vuelta ? [b, a] : [a, b];
          return {
            clave: `${fase}:${numero}`,
            fase,
            grupo: null,
            ronda: ri + 1,
            fechaTorneo: fecha + (vuelta ? 1 : 0),
            numero,
            llave: c.numero,
            vuelta,
            localId: l.id,
            visitanteId: v.id,
            etiquetaLocal: l.etiqueta,
            etiquetaVisitante: v.etiqueta,
            siguiente: null,
            tercerPuesto: !!c.tercerPuesto,
          };
        });
        porLlave.set(c.numero, lista);
        partidos.push(...lista);
      }
    });
    // El ganador de Pn avanza al cruce donde aparece "Ganador Pn". Con ida y
    // vuelta, el puntero va en la vuelta (ahí se define) y apunta a la ida.
    copa.rondas.forEach((ronda) => {
      for (const c of ronda.cruces) {
        if (c.numero === null || c.tercerPuesto) continue;
        const destino = porLlave.get(c.numero)?.[0];
        if (!destino) continue;
        for (const [etiqueta, l] of [
          [c.a, 'local'],
          [c.b, 'visitante'],
        ] as const) {
          const m = /^Ganador P(\d+)$/.exec(etiqueta ?? '');
          if (!m) continue;
          const origen = porLlave.get(Number(m[1]));
          const ultima = origen?.[origen.length - 1];
          if (ultima) ultima.siguiente = { clave: destino.clave, lado: l };
        }
      }
    });
  });

  // Eliminación directa sin cuadro todavía: la fase existe igual.
  if (!fases.length) fases.push({ tipo: 'llaves', copaOrden: null, copaNombre: null });

  return {
    fases,
    grupos: conGrupos
      ? esquema.grupos.map((g) => ({
          nombre: g.letra ? `Grupo ${g.letra}` : 'Tabla',
          equipos: g.equipos,
        }))
      : [],
    partidos,
    esquema,
  };
}
