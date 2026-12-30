import { limpiarNombre } from '../core/limpiar-nombre';
import { parsearJugador } from '../jugadores/jugadores.service';
import { normalizarCelular } from './panel';

export interface RenglonLista {
  nombre: string;
  dorsal: number | null;
  fechaNacimiento: string | null;
  acudiente: { nombre: string; celular: string } | null;
  /** Trae un acudiente que no se puede guardar: le falta el nombre o el celular. */
  acudienteIncompleto: { nombre: string; celular: string } | null;
}

/** Diez cifras o más, con lo que suele ponerse en medio: `300 555 0101`, `+57 (300) 555-0101`. */
const CELULAR = /\+?\d[\d\s().-]{7,}\d/;
const NUMERO_DE_LISTA = /^\s*(?:\d{1,3}[.)]|[-•*])\s+/;
const FECHA = /^\d{1,2}\s*[-/.]\s*\d{1,2}\s*[-/.]\s*\d{4}$/;

/**
 * Un renglón: nombre, dorsal, acudiente y celular. Desde Excel llega separado
 * por tabulaciones; desde WhatsApp, por comas y a veces numerado. Los campos
 * se reconocen por lo que son, no por su lugar. `null`: no hay ningún nombre.
 */
export function leerRenglon(linea: string, hoy?: string): RenglonLista | null {
  const campos = linea
    .replace(NUMERO_DE_LISTA, '')
    .split(/[\t,;]/)
    .map(limpiarNombre)
    .filter(Boolean);
  const nombres: string[] = [];
  let dorsal: number | null = null;
  let fecha: string | null = null;
  let celular: string | null = null;

  for (const campo of campos) {
    if (FECHA.test(campo)) {
      fecha ??= campo;
      continue;
    }
    if (/^#?\s*\d{1,2}$/.test(campo)) {
      dorsal ??= Number(campo.replace(/\D/g, ''));
      continue;
    }
    const numero = CELULAR.exec(campo)?.[0];
    if (numero) {
      celular ??= numero.trim();
      const resto = limpiarNombre(campo.replace(numero, ' '));
      if (/\p{L}/u.test(resto)) nombres.push(resto);
      continue;
    }
    if (/\p{L}/u.test(campo)) nombres.push(campo);
    // Un número suelto que no es dorsal ni celular: mejor preguntar que perderlo.
    else if (/^[\d\s]+$/.test(campo)) celular ??= campo;
  }

  const jugador = nombres[0]
    ? parsearJugador(fecha ? `${nombres[0]}, ${fecha}` : nombres[0], hoy)
    : null;
  if (!jugador) return null;

  const acudiente = { nombre: nombres[1] ?? '', celular: celular ?? '' };
  const completo = acudiente.nombre && normalizarCelular(acudiente.celular);
  const trae = Boolean(acudiente.nombre || acudiente.celular);

  return {
    nombre: jugador.nombre.slice(0, 80),
    dorsal: dorsal ?? jugador.dorsal ?? null,
    fechaNacimiento: jugador.fechaNacimiento ?? null,
    acudiente: completo ? { nombre: acudiente.nombre.slice(0, 80), celular: completo } : null,
    acudienteIncompleto: trae && !completo ? acudiente : null,
  };
}

const ENCABEZADO = /^(nombres?|jugador(es)?|ni[ñn]os?|nombre y apellido|nombre completo)$/i;

export function leerLista(texto: string, hoy?: string): RenglonLista[] {
  return texto
    .split(/\r?\n/)
    .map((linea) => leerRenglon(linea, hoy))
    .filter((r): r is RenglonLista => r !== null && !ENCABEZADO.test(r.nombre));
}
