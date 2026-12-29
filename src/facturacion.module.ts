import { Module, type OnModuleInit } from '@nestjs/common';
import { AvisosWhatsappModule } from './channels/whatsapp/avisos-whatsapp.module';
import { ConversacionModule } from './conversacion/conversacion.module';
import { COMANDOS, type DefinicionComando } from './conversacion/comandos';
import { FlowRegistry } from './conversacion/flow-registry.service';
import { Router } from './conversacion/router.service';
import { AlertaCambiosService } from './facturacion/alerta-cambios.service';
import { FacturacionFlujo, FLUJO_FACTURACION } from './facturacion/facturacion.flujo';
import { FacturacionService } from './facturacion/facturacion.service';
import { NotificadorService } from './facturacion/notificador.service';
import { PushModule } from './push/push.module';
import { PaquetesAnunciosService } from './facturacion/paquetes-anuncios.service';
import { MembresiasService } from './identidad/membresias.service';
import { OrganizacionModule } from './organizacion.module';
import { CorridaDiariaService } from './tareas/corrida-diaria.service';
import { RelojTareas } from './tareas/reloj-tareas';
import { TareasController } from './tareas/tareas.controller';
import { TareasDiarias } from './tareas/tareas-diarias';
import { textos } from './textos/facturacion';

/**
 * Comandos que siguen andando en solo lectura aunque escriban: los que sirven
 * para salir de ella (`/facturacion`), administrar a quién se cobra
 * (`/ninos`) y consultar (`/alertas` es de editor y `/cartera` de admin, pero
 * solo leen).
 */
const PERMITIDOS_EN_SOLO_LECTURA = new Set([
  'facturacion',
  'ninos',
  'alertas',
  'cartera',
  'academia',
]);

const ROL_DE = new Map<string, DefinicionComando['rolMinimo']>(
  COMANDOS.map((c) => [c.nombre, c.rolMinimo]),
);

/**
 * Facturación de Yako a las academias: cuentas, facturas mensuales, pago
 * manual, `/facturacion`, la tarea diaria y el modo solo lectura.
 */
@Module({
  imports: [AvisosWhatsappModule, ConversacionModule, OrganizacionModule, PushModule],
  controllers: [TareasController],
  providers: [
    FacturacionService,
    AlertaCambiosService,
    NotificadorService,
    PaquetesAnunciosService,
    FacturacionFlujo,
    TareasDiarias,
    CorridaDiariaService,
    RelojTareas,
  ],
  exports: [
    FacturacionService,
    AlertaCambiosService,
    NotificadorService,
    PaquetesAnunciosService,
    TareasDiarias,
  ],
})
export class FacturacionModule implements OnModuleInit {
  constructor(
    private readonly registro: FlowRegistry,
    private readonly router: Router,
    private readonly membresias: MembresiasService,
    private readonly facturacion: FacturacionService,
    private readonly alertasCambios: AlertaCambiosService,
    private readonly tareas: TareasDiarias,
    private readonly flujo: FacturacionFlujo,
  ) {}

  onModuleInit(): void {
    this.registro.registrar(this.flujo.construir());
    this.router.registrarComando('facturacion', { tipo: 'flujo', flujoId: FLUJO_FACTURACION });
    this.tareas.registrar('alertas_cambios_estado', (hoy) =>
      this.alertasCambios.revisarCambiosRepetidos(hoy),
    );

    this.membresias.registrarConsultaSoloLectura((ids) =>
      this.facturacion.academiasEnSoloLectura(ids),
    );

    // Un comando que escribe, de alguien cuyas academias están TODAS en solo
    // lectura, se responde con el aviso. Si alguna está al día, el selector
    // de equipo ya deja afuera las bloqueadas.
    this.router.registrarGuardia(async (comando, usuarioId) => {
      const rol = ROL_DE.get(comando);

      if (!usuarioId || (rol !== 'editor' && rol !== 'admin')) return null;
      if (PERMITIDOS_EN_SOLO_LECTURA.has(comando)) return null;

      const todos = await this.membresias.equiposDe(usuarioId, rol);

      if (todos.length === 0) return null;

      const libres = await this.membresias.equiposParaEscribir(usuarioId, rol);

      return libres.length === 0 ? { texto: textos.bloqueado() } : null;
    });
  }
}
