import { textos } from '../textos/torneos';
import { pushDelDia, pushDePartido, pushDeTorneo } from './avisos-push';
import type { ContenidoAviso, HijoEnPartido } from './avisos-texto';

const jacob: HijoEnPartido = { nombre: 'Jacob', hechos: ['1 gol'], nivel: null, logros: [] };
const partido = (hijos: HijoEnPartido[], marcador: { propio: number; rival: number } | null) =>
  ({ tipo: 'partido', equipo: 'Cóndores', rival: 'Halcones', marcador, hijos }) as const;
const fotos = (rival: string, total: number): ContenidoAviso => ({
  tipo: 'fotos',
  rival,
  total,
  hijos: [],
});
const reacciones: ContenidoAviso = {
  tipo: 'reacciones',
  total: 3,
  hijos: [{ nombre: 'Jacob', total: 3, nombres: ['Marta', 'Luis', 'Ana'] }],
};

describe('avisos en la pantalla bloqueada', () => {
  it('dice el marcador, y el nivel aparte', () => {
    const c = partido([{ ...jacob, nivel: 'Crack' }], { propio: 3, rival: 1 });

    expect(pushDePartido(c, 'familia', false)).toEqual([
      {
        titulo: 'Terminó el partido',
        texto: 'Cóndores 3 – 1 Halcones. Mira cómo le fue a Jacob.',
      },
      { titulo: 'Jacob subió de nivel', texto: 'Ahora es Crack.' },
    ]);
    expect(pushDePartido(c, 'jugador', false)).toEqual([
      { titulo: 'Terminó el partido', texto: 'Cóndores 3 – 1 Halcones. Mira cómo te fue.' },
      { titulo: 'Subiste de nivel', texto: 'Ahora eres Crack.' },
    ]);
  });

  it('una corrección no repite el nivel, y mientras corrigen no dice nada', () => {
    const hijos = [{ ...jacob, nivel: 'Crack' }];

    expect(pushDePartido(partido(hijos, { propio: 2, rival: 1 }), 'familia', true)).toEqual([
      {
        titulo: 'Corrigieron el partido',
        texto: 'Cóndores 2 – 1 Halcones. Mira cómo le fue a Jacob.',
      },
    ]);
    expect(pushDePartido(partido(hijos, null), 'familia', true)).toEqual([]);
  });

  it('junta lo del día, sin decir quién reaccionó', () => {
    expect(pushDelDia([fotos('Halcones', 4)], 'familia')).toEqual({
      titulo: 'Fotos nuevas en el muro',
      texto: 'Hay 4 fotos del partido contra Halcones.',
    });
    expect(pushDelDia([fotos('Halcones', 1), fotos('Zorros', 2), reacciones], 'familia')).toEqual({
      titulo: 'Novedades en el muro',
      texto: 'Hay 3 fotos de los partidos. 3 personas reaccionaron a lo de Jacob.',
    });
    expect(pushDelDia([reacciones], 'jugador')).toEqual({
      titulo: 'Reacciones en el muro',
      texto: '3 personas reaccionaron a lo tuyo.',
    });
    expect(pushDelDia([], 'familia')).toBeNull();
  });

  it('un torneo va sin ícono, comandos ni enlaces', () => {
    const { avisos } = textos;

    expect(pushDeTorneo(avisos.publicado('Copa Navidad', 'Cóndores', 3, null))).toEqual({
      titulo: 'Copa Navidad',
      texto: 'Se publicó el calendario de Cóndores. 3 partido(s) agendado(s).',
    });
    expect(
      pushDeTorneo(
        avisos.resultadoAprobado('Copa', 'Cóndores', 'Zorros', 2, 0, false, null, 'https://x.co/t'),
      ),
    ).toEqual({ titulo: 'Copa', texto: 'Resultado oficial aprobado. Cóndores 2–0 Zorros.' });
  });
});
