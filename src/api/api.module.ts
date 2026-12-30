import { Module, type OnModuleInit } from '@nestjs/common';
import { AuthController } from '../auth/auth.controller';
import { AuthService } from '../auth/auth.service';
import { FundarAcademiaService } from '../academias/fundar-academia.service';
import { NotificadorService } from '../facturacion/notificador.service';
import { AltaAcademiaFlujo } from '../auth/alta-academia.flujo';
import { AltaAcademiaService } from '../auth/alta-academia.service';
import { ChatsService } from '../auth/chats.service';
import { ConectarChatFlujo } from '../auth/conectar-chat.flujo';
import { AutorizarIngresoFlujo } from '../auth/autorizar-ingreso.flujo';
import { PasskeysService } from '../auth/passkeys.service';
import { PUSH_COBROS, pushDeTorneo } from '../comunidad/avisos-push';
import { PushModule } from '../push/push.module';
import { CanalesService, quiereAviso } from '../push/canales.service';
import { PushService, type QuienPush, type TipoPush } from '../push/push.service';
import {
  NotificacionesController,
  NotificacionesJugadorController,
} from './notificaciones.controller';
import { AvisosWhatsappModule } from '../channels/whatsapp/avisos-whatsapp.module';
import { AvisosWhatsappService } from '../channels/whatsapp/avisos-whatsapp.service';
import { CobrosModule } from '../cobros.module';
import { CobrosService } from '../cobros/cobros.service';
import { CorreoService } from '../correo/correo.service';
import { ComprobantesService } from '../cobros/comprobantes.service';
import { ComunidadModule } from '../comunidad/comunidad.module';
import { ConversacionModule } from '../conversacion/conversacion.module';
import { FlowRegistry } from '../conversacion/flow-registry.service';
import { Router } from '../conversacion/router.service';
import { EventosDominio } from '../core/eventos-dominio/eventos-dominio.service';
import { EntrenamientosModule } from '../entrenamientos.module';
import { EstadisticasModule } from '../estadisticas.module';
import { FacturacionModule } from '../facturacion.module';
import { AccesoFamiliasService } from '../familias/acceso-familias.service';
import { AltaFamiliaFlujo } from '../familias/alta-familia.flujo';
import { AltaFamiliaService } from '../familias/alta-familia.service';
import { AvisosFamiliasService, pushDeFamilias } from '../familias/avisos-familias.service';
import { FamiliasController } from '../familias/familias.controller';
import { FamiliasService } from '../familias/familias.service';
import { IntentosCodigoService } from '../familias/intentos-codigo.service';
import { JuntarEquiposService } from '../familias/juntar-equipos.service';
import { TraspasoController } from '../familias/traspaso.controller';
import { TraspasoService } from '../familias/traspaso.service';
import {
  PlanesFamiliaController,
  PlanesPublicosFamiliaController,
} from '../familias/planes-familia.controller';
import { PlanesFamiliaService } from '../familias/planes-familia.service';
import { RachaController } from '../familias/racha.controller';
import { RachaService } from '../familias/racha.service';
import { AgenteAcademiaService } from '../ia/agente-academia.service';
import { AgenteService } from '../ia/agente.service';
import { IaModule } from '../ia/ia.module';
import { IdentidadModule } from '../identidad/identidad.module';
import { MembresiasService } from '../identidad/membresias.service';
import { InsigniasModule } from '../insignias/insignias.module';
import { InvitacionesService } from '../invitaciones/invitaciones.service';
import { OrganizacionModule } from '../organizacion.module';
import { PartidosModule } from '../partidos.module';
import { PersonalModule } from '../personal/personal.module';
import { PersonalService } from '../personal/personal.service';
import { PrivacidadModule } from '../privacidad/privacidad.module';
import { RetencionModule } from '../retencion.module';
import { EncuestasService } from '../retencion/encuestas.service';
import { TareasDiarias } from '../tareas/tareas-diarias';
import { AcademiaInvitadaService } from '../torneos/invitada.service';
import { TorneosModule } from '../torneos/torneos.module';
import { AcademiaController } from './academia.controller';
import { AccesoService } from './acceso.service';
import { AccesosJugadorService } from './accesos-jugador.service';
import { AdminCatalogoService } from './admin-catalogo.service';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';
import { AnunciosController } from './anuncios.controller';
import { AnunciosService } from './anuncios.service';
import { AutenticadoGuard } from './autenticado.guard';
import {
  AvisosFamiliaController,
  AvisosJugadorController,
  AvisosStaffController,
} from './avisos.controller';
import { AvisosStaffService } from './avisos-staff.service';
import { AvisosService } from './avisos.service';
import { CobrosApiController } from './cobros.controller';
import {
  ComunidadDenunciasController,
  ComunidadFotosController,
  ComunidadPartidosFotosController,
  ComunidadYakoController,
} from './comunidad-fotos.controller';
import { ComunicadosService } from './comunicados.service';
import { FacturacionApiController } from './facturacion.controller';
import { FamiliaController } from './familia.controller';
import { FamiliaService } from './familia.service';
import {
  FamiliarAuthController,
  FamiliarController,
  FamiliaresAcademiaController,
  FamiliaresFamiliaController,
} from './familiar.controller';
import { FamiliarGuard } from './familiar.guard';
import { FamiliaresInvitadosService } from './familiares-invitados.service';
import { FotosController } from './fotos.controller';
import { AcudientePublicoController } from './acudiente-publico.controller';
import { AcudientesService } from './acudientes.service';
import { InvitacionAcudienteFlujo } from './invitacion-acudiente.flujo';
import { IaAcademiaController } from './ia.controller';
import { FLUJO_INVITADO, InvitadoFlujo } from './invitado.flujo';
import { InsigniasController } from './insignias.controller';
import { InvitadosAuthController } from './invitados-auth.controller';
import { InvitadosService } from './invitados.service';
import { JugadorAuthController, JugadorController } from './jugador.controller';
import { JugadorGuard } from './jugador.guard';
import { JugadorService } from './jugador.service';
import {
  MuroFamiliaController,
  MuroJugadorController,
  MuroStaffController,
} from './muro.controller';
import { MuroService } from './muro.service';
import { OpenApiController } from './openapi.controller';
import { OrganizadoresController } from './organizadores.controller';
import { PagosPersonalController } from './pagos-personal.controller';
import { PanelService } from './panel.service';
import { PartidosPanelService } from './partidos-panel.service';
import {
  PartidosEquipoController,
  PartidoVivoController,
  RegistrarFamiliaController,
} from './partido-vivo.controller';
import { ListaController } from './lista.controller';
import { ListaService } from './lista.service';
import { SincronizarVivoService } from './sincronizar-vivo.service';
import { PartidoVivoService } from './partido-vivo.service';
import { PersonalController } from './personal.controller';
import { PersonalPublicoController } from './personal-publico.controller';
import { EquiposPanelService } from './equipos-panel.service';
import { PlantillaController } from './plantilla.controller';
import { PlantillaService } from './plantilla.service';
import { PrivacidadController } from './privacidad.controller';
import { RetencionApiController } from './retencion.controller';
import { SesionesService } from './sesiones.service';
import { SitioController } from './sitio.controller';
import { SitioService } from './sitio.service';
import { SuperadminGuard } from './superadmin.guard';
import { TorneoInvitacionController } from './torneo-invitacion.controller';
import { TorneoPublicoController } from './torneo-publico.controller';
import { TorneosController } from './torneos.controller';
import { YoController } from './yo.controller';

/**
 * API del panel web (`/api/v1`, Fase 2). Se apoya en los servicios del bot:
 * no duplica reglas. El panel (Next.js) habla solo con esta API, nunca con
 * la base. También registra el comando `/invitado` en el bot para gestionar
 * enlaces temporales desde Telegram.
 */
@Module({
  imports: [
    AvisosWhatsappModule,
    PushModule,
    ConversacionModule,
    IdentidadModule,
    OrganizacionModule,
    FacturacionModule,
    CobrosModule,
    EstadisticasModule,
    EntrenamientosModule,
    IaModule,
    RetencionModule,
    InsigniasModule,
    ComunidadModule,
    TorneosModule,
    PersonalModule,
    PartidosModule,
    PrivacidadModule,
  ],
  controllers: [
    YoController,
    AuthController,
    AcademiaController,
    PlantillaController,
    CobrosApiController,
    FacturacionApiController,
    FamiliaController,
    FamiliasController,
    TraspasoController,
    PlanesPublicosFamiliaController,
    PlanesFamiliaController,
    RachaController,
    FotosController,
    InsigniasController,
    IaAcademiaController,
    RetencionApiController,
    InvitadosAuthController,
    JugadorAuthController,
    JugadorController,
    MuroFamiliaController,
    MuroStaffController,
    MuroJugadorController,
    AvisosFamiliaController,
    AvisosJugadorController,
    AvisosStaffController,
    NotificacionesController,
    NotificacionesJugadorController,
    FamiliaresFamiliaController,
    FamiliaresAcademiaController,
    FamiliarAuthController,
    FamiliarController,
    TorneosController,
    TorneoInvitacionController,
    TorneoPublicoController,
    OrganizadoresController,
    PersonalController,
    PersonalPublicoController,
    AcudientePublicoController,
    PagosPersonalController,
    PrivacidadController,
    ComunidadPartidosFotosController,
    ComunidadFotosController,
    ComunidadDenunciasController,
    ComunidadYakoController,
    AnunciosController,
    SitioController,
    PartidoVivoController,
    ListaController,
    PartidosEquipoController,
    RegistrarFamiliaController,
    AdminController,
    OpenApiController,
  ],
  providers: [
    SesionesService,
    AccesoService,
    AdminService,
    AdminCatalogoService,
    SuperadminGuard,
    AuthService,
    ChatsService,
    AltaAcademiaService,
    AltaAcademiaFlujo,
    PasskeysService,
    AutorizarIngresoFlujo,
    ConectarChatFlujo,
    PanelService,
    EquiposPanelService,
    PlantillaService,
    AcudientesService,
    InvitacionAcudienteFlujo,
    PartidosPanelService,
    ComunicadosService,
    AnunciosService,
    InvitadosService,
    InvitadoFlujo,
    FamiliaService,
    AutenticadoGuard,
    AccesosJugadorService,
    JugadorService,
    JugadorGuard,
    MuroService,
    AvisosService,
    AvisosStaffService,
    FamiliaresInvitadosService,
    FamiliarGuard,
    CorreoService,
    SitioService,
    PartidoVivoService,
    ListaService,
    SincronizarVivoService,
    AccesoFamiliasService,
    AvisosFamiliasService,
    FamiliasService,
    PlanesFamiliaService,
    RachaService,
    IntentosCodigoService,
    JuntarEquiposService,
    TraspasoService,
    AltaFamiliaService,
    AltaFamiliaFlujo,
  ],
  exports: [
    SesionesService,
    InvitadosService,
    AuthService,
    ChatsService,
    AltaAcademiaService,
    AltaFamiliaService,
    PasskeysService,
    AcudientesService,
    FamiliaService,
    PartidosPanelService,
  ],
})
export class ApiModule implements OnModuleInit {
  constructor(
    private readonly registro: FlowRegistry,
    private readonly router: Router,
    private readonly invitadoFlujo: InvitadoFlujo,
    private readonly autorizarIngresoFlujo: AutorizarIngresoFlujo,
    private readonly conectarChatFlujo: ConectarChatFlujo,
    private readonly altaAcademiaFlujo: AltaAcademiaFlujo,
    private readonly altas: AltaAcademiaService,
    private readonly altaFamiliaFlujo: AltaFamiliaFlujo,
    private readonly altasFamilia: AltaFamiliaService,
    private readonly avisosFamilias: AvisosFamiliasService,
    private readonly planesFamilia: PlanesFamiliaService,
    private readonly fundacion: FundarAcademiaService,
    private readonly notificador: NotificadorService,
    private readonly invitacionAcudienteFlujo: InvitacionAcudienteFlujo,
    private readonly acudientes: AcudientesService,
    private readonly acceso: AccesoService,
    private readonly familia: FamiliaService,
    private readonly membresias: MembresiasService,
    private readonly cobros: CobrosService,
    private readonly comprobantes: ComprobantesService,
    private readonly encuestas: EncuestasService,
    private readonly agente: AgenteService,
    private readonly agenteAcademia: AgenteAcademiaService,
    private readonly invitada: AcademiaInvitadaService,
    private readonly invitaciones: InvitacionesService,
    private readonly personal: PersonalService,
    private readonly avisos: AvisosService,
    private readonly avisosStaff: AvisosStaffService,
    private readonly tareas: TareasDiarias,
    private readonly eventosDominio: EventosDominio,
    private readonly comunicados: ComunicadosService,
    private readonly anuncios: AnunciosService,
    private readonly whatsapp: AvisosWhatsappService,
    private readonly sitio: SitioService,
    private readonly push: PushService,
    private readonly canales: CanalesService,
  ) {}

  onModuleInit(): void {
    // Después de `ComunidadModule`: al avisar, los niveles, las insignias y las
    // publicaciones del partido ya están guardados.
    this.eventosDominio.alCerrarPartido((ev) => this.avisos.alCerrarPartido(ev.partidoId));
    this.eventosDominio.alCerrarPartido((ev) =>
      this.avisosStaff.alCerrarPartido(ev.partidoId, ev.equipoId),
    );
    this.eventosDominio.alCerrarPartido(async ({ partidoId, equipoId, cerradoPor, alFinal }) => {
      if (!cerradoPor || !alFinal) return;
      const invitacion = await this.avisosStaff.invitacionAlCerrar({
        partidoId,
        equipoId,
        usuarioId: cerradoPor,
      });
      if (invitacion) alFinal.push(invitacion);
    });
    this.eventosDominio.alHaberNovedadStaff((ev) => this.avisosStaff.alHaberNovedad(ev));
    this.tareas.registrarCadaHora('solicitudes_sitio', (ahora) =>
      this.sitio.enviarPendientes(ahora),
    );
    this.tareas.registrar('altas_sin_confirmar', () => this.altas.borrarSinConfirmar());
    this.tareas.registrar('altas_familia_sin_confirmar', () =>
      this.altasFamilia.borrarSinConfirmar(),
    );
    this.tareas.registrar('recordatorio_planes_familia', (hoy) =>
      this.planesFamilia.notificarPlanesPorVencer(hoy),
    );
    this.tareas.registrarCadaHora('avisos_equipos_familia', (ahora) =>
      this.avisosFamilias.enviarPendientes(ahora),
    );
    this.tareas.registrar('avisos_vencidos', () => this.avisos.borrarVencidos());
    this.tareas.registrar('avisos_staff_vencidos', () => this.avisosStaff.borrarVencidos());
    this.tareas.registrarCadaHora('avisos_staff', (ahora) =>
      this.avisosStaff.buscarNovedades(ahora),
    );
    this.tareas.registrarCadaHora('avisos_staff_por_telegram', (ahora) =>
      this.avisosStaff.enviarPendientes(ahora),
    );
    this.tareas.registrarCadaHora('avisos_del_dia', (ahora) => this.avisos.crearDelDia(ahora));
    this.tareas.registrarCadaHora('avisos_por_telegram', (ahora) =>
      this.avisos.enviarPendientes(ahora),
    );

    this.whatsapp.registrar(['partido'], (usuarioId, partidoIds) =>
      this.avisos.armarWhatsapp(usuarioId, partidoIds),
    );
    this.whatsapp.registrar(['comunicado'], (usuarioId, ids) =>
      this.comunicados.armarWhatsapp(usuarioId, ids),
    );
    this.whatsapp.registrar(['anuncio'], (usuarioId, ids) =>
      this.anuncios.armarWhatsapp(usuarioId, ids),
    );
    this.tareas.registrar('anuncios_imagenes_sueltas', () => this.anuncios.borrarSueltas());
    this.tareas.registrar('avisos_whatsapp_sin_confirmar', () =>
      this.whatsapp.liberarSinConfirmar(),
    );
    this.tareas.registrar('avisos_whatsapp_vencidos', () => this.whatsapp.borrarVencidos());
    // Después de los de Telegram, que le pasan los de partidos.
    this.tareas.registrarCadaHora('avisos_por_whatsapp', (ahora) =>
      this.whatsapp.enviarPendientes(ahora),
    );

    this.push.registrar(['aviso'], (quien, pedidos) => this.avisos.armarPush(quien, pedidos));
    this.push.registrar(['aviso_staff'], async (quien, pedidos) =>
      'usuarioId' in quien ? this.avisosStaff.armarPush(quien.usuarioId, pedidos) : [],
    );
    // Los que esperaron a la mañana: pudo apagarlos entre tanto.
    const loQuiere = async (quien: QuienPush, tipo: TipoPush) =>
      'usuarioId' in quien && quiereAviso(await this.canales.de(quien.usuarioId), tipo);
    this.push.registrar(['comunicado'], async (quien, pedidos, tipo) =>
      'usuarioId' in quien && (await loQuiere(quien, tipo))
        ? this.comunicados.armarPush(quien.usuarioId, pedidos)
        : [],
    );
    for (const tipo of ['cobro_nuevo', 'cobro_recordatorio', 'pago'] as const) {
      this.push.registrar([tipo], async (quien, pedidos) => {
        if (!('usuarioId' in quien) || !(await loQuiere(quien, tipo))) return [];
        const referencias = pedidos.map((p) => p.referencia);
        const vigentes = await this.whatsapp.vigentes(quien.usuarioId, tipo, referencias);

        return vigentes.length === 0
          ? []
          : [
              {
                referencias: vigentes.flatMap((v) => v.referencias),
                mensajes: [{ ...PUSH_COBROS[tipo], ruta: '/familia/pagos', etiqueta: tipo }],
                // Cada cobro suena, aunque diga lo mismo que el anterior.
                huella: vigentes.flatMap((v) => v.referencias).join(),
              },
            ];
      });
    }
    this.push.registrar(['torneo'], (_, pedidos) =>
      Promise.resolve(
        pedidos.flatMap(({ referencia, texto }) =>
          texto
            ? [
                {
                  referencias: [referencia],
                  mensajes: [
                    {
                      ...pushDeTorneo(texto),
                      ruta: '/familia',
                      etiqueta: `torneo:${referencia.slice(0, 16)}`,
                    },
                  ],
                },
              ]
            : [],
        ),
      ),
    );
    this.push.registrar(['familia'], (_, pedidos) =>
      Promise.resolve(
        pedidos.flatMap(({ referencia, texto }) =>
          texto
            ? [{ referencias: [referencia], mensajes: [pushDeFamilias(referencia, texto)] }]
            : [],
        ),
      ),
    );
    this.tareas.registrar('avisos_navegador_vencidos', () => this.push.borrarVencidos());
    this.tareas.registrarCadaHora('avisos_navegador', (ahora) => this.push.enviarPendientes(ahora));

    this.registro.registrar(this.invitadoFlujo.construir());
    this.registro.registrar(this.autorizarIngresoFlujo.construir());
    this.registro.registrar(this.conectarChatFlujo.construir());
    this.registro.registrar(this.altaAcademiaFlujo.construir());
    this.registro.registrar(this.altaFamiliaFlujo.construir());
    this.fundacion.alFundar((a) =>
      this.notificador.avisarEquipoYako(`Academia nueva: ${a.nombre}`),
    );
    this.registro.registrar(this.invitacionAcudienteFlujo.construir());
    this.router.registrarComando('invitado', { tipo: 'flujo', flujoId: FLUJO_INVITADO });

    // Gancho de incorporación de personal vía código `/unirme YAKO-XXXXXX`
    this.invitaciones.registrarCanjePersonal((codigo, usuarioId) =>
      this.personal.canjearPorCodigo(codigo, usuarioId),
    );

    this.invitaciones.registrarCanjeAcudiente(async (codigo, usuarioId) => {
      const res = await this.acudientes.canjear({ codigo }, usuarioId);
      return res.estado === 'no_existe' ? null : res;
    });

    // Ganchos de Fase 4C (academia invitada): API, bot, crons de cobros/encuestas y cuota IA.
    this.acceso.registrarValidadorInvitada((academiaId, ambito, equipoIds) =>
      this.invitada.evaluarBloqueoEscritura(academiaId, ambito, equipoIds),
    );
    this.membresias.registrarConsultaInvitadasSoloLectura((academiaIds) =>
      this.invitada.academiasInvitadasEnSoloLectura(academiaIds),
    );
    this.membresias.registrarValidadorInvitada((academiaId, ambito, equipoId) =>
      this.invitada.evaluarBloqueoEscritura(academiaId, ambito, equipoId),
    );
    const sinCobrosNiEncuestas = (academiaIds: readonly string[], hoy: string) =>
      this.invitada.academiasSinCobrosNiEncuestasFamilia(academiaIds, hoy);
    this.familia.registrarConsultaInvitadasSinCobros(sinCobrosNiEncuestas);
    this.cobros.registrarConsultaInvitadasSinCobros(sinCobrosNiEncuestas);
    this.comprobantes.registrarConsultaInvitadasSinCobros(sinCobrosNiEncuestas);
    this.encuestas.registrarConsultaInvitadasSinEncuestas(sinCobrosNiEncuestas);
    this.agenteAcademia.registrarCuotaInvitada((academiaId, ahora) =>
      this.invitada.cuotaIaPara(academiaId, ahora),
    );
    this.agente.registrarCuotaInvitada((equipoId, ahora) =>
      this.invitada.cuotaIaDeEquipo(equipoId, ahora),
    );
  }
}
