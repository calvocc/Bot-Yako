import type { ComunidadFotosService } from '../comunidad/comunidad-fotos.service';
import { ForbiddenException } from '@nestjs/common';
import type { ComprobantesService } from '../cobros/comprobantes.service';
import type { AutorizacionesService } from '../retencion/autorizaciones.service';
import type { EncuestasService } from '../retencion/encuestas.service';
import type { AccesosJugadorService } from './accesos-jugador.service';
import type { AnunciosService } from './anuncios.service';
import type { ComunicadosService } from './comunicados.service';
import { FamiliaController } from './familia.controller';
import type { FamiliaService } from './familia.service';
import type { PartidosPanelService } from './partidos-panel.service';
import type { SesionActiva } from './sesiones.service';

const PERSONA_ID = '11111111-1111-4111-8111-111111111111';
const PREGUNTA_ID = '22222222-2222-4222-8222-222222222222';
const ENCUESTA_ID = '33333333-3333-4333-8333-333333333333';

function sesionFamilia(parcial: Partial<SesionActiva> = {}): SesionActiva {
  return {
    id: 's1',
    usuarioId: 'u-padre',
    cara: 'familia',
    equipoInvitadoId: null,
    ...parcial,
  } as SesionActiva;
}

describe('FamiliaController (retención y autorizaciones 3B)', () => {
  const estadoParaUsuario = jest.fn().mockResolvedValue([]);
  const actualizarParaUsuario = jest.fn().mockResolvedValue([]);
  const pendientesParaUsuario = jest.fn().mockResolvedValue({ preguntas: [], encuestasSalida: [] });
  const responderPregunta = jest
    .fn()
    .mockResolvedValue({ respondida: true, preguntaId: PREGUNTA_ID, seguimiento: null });
  const responderEncuestaSalida = jest
    .fn()
    .mockResolvedValue({ respondida: true, encuestaId: ENCUESTA_ID });

  const controller = new FamiliaController(
    {} as unknown as FamiliaService,
    {} as unknown as ComunicadosService,
    {} as unknown as AnunciosService,
    {} as unknown as ComprobantesService,
    { estadoParaUsuario, actualizarParaUsuario } as unknown as AutorizacionesService,
    {
      pendientesParaUsuario,
      responderPregunta,
      responderEncuestaSalida,
    } as unknown as EncuestasService,
    {} as unknown as PartidosPanelService,
    {} as unknown as AccesosJugadorService,
    {} as unknown as ComunidadFotosService,
  );

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('rechaza sesiones con cara academia en endpoints de familia', async () => {
    await expect(
      controller.preguntasPendientes(sesionFamilia({ cara: 'academia' })),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      controller.estadoAutorizacion(sesionFamilia({ cara: 'academia' })),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('delega autorización Ley 1581, preguntas pendientes y respuestas con canal panel', async () => {
    await controller.estadoAutorizacion(sesionFamilia());
    expect(estadoParaUsuario).toHaveBeenCalledWith('u-padre');

    await controller.actualizarAutorizacion(sesionFamilia(), {
      autorizado: true,
      personaId: PERSONA_ID,
    });
    expect(actualizarParaUsuario).toHaveBeenCalledWith({
      usuarioId: 'u-padre',
      personaId: PERSONA_ID,
      autorizado: true,
      canal: 'panel',
    });

    await controller.preguntasPendientes(sesionFamilia());
    expect(pendientesParaUsuario).toHaveBeenCalledWith('u-padre');

    await controller.responderPregunta(sesionFamilia(), PREGUNTA_ID, {
      valorCodigo: 'mal',
      textoLibre: null,
    });
    expect(responderPregunta).toHaveBeenCalledWith({
      preguntaId: PREGUNTA_ID,
      usuarioId: 'u-padre',
      valorCodigo: 'mal',
      textoLibre: null,
      canal: 'panel',
    });

    await controller.responderEncuestaSalida(sesionFamilia(), ENCUESTA_ID, {
      motivoPrincipal: 'minutos',
      motivoOtro: null,
      disfrute: 'neutral',
      volverian: 'tal_vez',
    });
    expect(responderEncuestaSalida).toHaveBeenCalledWith({
      encuestaId: ENCUESTA_ID,
      usuarioId: 'u-padre',
      motivoPrincipal: 'minutos',
      motivoOtro: null,
      disfrute: 'neutral',
      volverian: 'tal_vez',
    });
  });
});
