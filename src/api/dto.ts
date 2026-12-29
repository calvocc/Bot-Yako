import { Transform, Type } from 'class-transformer';
import {
  MAX_IMAGENES_ANUNCIO,
  MAX_TEXTO_ANUNCIO,
  MAX_TEXTO_IMAGEN,
  MAX_TITULO_ANUNCIO,
} from '../channels/whatsapp/anuncio-plantilla';
import { SECCIONES_INVITADO, type SeccionInvitado } from './invitado-secciones';
import { AJUSTES_STAFF, type AjusteStaff, type GrupoAviso } from '../comunidad/avisos-staff';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayNotEmpty,
  ArrayUnique,
  Equals,
  IsArray,
  IsBoolean,
  IsDefined,
  IsIn,
  IsISO8601,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateBy,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { tipoComunicadoEnum, tipoEventoEnum, tipoReaccionEnum } from '../db/schema';
import { LIMITES_FORMATO } from '../equipos/equipos.service';
import { VALOR_MAXIMO_YAKO_FAMILIA } from '../facturacion/tarifas';
import type { TipoComunicado } from './comunicados-tipos';
import { PARENTESCOS_FAMILIAR, type ParentescoFamiliar } from './familiares-invitados.service';
import { esEndpointPush } from '../push/dispositivo';
import { MAX_DIAS_INVITADO, MIN_DIAS_INVITADO } from './invitados.service';

export type TipoReaccion = (typeof tipoReaccionEnum.enumValues)[number];

/** Recorta espacios antes de validar: "   " queda vacío y no pasa `Length(1, …)`. */
const EsEndpointPush = () =>
  ValidateBy({
    name: 'esEndpointPush',
    validator: { validate: esEndpointPush, defaultMessage: () => 'Ese navegador no es válido' },
  });

const Recortar = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

export class BuscarEquiposQuery {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;
}

export class ListarNinosQuery {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;

  @IsOptional()
  @IsIn(['activos', 'salida', 'inactivos'])
  pestana?: 'activos' | 'salida' | 'inactivos';

  @IsOptional()
  @IsUUID()
  equipo?: string;

  @IsOptional()
  @IsUUID()
  categoria?: string;

  @IsOptional()
  @IsIn(['al_dia', 'mora', 'riesgo'])
  pagos?: 'al_dia' | 'mora' | 'riesgo';

  @IsOptional()
  @IsIn(['1', 'true', '0', 'false'])
  sinAcudiente?: '1' | 'true' | '0' | 'false';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  pagina?: number;
}

export class AcudienteDto {
  @Recortar()
  @IsString()
  @Length(1, 80)
  nombre!: string;

  @Recortar()
  @IsString()
  @Length(7, 25)
  celular!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  parentesco?: string | null;
}

export class AgregarAcudienteDto extends AcudienteDto {
  /** Deja de serlo el que estaba. El primero que se anota lo es sin decirlo. */
  @IsOptional()
  @IsBoolean()
  principal?: boolean;
}

export class InvitarAcudienteDto {
  /** Anula el enlace que haya y saca otro. */
  @IsOptional()
  @IsBoolean()
  nuevo?: boolean;
}

export class GuardarAcudientesDto {
  @IsArray()
  // El límite de verdad lo pone el servicio: quien ya tenía 3 o 4 los conserva.
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => AcudienteDto)
  acudientes!: AcudienteDto[];
}

export class CrearSedeDto {
  @Recortar()
  @IsString()
  @Length(1, 60)
  nombre!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  direccion?: string | null;
}

export class CrearCategoriaDto {
  @Recortar()
  @IsString()
  @Length(1, 40)
  nombre!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  orden?: number;
}

/** `null` quita la sede o la categoría; omitirla la deja como está. */
export class AsignarEquipoDto {
  @IsOptional()
  @IsUUID()
  sedeId?: string | null;

  @IsOptional()
  @IsUUID()
  categoriaId?: string | null;
}

export class TemporadaQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  temporada?: number;
}

/** Filtros de `GET /equipos/:equipoId/partidos`. */
export class PartidosEquipoQuery extends TemporadaQuery {
  /** Una competencia o `amistosos` (los partidos sin competencia). */
  @IsOptional()
  @ValidateIf((o: PartidosEquipoQuery) => o.competenciaId !== 'amistosos')
  @IsUUID()
  competenciaId?: string;
}

export class ProximosPartidosQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(60)
  dias?: number;
}

export class RecientesPartidosQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(20)
  limite?: number;
}

export class FusionarNinosDto {
  @IsUUID()
  principalId!: string;

  @IsUUID()
  duplicadoId!: string;
}

export class ActualizarEntrenamientoDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  objetivo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  ejercicios?: string | null;
}

export class FechaParam {
  @Matches(/^20\d{2}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  fecha!: string;

  // El pipe global mira todos los parámetros de la ruta.
  @IsUUID()
  equipoId!: string;
}

export class MarcaListaDto {
  @IsUUID()
  jugadorId!: string;

  @IsBoolean()
  presente!: boolean;

  /** Hace cuánto se tocó. Sin esto, nadie lo tocó. */
  @IsOptional()
  @IsInt()
  @Min(0)
  haceSegundos?: number;
}

export class GuardarListaDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(500)
  @ArrayUnique((m: MarcaListaDto) => m.jugadorId)
  @ValidateNested({ each: true })
  @Type(() => MarcaListaDto)
  marcas!: MarcaListaDto[];
}

export class AgregarEntrenamientoDto {
  @Matches(/^20\d{2}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  desde!: string;

  /** 0 = domingo. Sin días, es solo esa fecha. */
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  dias?: number[];

  @IsOptional()
  @IsString()
  @MaxLength(300)
  objetivo?: string | null;
}

export class DestinoComunicadoDto {
  @IsIn(['academia', 'sede', 'categoria', 'equipo'])
  alcance!: 'academia' | 'sede' | 'categoria' | 'equipo';

  @IsOptional()
  @IsUUID()
  sedeId?: string;

  @IsOptional()
  @IsUUID()
  categoriaId?: string;

  @IsOptional()
  @IsUUID()
  equipoId?: string;

  /** Solo al acudiente principal de cada niño, y no a todos. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  soloPrincipal?: boolean;
}

export class CrearComunicadoDto extends DestinoComunicadoDto {
  @IsIn(tipoComunicadoEnum.enumValues)
  tipo!: TipoComunicado;

  /** Los campos de ese tipo: los valida `leerDatos`. */
  @IsObject()
  datos!: Record<string, unknown>;
}

export class ImagenAnuncioDto {
  @IsUUID()
  id!: string;

  /** Solo en el carrusel. */
  @IsOptional()
  @Recortar()
  @IsString()
  @MaxLength(MAX_TEXTO_IMAGEN)
  texto?: string;
}

export class CrearAnuncioDto extends DestinoComunicadoDto {
  @Recortar()
  @IsString()
  @Length(1, MAX_TITULO_ANUNCIO)
  titulo!: string;

  @Recortar()
  @IsString()
  @Length(1, MAX_TEXTO_ANUNCIO)
  texto!: string;

  /** Una, o de 2 a 5 para el carrusel. */
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_IMAGENES_ANUNCIO)
  @ValidateNested({ each: true })
  @Type(() => ImagenAnuncioDto)
  imagenes!: ImagenAnuncioDto[];

  /** «Las imágenes son nuestras. Si sale un niño, su familia lo autorizó.» */
  @Equals(true, { message: 'Confirma que puedes usar las imágenes' })
  derechos!: boolean;
}

export class PedirPaqueteDto {
  @IsInt()
  @Min(1)
  mensajes!: number;
}

export class CrearInvitadoDto {
  @IsUUID()
  equipoId!: string;

  @Recortar()
  @IsString()
  @Length(1, 80)
  nombre!: string;

  @IsInt()
  @Min(MIN_DIAS_INVITADO)
  @Max(MAX_DIAS_INVITADO)
  dias!: number;

  /** Qué ve del equipo. Sin esto, todo (como los enlaces del bot). */
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SECCIONES_INVITADO.length)
  @IsIn(SECCIONES_INVITADO, { each: true })
  secciones?: SeccionInvitado[];
}

export class CanjearInvitadoDto {
  @Recortar()
  @IsString()
  @Length(43, 43)
  token!: string;
}

/** El enlace que abre el niño, para verlo antes de entrar o para entrar. */
export class EnlaceJugadorDto {
  @Recortar()
  @IsString()
  @Length(43, 43)
  token!: string;
}

/** El acudiente autoriza (Ley 1581) que su hijo entre a su propia vista. */
export class DarAccesoJugadorDto {
  @Equals(true, { message: 'Se requiere tu autorización para darle acceso a tu hijo' })
  autorizado!: boolean;
}

/** El acudiente invita a un familiar a seguir a su hijo y autoriza (Ley 1581) lo que verá. */
export class InvitarFamiliarDto {
  @Recortar()
  @IsString()
  @Length(2, 60)
  nombre!: string;

  @IsIn(PARENTESCOS_FAMILIAR)
  parentesco!: ParentescoFamiliar;

  @Equals(true, { message: 'Se requiere tu autorización para que esta persona vea a tu hijo' })
  autorizado!: boolean;
}

export class QuitarFamiliarDto {
  @Recortar()
  @IsString()
  @Length(3, 300)
  motivo!: string;
}

/** El familiar entra con su enlace y se compromete a no reenviar ni publicar las fotos. */
export class EntrarFamiliarDto extends EnlaceJugadorDto {
  @Equals(true, { message: 'Para entrar debes aceptar no reenviar ni publicar las fotos' })
  compromiso!: boolean;
}

export class ProntoPagoDto {
  @IsInt()
  @Min(1)
  @Max(50)
  porcentaje!: number;

  @IsInt()
  @Min(1)
  @Max(28)
  hastaDia!: number;
}

export class ConfigurarCobrosDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  valorMensualidad?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(28)
  diaVencimiento?: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => ProntoPagoDto)
  prontoPago?: ProntoPagoDto | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  instruccionesPago?: string | null;

  @IsOptional()
  @IsBoolean()
  sumarValorYako?: boolean;

  @IsOptional()
  @ValidateIf((_, value: unknown) => value !== null)
  @IsInt()
  @Min(1)
  @Max(VALOR_MAXIMO_YAKO_FAMILIA)
  valorYakoFamilia?: number | null;
}

export class ValorEquipoDto {
  @ValidateIf((_, value: unknown) => value !== null)
  @IsInt()
  @Min(1)
  valor!: number | null;
}

export class DescuentoNinoDto {
  @ValidateIf((_, value: unknown) => value !== null)
  @IsIn(['beca', 'porcentaje', 'valor_fijo'])
  tipo!: 'beca' | 'porcentaje' | 'valor_fijo' | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  valor?: number | null;
}

export class CobroPuntualDto {
  @IsIn(['matricula', 'uniforme', 'torneo', 'viaje', 'otro'])
  concepto!: 'matricula' | 'uniforme' | 'torneo' | 'viaje' | 'otro';

  @IsOptional()
  @Recortar()
  @IsString()
  @MaxLength(100)
  descripcion?: string | null;

  @IsInt()
  @Min(1)
  valor!: number;

  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  venceEn!: string;

  @IsIn(['academia', 'equipo', 'nino'])
  alcance!: 'academia' | 'equipo' | 'nino';

  @IsOptional()
  @IsUUID()
  equipoId?: string;

  @IsOptional()
  @IsUUID()
  personaId?: string;

  @IsOptional()
  @IsUUID()
  solicitud?: string;
}

export class RegistrarPagoCobroDto {
  @IsInt()
  @Min(1)
  monto!: number;

  @IsIn(['efectivo', 'transferencia', 'otro'])
  medio!: 'efectivo' | 'transferencia' | 'otro';

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fecha?: string;

  @IsOptional()
  @Recortar()
  @IsString()
  @MaxLength(120)
  referencia?: string | null;
}

export class AnularCuentaCobroDto {
  @IsIn(['no_cobrar', 'reemitir'])
  motivo!: 'no_cobrar' | 'reemitir';
}

export class ActualizarFotoDto {
  @ValidateIf((_, value: unknown) => value !== null)
  @Recortar()
  @IsString()
  @MaxLength(500)
  fotoUrl!: string | null;

  @IsBoolean()
  autorizado!: boolean;
}

export class IntercambioIaDto {
  @IsString()
  @Length(1, 500)
  pregunta!: string;

  @IsString()
  @Length(1, 4000)
  respuesta!: string;
}

export class PreguntarIaAcademiaDto {
  @Recortar()
  @IsString()
  @Length(1, 500)
  pregunta!: string;

  @IsOptional()
  @IsInt()
  @Min(2020)
  @Max(2100)
  temporada?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(2)
  @ValidateNested({ each: true })
  @Type(() => IntercambioIaDto)
  anteriores?: IntercambioIaDto[];
}

export class CalificarIaAcademiaDto {
  @IsIn([1, -1])
  calificacion!: 1 | -1;
}

export class RegistrarSeguimientoRetencionDto {
  @Recortar()
  @IsString()
  @Length(2, 500)
  nota!: string;
}

export class ConfigurarRetencionDto {
  @IsOptional()
  @IsBoolean()
  activo?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10)
  maxPreguntasMes?: number;

  @IsOptional()
  @IsBoolean()
  vozNinoActiva?: boolean;

  @IsOptional()
  @IsBoolean()
  encuestaSalidaActiva?: boolean;

  @IsOptional()
  @IsBoolean()
  entrenadorVeRespuestas?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(90)
  diasMoraAlerta?: number;

  @IsOptional()
  @IsInt()
  @Min(10)
  @Max(95)
  pctAsistenciaAlerta?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(15)
  partidosSinMinutosAlerta?: number;
}

export class ActualizarAutorizacionFamiliaDto {
  @IsBoolean()
  autorizado!: boolean;

  @IsOptional()
  @IsUUID()
  personaId?: string;
}

export class NombreEnEquipoDto {
  @IsBoolean()
  visible!: boolean;
}

/** Página del muro: las publicaciones anteriores a esta. */
export class MuroQuery {
  @IsOptional()
  @IsUUID()
  antesDe?: string;
}

export class AvisosVistosDto {
  /** El `leidoEn` que trajo la lista: lo que llegó después sigue como nuevo. */
  @IsISO8601({ strict: true })
  hasta!: string;
}

export class AvisosStaffQuery extends MuroQuery {
  @IsOptional()
  @IsIn(['deportivo', 'familias', 'finanzas', 'academia'])
  grupo?: GrupoAviso;
}

export class AjusteAvisoStaffDto {
  @IsIn(AJUSTES_STAFF)
  id!: AjusteStaff;

  @IsBoolean()
  activo!: boolean;
}

export class AjustesWhatsappDto {
  /** Si quiere avisos por WhatsApp. Sin esto, queda como estaba. */
  @IsOptional()
  @IsBoolean()
  activo?: boolean;

  @IsBoolean()
  partido!: boolean;

  @IsBoolean()
  cobros!: boolean;

  @IsBoolean()
  comunicados!: boolean;

  /** Publicidad. Sin esto, queda como estaba. */
  @IsOptional()
  @IsBoolean()
  anuncios?: boolean;
}

export class AjustesAvisosDto {
  @IsBoolean()
  partido!: boolean;

  @IsBoolean()
  dia!: boolean;

  /** En Telegram y en los navegadores. Sin ellos quedan como estaban. */
  @IsOptional()
  @IsBoolean()
  cobros?: boolean;

  @IsOptional()
  @IsBoolean()
  comunicados?: boolean;

  /** Sin esto, lo de WhatsApp queda como estaba. */
  @IsOptional()
  @ValidateNested()
  @Type(() => AjustesWhatsappDto)
  whatsapp?: AjustesWhatsappDto;
}

/** Por dónde quiere sus avisos. El que no venga queda como estaba. */
export class CanalesDto {
  @IsOptional()
  @IsBoolean()
  yako?: boolean;

  @IsOptional()
  @IsBoolean()
  telegram?: boolean;

  @IsOptional()
  @IsBoolean()
  whatsapp?: boolean;
}

/** La suscripción que da el navegador (`PushSubscription`). */
class SuscripcionPushDto {
  @EsEndpointPush()
  endpoint!: string;

  @Matches(/^[A-Za-z0-9_-]{87}=?$/)
  p256dh!: string;

  @Matches(/^[A-Za-z0-9_-]{22}(==)?$/)
  auth!: string;

  /** Su `User-Agent`: solo se guarda "Chrome en Android". */
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  dispositivo?: string;
}

export class DispositivoPushDto extends SuscripcionPushDto {
  @IsBoolean()
  instalada!: boolean;
}

export class DispositivoAlDiaDto extends SuscripcionPushDto {
  /** Sin esto queda como estaba: el service worker no sabe si Yako está instalado. */
  @IsOptional()
  @IsBoolean()
  instalada?: boolean;

  /** La dirección que tenía antes, si el navegador la cambió. */
  @IsOptional()
  @EsEndpointPush()
  anterior?: string;
}

export class ReaccionDto {
  /** `null` quita la reacción. */
  @ValidateIf((dto: ReaccionDto) => dto.tipo !== null)
  @IsIn(tipoReaccionEnum.enumValues)
  tipo!: TipoReaccion | null;
}

export class AutorizarMuroDto {
  @IsBoolean()
  autorizado!: boolean;
}

/** La autorización que el acudiente ya firmó en la matrícula. */
export class RegistrarAutorizacionMuroDto {
  @Recortar()
  @IsString()
  @Length(3, 120)
  firmadaPor!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha va como aaaa-mm-dd' })
  fechaFirma!: string;

  @Equals(true, { message: 'Confirma que tienes la autorización firmada' })
  confirmado!: boolean;
}

export class UmbralesInsigniasDto {
  @IsInt()
  @Min(1)
  @Max(100)
  plata!: number;

  @IsInt()
  @Min(1)
  @Max(100)
  oro!: number;

  @IsInt()
  @Min(1)
  @Max(100)
  platino!: number;

  @IsInt()
  @Min(1)
  @Max(100)
  diamante!: number;
}

export class ConfigurarInsigniasDto {
  @IsOptional()
  @IsBoolean()
  rankingActivo?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => UmbralesInsigniasDto)
  umbrales?: UmbralesInsigniasDto;

  /** Lo valida `valoresSchema` en el servicio. */
  @IsOptional()
  @IsObject()
  puntos?: Record<string, unknown>;
}

export class ResponderPreguntaFamiliaDto {
  @Recortar()
  @IsString()
  @Length(1, 40)
  valorCodigo!: string;

  @IsOptional()
  @Recortar()
  @IsString()
  @MaxLength(500)
  textoLibre?: string | null;
}

export class ResponderEncuestaSalidaDto {
  @Recortar()
  @IsString()
  @Length(1, 40)
  motivoPrincipal!: string;

  @IsOptional()
  @Recortar()
  @IsString()
  @MaxLength(400)
  motivoOtro?: string | null;

  @Recortar()
  @IsString()
  @Length(1, 40)
  disfrute!: string;

  @Recortar()
  @IsString()
  @Length(1, 40)
  volverian!: string;
}

export class LeerPartidoDto {
  @Recortar()
  @IsString()
  @Length(3, 300)
  texto!: string;
}

export class CrearPartidoDto {
  @Recortar()
  @IsString()
  @Length(1, 60)
  rival!: string;

  @Matches(/^20\d{2}-\d{2}-\d{2}$/)
  @IsISO8601({ strict: true })
  fecha!: string;

  /** Sin ninguna de las dos es un amistoso. */
  @IsOptional()
  @IsUUID()
  competenciaId?: string | null;

  @IsOptional()
  @Recortar()
  @IsString()
  @MaxLength(60)
  competenciaNueva?: string | null;

  @IsInt()
  @Min(LIMITES_FORMATO.tiemposMin)
  @Max(LIMITES_FORMATO.tiemposMax)
  tiempos!: number;

  @IsInt()
  @Min(LIMITES_FORMATO.minutosMin)
  @Max(LIMITES_FORMATO.minutosMax)
  minutos!: number;
}

export class ColaboradoresQuery {
  @IsOptional()
  @IsUUID()
  partidoId?: string;
}

export class EscogerColaboradorDto {
  @IsUUID()
  usuarioId!: string;

  /** Sin partido, es para toda la temporada. */
  @IsOptional()
  @IsUUID()
  partidoId?: string | null;

  /** Con partido: para todos los de la temporada en la que se juega ese. */
  @IsOptional()
  @IsBoolean()
  todaLaTemporada?: boolean;
}

export class TitularesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(40)
  @IsUUID(undefined, { each: true })
  jugadorIds!: string[];
}

export class AjustarParticipantesDto {
  @IsArray()
  @ArrayMaxSize(60)
  @IsUUID(undefined, { each: true })
  agregar!: string[];

  @IsArray()
  @ArrayMaxSize(60)
  @IsUUID(undefined, { each: true })
  quitar!: string[];
}

export class TiempoVivoDto {
  @IsInt()
  @Min(1)
  @Max(LIMITES_FORMATO.tiemposMax)
  numero!: number;
}

export class EventoVivoDto {
  /** Lo pone el celular: así reenviarlo no lo repite. */
  @IsUUID()
  id!: string;

  @IsIn(tipoEventoEnum.enumValues)
  tipo!: (typeof tipoEventoEnum.enumValues)[number];

  @IsIn(['propio', 'rival'])
  equipoOrigen!: 'propio' | 'rival';

  @IsOptional()
  @IsUUID()
  jugadorId?: string | null;

  @IsOptional()
  @IsUUID()
  jugadorEntraId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(604_800)
  haceSegundos?: number;

  @IsOptional()
  @IsBoolean()
  forzar?: boolean;
}

export class CambiarJugadorDto {
  @IsUUID()
  jugadorId!: string;
}

/** Lo más viejo que se recibe de un celular que estuvo sin señal. */
const MAX_HACE_MS = 30 * 24 * 3_600_000;

class EventoDePasoDto {
  @IsUUID()
  id!: string;

  @IsIn(tipoEventoEnum.enumValues)
  tipo!: (typeof tipoEventoEnum.enumValues)[number];

  @IsIn(['propio', 'rival'])
  equipoOrigen!: 'propio' | 'rival';

  @IsOptional()
  @IsUUID()
  jugadorId?: string | null;

  @IsOptional()
  @IsUUID()
  jugadorEntraId?: string | null;

  /** Lo de otras personas que ya veía al tocar este. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(300)
  @IsUUID(undefined, { each: true })
  vistos?: string[];
}

class MarcadorDePasoDto {
  @IsInt()
  @Min(0)
  @Max(99)
  propio!: number;

  @IsInt()
  @Min(0)
  @Max(99)
  rival!: number;

  @IsInt()
  @Min(0)
  vistoPropio!: number;

  @IsInt()
  @Min(0)
  vistoRival!: number;
}

const PASOS = [
  'titulares',
  'iniciar',
  'empezar_tiempo',
  'fin_tiempo',
  'evento',
  'borrar',
  'cerrar',
] as const;

/** Cada paso exige solo lo suyo; lo demás se ignora. */
class PasoVivoDto {
  @IsIn(PASOS)
  paso!: (typeof PASOS)[number];

  @IsInt()
  @Min(0)
  @Max(MAX_HACE_MS)
  haceMs!: number;

  @ValidateIf((p: PasoVivoDto) => p.paso === 'titulares')
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID(undefined, { each: true })
  jugadorIds?: string[];

  @ValidateIf((p: PasoVivoDto) => p.paso === 'empezar_tiempo' || p.paso === 'fin_tiempo')
  @IsInt()
  @Min(1)
  @Max(LIMITES_FORMATO.tiemposMax)
  numero?: number;

  @ValidateIf((p: PasoVivoDto) => p.paso === 'evento')
  @IsDefined()
  @ValidateNested()
  @Type(() => EventoDePasoDto)
  evento?: EventoDePasoDto;

  @ValidateIf((p: PasoVivoDto) => p.paso === 'borrar')
  @IsUUID()
  eventoId?: string;

  @ValidateIf((p: PasoVivoDto) => p.paso === 'cerrar')
  @IsDefined()
  @ValidateNested()
  @Type(() => MarcadorDePasoDto)
  marcador?: MarcadorDePasoDto;
}

export class SincronizarVivoDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => PasoVivoDto)
  pasos!: PasoVivoDto[];
}

export class DecidirRepetidoDto {
  @IsBoolean()
  esElMismo!: boolean;
}

export class CerrarPartidoDto {
  /** Lo que sumaban los goles en su pantalla: si ya cambió, no se cierra. */
  @IsOptional()
  @IsInt()
  @Min(0)
  vistoPropio?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  vistoRival?: number;

  @IsInt()
  @Min(0)
  @Max(99)
  propio!: number;

  @IsInt()
  @Min(0)
  @Max(99)
  rival!: number;
}
