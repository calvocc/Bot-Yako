import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpCode,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  UseGuards,
} from '@nestjs/common';
import { and, eq } from 'drizzle-orm';
import { resumirDispositivo } from '../auth/codigo-ingreso';
import { AvisosWhatsappService } from '../channels/whatsapp/avisos-whatsapp.service';
import { DbService } from '../db/db.service';
import { identidadesUsuario } from '../db/schema';
import { CanalesService } from '../push/canales.service';
import { PushService, type QuienPush } from '../push/push.service';
import type { JugadorActivo } from './accesos-jugador.service';
import { AutenticadoGuard, Sesion } from './autenticado.guard';
import { CanalesDto, DispositivoAlDiaDto, DispositivoPushDto } from './dto';
import { Jugador, JugadorGuard } from './jugador.guard';
import type { SesionActiva } from './sesiones.service';

const datosDe = <T extends DispositivoPushDto | DispositivoAlDiaDto>(d: T) => ({
  endpoint: d.endpoint,
  p256dh: d.p256dh,
  auth: d.auth,
  instalada: d.instalada as T['instalada'],
  nombre: resumirDispositivo(d.dispositivo) ?? 'Navegador',
});

/** Por dónde quiere sus avisos cada adulto, y en qué navegadores le suenan. */
@Controller('api/v1/notificaciones')
@UseGuards(AutenticadoGuard)
export class NotificacionesController {
  constructor(
    private readonly db: DbService,
    private readonly push: PushService,
    private readonly canales: CanalesService,
    private readonly whatsapp: AvisosWhatsappService,
  ) {}

  @Get()
  async ver(@Sesion() sesion: SesionActiva) {
    const quien = adulto(sesion);
    const { usuarioId } = quien;
    const [canales, dispositivos, whatsapp, [telegram]] = await Promise.all([
      this.canales.de(usuarioId),
      this.push.dispositivos(quien, sesion.id),
      // Por WhatsApp solo se les escribe a las familias.
      sesion.cara === 'familia' ? this.whatsapp.ajustes(usuarioId) : null,
      this.db.db
        .select({ canal: identidadesUsuario.canal })
        .from(identidadesUsuario)
        .where(
          and(
            eq(identidadesUsuario.usuarioId, usuarioId),
            eq(identidadesUsuario.canal, 'telegram'),
          ),
        )
        .limit(1),
    ]);
    const enTelegram = sesion.cara === 'familia' ? canales.telegram : canales.telegramStaff;
    const porWhatsapp = Boolean(whatsapp?.disponible && whatsapp.conectado && whatsapp.activo);

    return {
      /** Para suscribir el navegador; `null` si los de Yako están apagados. */
      clave: this.push.clave,
      yako: canales.yako && dispositivos.length > 0,
      telegram: telegram ? (enTelegram ?? !porWhatsapp) : null,
      whatsapp: whatsapp?.disponible
        ? { conectado: whatsapp.conectado, activo: porWhatsapp }
        : null,
      dispositivos,
    };
  }

  @Put()
  async escoger(@Sesion() sesion: SesionActiva, @Body() cuerpo: CanalesDto) {
    const { usuarioId } = adulto(sesion);
    const { yako, telegram, whatsapp } = cuerpo;
    if (whatsapp !== undefined && sesion.cara === 'familia') {
      await this.whatsapp.activar(usuarioId, whatsapp);
    }
    await this.canales.guardar(usuarioId, {
      ...(yako === undefined ? {} : { yako }),
      ...(telegram === undefined
        ? {}
        : sesion.cara === 'familia'
          ? { telegram }
          : { telegramStaff: telegram }),
    });

    return this.ver(sesion);
  }

  @Post('dispositivos')
  async agregar(@Sesion() sesion: SesionActiva, @Body() cuerpo: DispositivoPushDto) {
    exigirActivo(this.push);
    await this.push.agregar(adulto(sesion), sesion.id, datosDe(cuerpo));

    return this.ver(sesion);
  }

  /** Al abrir Yako. `activo: false`: ese navegador ya no es de esta persona. */
  @Put('dispositivos')
  async alDia(@Sesion() sesion: SesionActiva, @Body() cuerpo: DispositivoAlDiaDto) {
    return { activo: await alDia(this.push, adulto(sesion), sesion.id, cuerpo) };
  }

  @Delete('dispositivos/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async quitar(@Sesion() sesion: SesionActiva, @Param('id', ParseUUIDPipe) id: string) {
    await quitar(this.push, adulto(sesion), id);
  }

  @Post('prueba')
  @HttpCode(HttpStatus.OK)
  async probar(@Sesion() sesion: SesionActiva) {
    // Suena en todos sus aparatos: cada uno abre los avisos de la cara que tenga.
    return { llegaron: await probar(this.push, adulto(sesion), '/ir/avisos') };
  }
}

/** Los del niño: solo en sus propios aparatos. */
@Controller('api/v1/jugador/notificaciones')
@UseGuards(JugadorGuard)
export class NotificacionesJugadorController {
  constructor(private readonly push: PushService) {}

  @Get()
  async ver(@Jugador() { personaId, accesoId }: JugadorActivo) {
    return {
      clave: this.push.clave,
      dispositivos: await this.push.dispositivos({ personaId }, accesoId),
    };
  }

  @Post('dispositivos')
  async agregar(@Jugador() jugador: JugadorActivo, @Body() cuerpo: DispositivoPushDto) {
    exigirActivo(this.push);
    const { personaId, accesoId } = jugador;
    await this.push.agregar({ personaId }, accesoId, datosDe(cuerpo));

    return this.ver(jugador);
  }

  @Put('dispositivos')
  async alDia(
    @Jugador() { personaId, accesoId }: JugadorActivo,
    @Body() cuerpo: DispositivoAlDiaDto,
  ) {
    return { activo: await alDia(this.push, { personaId }, accesoId, cuerpo) };
  }

  @Delete('dispositivos/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  async quitar(@Jugador() { personaId }: JugadorActivo, @Param('id', ParseUUIDPipe) id: string) {
    await quitar(this.push, { personaId }, id);
  }

  @Post('prueba')
  @HttpCode(HttpStatus.OK)
  async probar(@Jugador() { personaId }: JugadorActivo) {
    return { llegaron: await probar(this.push, { personaId }, '/jugador/avisos') };
  }
}

async function alDia(
  push: PushService,
  quien: QuienPush,
  sesionId: string,
  { anterior, ...d }: DispositivoAlDiaDto,
): Promise<boolean> {
  // Apagados no es lo mismo que «ya no es tuyo»: el navegador borraría su suscripción.
  exigirActivo(push);

  return push.alDia(quien, sesionId, { ...datosDe(d), anterior });
}

function exigirActivo(push: PushService): void {
  if (!push.activo) throw new NotFoundException('Los avisos de Yako están apagados');
}

async function probar(push: PushService, quien: QuienPush, ruta: string): Promise<number> {
  exigirActivo(push);
  const llegaron = await push.probar(quien, ruta);
  if (llegaron === null) {
    throw new HttpException('Espera unos segundos para otra prueba', HttpStatus.TOO_MANY_REQUESTS);
  }

  return llegaron;
}

async function quitar(push: PushService, quien: QuienPush, id: string): Promise<void> {
  if (!(await push.quitar(quien, id))) throw new NotFoundException('No encontramos ese aparato');
}

/** Un invitado con enlace mira y se va: no recibe avisos. */
function adulto(sesion: SesionActiva): { usuarioId: string } {
  if (sesion.equipoInvitadoId) {
    throw new ForbiddenException('El acceso de invitado no recibe avisos');
  }

  return { usuarioId: sesion.usuarioId };
}
