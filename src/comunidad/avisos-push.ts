import type { MensajePush } from '../push/push.service';
import { type TextoAviso, type TipoAvisoStaff } from './avisos-staff';
import { type ContenidoAviso, enumerar, textoEnYako } from './avisos-texto';

/** Lo que se lee en la pantalla bloqueada: corto, sin quién reaccionó. Sin rutas ni red. */

const sinIcono = (linea: string) => linea.replace(/^[^\p{L}\p{N}¿¡«]+/u, '').trim();

type Texto = Pick<MensajePush, 'titulo' | 'texto'>;

export function pushDePartido(
  c: Extract<ContenidoAviso, { tipo: 'partido' }>,
  cara: 'familia' | 'jugador',
  corregido: boolean,
): Texto[] {
  if (!c.marcador) return [];
  const nino = cara === 'jugador';
  const quienes = enumerar(c.hijos.map((h) => h.nombre));
  const marcador = `${c.equipo} ${c.marcador.propio} – ${c.marcador.rival} ${c.rival}.`;

  return [
    {
      titulo: corregido ? 'Corrigieron el partido' : 'Terminó el partido',
      texto: `${marcador} ${nino ? 'Mira cómo te fue.' : `Mira cómo le fue a ${quienes}.`}`,
    },
    ...(corregido ? [] : c.hijos).flatMap((h) =>
      h.nivel
        ? [
            {
              titulo: nino ? 'Subiste de nivel' : `${h.nombre} subió de nivel`,
              texto: `Ahora ${nino ? 'eres' : 'es'} ${h.nivel}.`,
            },
          ]
        : [],
    ),
  ];
}

/** Las fotos y reacciones del día, en un solo aviso. */
export function pushDelDia(
  contenidos: readonly ContenidoAviso[],
  cara: 'familia' | 'jugador',
): Texto | null {
  const fotos = contenidos.filter((c) => c.tipo === 'fotos');
  const [reacciones] = contenidos.filter((c) => c.tipo === 'reacciones');
  const total = fotos.reduce((n, f) => n + f.total, 0);
  const lineas = [
    ...(total > 0
      ? [
          `Hay ${total} ${total === 1 ? 'foto' : 'fotos'} ${
            fotos.length === 1 ? `del partido contra ${fotos[0].rival}` : 'de los partidos'
          }.`,
        ]
      : []),
    ...(reacciones ? [`${textoEnYako(reacciones, cara).titulo}.`] : []),
  ];
  if (lineas.length === 0) return null;

  return {
    titulo:
      total === 0
        ? 'Reacciones en el muro'
        : reacciones
          ? 'Novedades en el muro'
          : total === 1
            ? 'Foto nueva en el muro'
            : 'Fotos nuevas en el muro',
    texto: lineas.join(' '),
  };
}

/** De cobros solo se dice que hay algo: el valor y de quién se ven adentro. */
export const PUSH_COBROS = {
  cobro_nuevo: { titulo: 'Tienes un cobro por pagar', texto: 'Ábrelo para ver el detalle.' },
  cobro_recordatorio: {
    titulo: 'Recuerda tu pago',
    texto: 'Ábrelo para ver cuánto y hasta cuándo.',
  },
  pago: { titulo: 'Recibimos tu pago', texto: 'Ábrelo para ver el comprobante.' },
} as const satisfies Record<string, Texto>;

/** El mensaje de un torneo sin su ícono, ni los comandos y enlaces de Telegram. */
export function pushDeTorneo(mensaje: string): Texto {
  const [primera = '', ...lineas] = mensaje
    .split('\n')
    .filter((l) => !/https?:\/\/|\/torneo/.test(l))
    .map(sinIcono)
    .filter(Boolean);
  const corte = primera.indexOf(': ');
  const [titulo, resto] =
    corte > 0 ? [primera.slice(0, corte), primera.slice(corte + 2)] : [primera, ''];

  return {
    titulo,
    texto: [resto && resto.charAt(0).toUpperCase() + resto.slice(1), ...lineas]
      .filter(Boolean)
      .map((l) => (/[.!?]$/.test(l) ? l : `${l}.`))
      .join(' '),
  };
}

/**
 * Los del personal dicen lo mismo que en Yako, menos lo que no va en una pantalla
 * bloqueada: valores en pesos y de quién es cada niño.
 */
export function pushStaff(tipo: TipoAvisoStaff, aviso: TextoAviso, mensaje: string): Texto {
  switch (tipo) {
    case 'dia': {
      const [titulo, ...lineas] = mensaje.split('\n');
      return { titulo, texto: lineas.map(sinIcono).join(' · ') };
    }
    case 'acudiente':
      return { titulo: aviso.titulo, texto: 'Ábrelo para ver a quién acompaña.' };
    case 'cartera':
      return { titulo: aviso.titulo, texto: 'Ábrela para ver qué entró y quién está atrasado.' };
    case 'factura':
      return { titulo: aviso.titulo, texto: 'Ábrela para ver el detalle.' };
    case 'pago':
      return { titulo: aviso.titulo, texto: 'Ábrelo para ver el detalle.' };
    default:
      return { titulo: aviso.titulo, texto: aviso.texto };
  }
}
