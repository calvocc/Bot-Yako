import { limpiarNombre } from '../core/limpiar-nombre';
import { parsearFechaNacimiento } from '../jugadores/datos-fisicos';
import { parsearJugador } from '../jugadores/jugadores.service';
import { normalizarCelular } from './panel';

export interface RenglonLista {
  nombre: string;
  dorsal: number | null;
  fechaNacimiento: string | null;
  /** Trae una fecha que no se puede guardar, como venía escrita. */
  fechaNoValida: string | null;
  acudiente: { nombre: string; celular: string } | null;
  /** Trae un acudiente que no se puede guardar: le falta el nombre o el celular. */
  acudienteIncompleto: { nombre: string; celular: string } | null;
}

/** Diez cifras o más, con lo que suele ponerse en medio: `300 555 0101`, `+57 (300) 555-0101`. */
const CELULAR = /\+?\d[\d\s().-]{7,}\d/;
const NUMERO_DE_LISTA = /^\s*(?:\d{1,3}[.)]|[-•*])\s+/;
const NUMERO_CORTO = /^#?\s*\d{1,2}$/;
const DIA_MES = String.raw`(?<!\d)(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{4}|\d{2})(?!\d|[-/.]\d)`;
const FECHA = new RegExp(String.raw`(?<!\d)(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?!\d)|${DIA_MES}`);

/** «2016-04-12», «12/04/2016» o «12/04/16», al formato que valida el resto de Yako. */
function normalizarFecha(m: RegExpExecArray): string {
  if (m[1]) return `${m[3]}/${m[2]}/${m[1]}`;
  return `${m[4]}/${m[5]}/${m[6].length === 2 ? `20${m[6]}` : m[6]}`;
}

function separar(linea: string): string[] {
  return linea
    .replace(NUMERO_DE_LISTA, '')
    .split(/[\t,;]/)
    .map(limpiarNombre)
    .filter(Boolean);
}

/** `null`: no hay ningún nombre. */
function leerCampos(campos: readonly string[], hoy?: string): RenglonLista | null {
  const nombres: string[] = [];
  const dorsales: { numero: number; antesDelNombre: boolean }[] = [];
  const celulares: string[] = [];
  let escrita: string | null = null;
  let fecha: string | null = null;

  for (const original of campos) {
    let campo = original;
    const conFecha = FECHA.exec(campo);
    if (conFecha) {
      if (!escrita) {
        escrita = conFecha[0];
        fecha = parsearFechaNacimiento(normalizarFecha(conFecha), hoy);
      }
      campo = limpiarNombre(campo.replace(conFecha[0], ' '));
    }
    if (NUMERO_CORTO.test(campo)) {
      dorsales.push({
        numero: Number(campo.replace(/\D/g, '')),
        antesDelNombre: nombres.length === 0,
      });
      continue;
    }
    const numero = CELULAR.exec(campo)?.[0];
    if (numero) {
      celulares.push(numero.trim());
      campo = limpiarNombre(campo.replace(numero, ' '));
    }
    if (/\p{L}/u.test(campo)) nombres.push(campo);
    // Un número suelto que no es dorsal ni celular: mejor preguntar que perderlo.
    else if (/^\d[\d\s]*$/.test(campo)) celulares.push(campo);
  }

  const jugador = nombres[0] ? parsearJugador(nombres[0], hoy) : null;
  if (!jugador) return null;

  // Con dos números cortos, el que va antes del nombre es el de la fila.
  const propios = [
    ...dorsales.filter((d) => !d.antesDelNombre),
    ...(jugador.dorsal === undefined ? [] : [{ numero: jugador.dorsal }]),
    ...dorsales.filter((d) => d.antesDelNombre),
  ];
  const nombre = (nombres[1] ?? '').slice(0, 80);
  // Un documento de identidad también tiene diez cifras: manda el que sí es celular.
  const escrito = celulares.find((c) => normalizarCelular(c)) ?? celulares[0] ?? '';
  const valido = normalizarCelular(escrito);
  const completo = nombre && valido ? { nombre, celular: valido } : null;
  const trae = Boolean(nombre) || celulares.length > 0;

  return {
    nombre: jugador.nombre.slice(0, 80),
    dorsal: propios[0]?.numero ?? null,
    fechaNacimiento: fecha,
    fechaNoValida: fecha ? null : escrita,
    acudiente: completo,
    acudienteIncompleto: trae && !completo ? { nombre, celular: escrito } : null,
  };
}

/**
 * Un renglón: nombre, dorsal, acudiente y celular. Desde Excel llega separado
 * por tabulaciones; desde WhatsApp, por comas y a veces numerado. Los campos
 * se reconocen por lo que son, no por su lugar.
 */
export function leerRenglon(linea: string, hoy?: string): RenglonLista | null {
  return leerCampos(separar(linea), hoy);
}

const ENCABEZADO = /^(nombres?|jugador(es)?|ni[ñn]os?|nombres? y apellidos?|nombre completo)$/i;

export function leerLista(texto: string, hoy?: string): RenglonLista[] {
  let filas = texto
    .split(/\r?\n/)
    .map(separar)
    .filter((campos) => campos.length > 0);
  if (filas[0]?.some((c) => ENCABEZADO.test(c))) filas = filas.slice(1);

  // Una columna que va 1, 2, 3… es la numeración de la hoja, no los dorsales.
  const numerada =
    filas.length >= 3 && filas.every((f, i) => f.length > 1 && f[0] === String(i + 1));

  return filas
    .map((f) => leerCampos(numerada ? f.slice(1) : f, hoy))
    .filter((r): r is RenglonLista => r !== null);
}
