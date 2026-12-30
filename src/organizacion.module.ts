import { Module, type OnModuleInit } from '@nestjs/common';
import { AcademiasService } from './academias/academias.service';
import { FundarAcademiaService } from './academias/fundar-academia.service';
import { CLAVE_CODIGO_INGRESO } from './auth/autorizar-ingreso.flujo';
import {
  codigoAltaDesdeDeepLink,
  codigoFamiliaDesdeDeepLink,
  codigoConectarDesdeDeepLink,
  codigoIngresoDesdeDeepLink,
  FLUJO_ALTA_ACADEMIA,
  FLUJO_ALTA_FAMILIA,
  FLUJO_AUTORIZAR_INGRESO,
  FLUJO_CONECTAR_CHAT,
} from './auth/codigo-ingreso';
import { FLUJO_INVITACION_ACUDIENTE, leerEnlaceAcudiente } from './api/acudiente-invitacion';
import { EquiposHandler } from './equipos/equipos.handler';
import { EquiposService } from './equipos/equipos.service';
import { FLUJO_NUEVO_EQUIPO, NuevoEquipoFlujo } from './equipos/nuevo-equipo.flujo';
import { ConversacionModule } from './conversacion/conversacion.module';
import { FlowRegistry } from './conversacion/flow-registry.service';
import { Router } from './conversacion/router.service';
import { PermisosFlujo, FLUJO_PERMISOS } from './identidad/permisos.flujo';
import { FLUJO_INVITAR, InvitarFlujo } from './invitaciones/invitar.flujo';
import { FLUJO_INVITAR_JUGADOR, InvitarJugadorFlujo } from './invitaciones/invitar-jugador.flujo';
import { InvitacionesService } from './invitaciones/invitaciones.service';
import { MisHijosHandler } from './invitaciones/mis-hijos.handler';
import { FLUJO_UNIRME, UnirmeFlujo } from './invitaciones/unirme.flujo';
import { FLUJO_EDITAR_JUGADOR, EditarJugadorFlujo } from './jugadores/editar-jugador.flujo';
import { JugadoresService } from './jugadores/jugadores.service';
import { FLUJO_PLANTILLA, PlantillaFlujo } from './jugadores/plantilla.flujo';
import { FLUJO_NINOS, NinosFlujo } from './ninos/ninos.flujo';
import { NinosService } from './ninos/ninos.service';
import { FLUJO_ONBOARDING, OnboardingFlujo } from './onboarding/onboarding.flujo';
import { codigoDesdeDeepLink } from './invitaciones/invitaciones.service';

/**
 * Academia, equipos, jugadores, invitaciones y permisos: todo lo que existe
 * antes del primer partido.
 *
 * Registra sus flujos y comandos al arrancar, que es lo que además los hace
 * aparecer en /ayuda y en el menú de Telegram.
 */
@Module({
  imports: [ConversacionModule],
  providers: [
    AcademiasService,
    FundarAcademiaService,
    EquiposService,
    EquiposHandler,
    JugadoresService,
    InvitacionesService,
    OnboardingFlujo,
    NuevoEquipoFlujo,
    PlantillaFlujo,
    EditarJugadorFlujo,
    InvitarFlujo,
    InvitarJugadorFlujo,
    MisHijosHandler,
    UnirmeFlujo,
    NinosService,
    NinosFlujo,
  ],
  exports: [
    FundarAcademiaService,
    AcademiasService,
    EquiposService,
    JugadoresService,
    InvitacionesService,
    NinosService,
  ],
})
export class OrganizacionModule implements OnModuleInit {
  constructor(
    private readonly registro: FlowRegistry,
    private readonly router: Router,
    private readonly onboarding: OnboardingFlujo,
    private readonly nuevoEquipo: NuevoEquipoFlujo,
    private readonly plantilla: PlantillaFlujo,
    private readonly editarJugador: EditarJugadorFlujo,
    private readonly invitar: InvitarFlujo,
    private readonly invitarJugador: InvitarJugadorFlujo,
    private readonly misHijosHandler: MisHijosHandler,
    private readonly unirme: UnirmeFlujo,
    private readonly permisos: PermisosFlujo,
    private readonly ninos: NinosFlujo,
    private readonly equiposHandler: EquiposHandler,
  ) {}

  onModuleInit(): void {
    this.registro.registrar(this.onboarding.construir());
    this.registro.registrar(this.nuevoEquipo.construir());
    this.registro.registrar(this.plantilla.construir());
    this.registro.registrar(this.editarJugador.construir());
    this.registro.registrar(this.invitar.construir());
    this.registro.registrar(this.invitarJugador.construir());
    this.registro.registrar(this.unirme.construir());
    this.registro.registrar(this.permisos.construir());
    this.registro.registrar(this.ninos.construir());

    // `/start` admite seis deep links:
    // - `t.me/Bot?start=acu_XXX_YYY`: quien fue invitado (acudiente o personal) confirma y entra al panel.
    // - `t.me/Bot?start=aca_XXX`: confirma la academia que pidió crear en la página principal.
    // - `t.me/Bot?start=fam_XXX`: confirma el equipo de una familia, o su entrada con código.
    // - `t.me/Bot?start=con_XXX`: suma este Telegram a la cuenta que lo pidió en el panel.
    // - `t.me/Bot?start=login_XXX`: abre confirmación con botón para el panel web.
    // - `t.me/Bot?start=inv_XXX`: canjea invitación a equipo/jugador en onboarding.
    this.router.registrarComando('start', {
      tipo: 'respuesta',
      ejecutar: (ctx) => {
        const codigoIngreso = ctx.argumento ? codigoIngresoDesdeDeepLink(ctx.argumento) : null;

        if (codigoIngreso) {
          return Promise.resolve({
            tipo: 'delegar' as const,
            flujoId: FLUJO_AUTORIZAR_INGRESO,
            datos: { [CLAVE_CODIGO_INGRESO]: codigoIngreso },
          });
        }

        const conectar = ctx.argumento ? codigoConectarDesdeDeepLink(ctx.argumento) : null;

        if (conectar) {
          return Promise.resolve({
            tipo: 'delegar' as const,
            flujoId: FLUJO_CONECTAR_CHAT,
            datos: { codigoConectar: conectar },
          });
        }

        const alta = ctx.argumento ? codigoAltaDesdeDeepLink(ctx.argumento) : null;

        if (alta) {
          return Promise.resolve({
            tipo: 'delegar' as const,
            flujoId: FLUJO_ALTA_ACADEMIA,
            datos: { codigoAlta: alta },
          });
        }

        const familia = ctx.argumento ? codigoFamiliaDesdeDeepLink(ctx.argumento) : null;

        if (familia) {
          return Promise.resolve({
            tipo: 'delegar' as const,
            flujoId: FLUJO_ALTA_FAMILIA,
            datos: { codigoAlta: familia },
          });
        }

        const acudiente = ctx.argumento ? leerEnlaceAcudiente(ctx.argumento) : null;

        if (acudiente) {
          return Promise.resolve({
            tipo: 'delegar' as const,
            flujoId: FLUJO_INVITACION_ACUDIENTE,
            datos: { ...acudiente },
          });
        }

        const codigo = ctx.argumento ? codigoDesdeDeepLink(ctx.argumento) : null;

        return Promise.resolve({
          tipo: 'delegar' as const,
          flujoId: FLUJO_ONBOARDING,
          datos: codigo ? { codigoInvitacion: codigo } : {},
        });
      },
    });

    this.router.registrarComando('nuevoequipo', { tipo: 'flujo', flujoId: FLUJO_NUEVO_EQUIPO });
    this.router.registrarComando('plantilla', { tipo: 'flujo', flujoId: FLUJO_PLANTILLA });
    this.router.registrarComando('editarjugador', {
      tipo: 'flujo',
      flujoId: FLUJO_EDITAR_JUGADOR,
    });
    this.router.registrarComando('invitar', { tipo: 'flujo', flujoId: FLUJO_INVITAR });
    this.router.registrarComando('invitarjugador', {
      tipo: 'flujo',
      flujoId: FLUJO_INVITAR_JUGADOR,
    });
    this.router.registrarComando('permisos', { tipo: 'flujo', flujoId: FLUJO_PERMISOS });
    this.router.registrarComando('ninos', { tipo: 'flujo', flujoId: FLUJO_NINOS });

    // `/unirme CODIGO` responde de una; sin argumento abre el flujo.
    this.router.registrarComando('unirme', {
      tipo: 'respuesta',
      ejecutar: async (ctx, usuarioId) => {
        const directo = await this.unirme.manejarDirecto(ctx, usuarioId);
        return directo ?? { tipo: 'delegar' as const, flujoId: FLUJO_UNIRME };
      },
    });

    this.router.registrarComando('equipos', {
      tipo: 'respuesta',
      ejecutar: (_ctx, usuarioId) => this.equiposHandler.listar(usuarioId),
    });

    this.router.registrarComando('mishijos', {
      tipo: 'respuesta',
      ejecutar: (_ctx, usuarioId) => this.misHijosHandler.listar(usuarioId),
    });
  }
}
