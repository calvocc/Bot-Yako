import type { RespuestaBot } from '../channel.types';
import { textos as comunes } from '../../textos/comunes';
import { textos as equipos } from '../../textos/equipos';
import { textos as invitaciones } from '../../textos/invitaciones';
import { textos as jugadores } from '../../textos/jugadores';
import { textos as onboarding } from '../../textos/onboarding';
import { textos as partidos } from '../../textos/partidos';
import { textos as pasosComunes } from '../../textos/pasos-comunes';
import { MAX_FILAS_LISTA, renderizarParaWhatsApp, rotulosDemasiadoLargos } from './whatsapp.render';

const botones = (cantidad: number) =>
  Array.from({ length: cantidad }, (_, i) => ({ id: `b${i}`, texto: `Opción ${i}` }));

describe('renderizarParaWhatsApp', () => {
  it('un solo botón con enlace abre el enlace', () => {
    expect(
      renderizarParaWhatsApp({
        texto: 'Hola',
        botones: [{ id: 'ver', texto: 'Ver', url: 'https://yako.co/a' }],
      }),
    ).toEqual([{ tipo: 'enlace', cuerpo: 'Hola', rotulo: 'Ver', url: 'https://yako.co/a' }]);
  });

  it('un enlace junto a otros botones va escrito en el mensaje', () => {
    expect(
      renderizarParaWhatsApp({
        texto: 'Hola',
        botones: [
          { id: 'ver', texto: 'Ver', url: 'https://yako.co/a' },
          { id: 'no', texto: 'No' },
        ],
      }),
    ).toEqual([
      {
        tipo: 'botones',
        cuerpo: 'Hola\n\nVer: https://yako.co/a',
        botones: [{ id: 'no', titulo: 'No' }],
      },
    ]);
  });

  it('pide el celular con el botón oficial', () => {
    expect(renderizarParaWhatsApp({ texto: 'Compártelo', pedirCelular: true })).toEqual([
      { tipo: 'pedir_celular', cuerpo: 'Compártelo' },
    ]);
  });

  it('parte un texto que no cabe, y lo separa de los botones', () => {
    expect(renderizarParaWhatsApp({ texto: 'a'.repeat(5000) }).map((m) => m.cuerpo.length)).toEqual(
      [4096, 904],
    );
    expect(
      renderizarParaWhatsApp({ texto: 'a'.repeat(1025), botones: botones(2) }).map((m) => m.tipo),
    ).toEqual(['texto', 'botones']);
  });

  it('manda texto plano cuando no hay botones', () => {
    expect(renderizarParaWhatsApp({ texto: 'Hola' })).toEqual([{ tipo: 'texto', cuerpo: 'Hola' }]);
  });

  it('usa botones de respuesta rápida hasta tres opciones', () => {
    const [resultado] = renderizarParaWhatsApp({ texto: '¿Cuál?', botones: botones(3) });

    expect(resultado.tipo).toBe('botones');
  });

  it('convierte a lista automáticamente a partir de cuatro opciones', () => {
    const [resultado] = renderizarParaWhatsApp({ texto: '¿Cuál?', botones: botones(4) });

    expect(resultado.tipo).toBe('lista');
  });

  it('convierte el panel del partido en vivo, que tiene ocho botones', () => {
    // Es el caso que motiva la conversión automática: en Telegram se muestran
    // los ocho, y en WhatsApp el mismo flujo sigue funcionando como lista.
    const panel: RespuestaBot = {
      texto: 'Tiempo 1 · min 12 · 1-0',
      botones: [
        { id: 'ev:gol', texto: '⚽ Gol' },
        { id: 'ev:asis', texto: '🅰️ Asistencia' },
        { id: 'ev:amar', texto: '🟨 Tarjeta' },
        { id: 'ev:roja', texto: '🟥 Roja' },
        { id: 'ev:cambio', texto: '🔄 Cambio' },
        { id: 'ti:fin', texto: '⏸️ Finalizar tiempo' },
        { id: 'pa:resumen', texto: '📋 Ver resumen' },
        { id: 'pa:fin', texto: '🏁 Finalizar partido' },
      ],
    };

    const [resultado] = renderizarParaWhatsApp(panel);

    expect(resultado.tipo).toBe('lista');

    if (resultado.tipo !== 'lista') throw new Error('esperaba lista');

    expect(resultado.filas).toHaveLength(8);
    // Los ids tienen que sobrevivir intactos: son lo que el flujo interpreta.
    expect(resultado.filas.map((f) => f.id)).toEqual(panel.botones?.map((b) => b.id));
  });

  it('recorta los rótulos que exceden el límite de la plataforma', () => {
    const [resultado] = renderizarParaWhatsApp({
      texto: '¿Cuál?',
      botones: [{ id: 'x', texto: 'Un rótulo larguísimo que no entra en un botón' }],
    });

    if (resultado.tipo !== 'botones') throw new Error('esperaba botones');

    expect(resultado.botones[0].titulo.length).toBeLessThanOrEqual(20);
    expect(resultado.botones[0].id).toBe('x');
  });

  it('reparte en varias listas lo que no entra en una, sin perder ninguna opción', () => {
    // Los flujos ya no paginan (Telegram muestra todo): es WhatsApp el que
    // reparte. Ninguna opción se esconde y los ids viajan intactos.
    const todas = botones(MAX_FILAS_LISTA * 2 + 3);
    const mensajes = renderizarParaWhatsApp({ texto: '¿Cuál?', botones: todas });

    expect(mensajes).toHaveLength(3);
    expect(mensajes.map((m) => m.cuerpo)).toEqual([
      '¿Cuál?',
      'Más opciones (2/3)',
      'Más opciones (3/3)',
    ]);

    const ids = mensajes.flatMap((m) => (m.tipo === 'lista' ? m.filas.map((f) => f.id) : []));

    expect(ids).toEqual(todas.map((b) => b.id));
    for (const mensaje of mensajes) {
      if (mensaje.tipo !== 'lista') throw new Error('esperaba lista');
      expect(mensaje.filas.length).toBeLessThanOrEqual(MAX_FILAS_LISTA);
    }
  });
});

/**
 * `rotulosDemasiadoLargos` existía sin que nada lo llamara: un rótulo del
 * catálogo podía acercarse al límite (o pasarlo) y nadie se enteraba hasta
 * verlo truncado en WhatsApp. Acá se corre contra los rótulos reales del
 * catálogo, no contra ejemplos inventados, así que una edición futura que
 * alargue uno de estos textos lo nota en vez de pasar en verde.
 */
describe('rotulosDemasiadoLargos', () => {
  it('ningún rótulo de botón del catálogo excede el límite de WhatsApp', () => {
    const rotulos: string[] = [
      onboarding.botonTengoInvitacion,
      onboarding.botonCrearAcademia,
      onboarding.botonFormatoOtro,
      equipos.botonFormatoOtro,
      invitaciones.invitar.botonSoloConsultar,
      invitaciones.invitar.botonCargarEventos,
      invitaciones.invitar.botonUnaPersona,
      invitaciones.invitar.botonTodoElGrupo,
      invitaciones.canje.botonYaEraMiembro(),
      invitaciones.canje.botonYaVinculadoJugador(),
      jugadores.ver.botonAgregar,
      jugadores.ver.botonBaja,
      jugadores.ver.botonCerrar,
      jugadores.agregar.elegirModo.botonLista,
      jugadores.agregar.elegirModo.botonDeAcademia,
      partidos.nuevoPartido.botonHoy,
      partidos.nuevoPartido.botonAyer,
      partidos.nuevoPartido.botonManana,
      partidos.nuevoPartido.botonNuevaCompetencia,
      partidos.nuevoPartido.botonSinCompetencia,
      partidos.nuevoPartido.botonFormatoHabitual,
      partidos.nuevoPartido.botonFormatoOtro,
      partidos.nuevoPartido.botonCrear,
      partidos.nuevoPartido.botonCambiarEquipo,
      partidos.nuevoPartido.botonCambiarRival,
      partidos.nuevoPartido.botonCambiarFecha,
      partidos.nuevoPartido.botonCambiarCompetencia,
      partidos.nuevoPartido.botonCambiarFormato,
      partidos.nuevoPartido.botonNoCrear,
      partidos.listar.botonCrearPartido,
      pasosComunes.confirmarListo,
      comunes.botonEmpezar(),
      comunes.botonAyuda(),
    ];

    const botones = rotulos.map((texto, i) => ({ id: `b${i}`, texto }));

    expect(rotulosDemasiadoLargos(botones)).toEqual([]);
  });
});
