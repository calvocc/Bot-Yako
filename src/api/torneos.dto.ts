import { Transform, Type } from 'class-transformer';
import { DIAS } from '../torneos/calendario/disponibilidad';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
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
  IsDefined,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

/** DTO de Campeonatos (Fase 4, `/api/v1/torneos*`). */

const Recortar = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));
const FECHA = /^\d{4}-\d{2}-\d{2}$/;
const MENSAJE_FECHA = { message: 'La fecha va como AAAA-MM-DD' };

export class DuenoQuery {
  @IsOptional()
  @IsUUID()
  academiaId?: string;

  @IsOptional()
  @IsUUID()
  organizadorId?: string;
}

class DatosTorneoBase {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  descripcion?: string | null;

  @IsOptional()
  @Matches(FECHA, MENSAJE_FECHA)
  fechaInicio?: string | null;

  @IsOptional()
  @Matches(FECHA, MENSAJE_FECHA)
  fechaFin?: string | null;

  /** Días de la semana en que se juega (`domingo`…`sabado`); vacío o null = sin marcar. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @ArrayUnique()
  @IsIn(DIAS, { each: true })
  diasJuego?: string[] | null;

  @IsOptional()
  @IsString()
  @MaxLength(20000)
  reglamento?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  premiacion?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  instruccionesPago?: string | null;

  @IsOptional()
  @IsBoolean()
  inscripcionAbierta?: boolean;
}

export class CrearTorneoDto extends DatosTorneoBase {
  @IsOptional()
  @IsUUID()
  academiaId?: string;

  @IsOptional()
  @IsUUID()
  organizadorId?: string;

  @Recortar()
  @IsString()
  @Length(1, 120)
  nombre!: string;

  /** Copia sedes, categorías y formatos de un torneo anterior. */
  @IsOptional()
  @IsUUID()
  desdeTorneoId?: string;

  /** Plantilla propia con la que arrancan en el paso 3 las categorías sin formato. */
  @IsOptional()
  @IsUUID()
  desdePlantillaId?: string;
}

export class ActualizarTorneoDto extends DatosTorneoBase {
  @IsOptional()
  @Recortar()
  @IsString()
  @Length(1, 120)
  nombre?: string;

  @IsOptional()
  @IsBoolean()
  paginaPublica?: boolean;

  @IsOptional()
  @IsBoolean()
  mostrarJugadoresPublico?: boolean;

  @IsOptional()
  @IsIn(['borrador', 'inscripcion', 'cancelado'])
  estado?: 'borrador' | 'inscripcion' | 'cancelado';

  /** Cambia la plantilla del torneo; null la quita. */
  @IsOptional()
  @IsUUID()
  plantillaId?: string | null;
}

export class AgregarCanchasDto {
  @Recortar()
  @IsString()
  @Length(1, 80)
  sede!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  direccion?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @Length(1, 40, { each: true })
  canchas!: string[];
}

class DatosCategoriaBase {
  @IsOptional()
  @IsInt()
  @Min(1990)
  @Max(2100)
  anioNacimientoDesde?: number | null;

  @IsOptional()
  @IsInt()
  @Min(1990)
  @Max(2100)
  anioNacimientoHasta?: number | null;

  @IsOptional()
  @IsInt()
  @Min(2)
  @Max(256)
  cupo?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100_000_000)
  valorInscripcion?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(6)
  cantidadTiempos?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  minutosPorTiempo?: number;

  /** "Solo confirmar equipos al día". */
  @IsOptional()
  @IsBoolean()
  soloAlDia?: boolean;
}

export class CrearCategoriaTorneoDto extends DatosCategoriaBase {
  @Recortar()
  @IsString()
  @Length(1, 60)
  nombre!: string;
}

export class ActualizarCategoriaTorneoDto extends DatosCategoriaBase {
  @IsOptional()
  @Recortar()
  @IsString()
  @Length(1, 60)
  nombre?: string;

  @IsOptional()
  @IsBoolean()
  inscripcionCerrada?: boolean;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(4)
  pasoActual?: number;
}

class ContactoInvitacion {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  contactoNombre?: string | null;

  @IsOptional()
  @IsString()
  @Matches(/^[+\d][\d\s-]{6,24}$/, { message: 'El celular no parece válido' })
  contactoCelular?: string | null;

  @IsOptional()
  @IsEmail()
  @MaxLength(120)
  contactoCorreo?: string | null;
}

export class EquipoInvitadoDto extends ContactoInvitacion {
  @Recortar()
  @IsString()
  @Length(1, 80)
  nombreEquipo!: string;

  @IsOptional()
  @IsUUID()
  academiaId?: string | null;

  /** Un equipo de la academia organizadora: entra vinculado, sin invitación. */
  @IsOptional()
  @IsUUID()
  equipoId?: string | null;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  categoriaIds!: string[];
}

/** Uno o varios equipos (pegar una lista). */
export class InvitarEquiposDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(64)
  @ValidateNested({ each: true })
  @Type(() => EquipoInvitadoDto)
  equipos!: EquipoInvitadoDto[];
}

export class VincularEquipoPropioDto {
  @IsUUID()
  equipoId!: string;
}

export class ActualizarInvitacionDto extends ContactoInvitacion {
  @IsOptional()
  @Recortar()
  @IsString()
  @Length(1, 80)
  nombreEquipo?: string;
}

export class ResponderInvitacionDto {
  @IsBoolean()
  aceptar!: boolean;
}

export class InscripcionesQuery {
  @IsOptional()
  @IsUUID()
  categoriaId?: string;
}

export class CambiarInscripcionDto {
  @IsOptional()
  @IsIn(['pendiente', 'confirmada', 'no_participa', 'retirada', 'descalificada'])
  estado?: 'pendiente' | 'confirmada' | 'no_participa' | 'retirada' | 'descalificada';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(256)
  siembra?: number | null;
}

export class PagoInscripcionDto {
  @IsInt()
  @Min(1)
  @Max(100_000_000)
  valor!: number;

  @IsIn(['efectivo', 'transferencia', 'otro'])
  medio!: 'efectivo' | 'transferencia' | 'otro';

  @IsOptional()
  @Matches(FECHA, MENSAJE_FECHA)
  pagadoEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  nota?: string | null;
}

export class PagoEnLoteDto {
  @IsIn(['efectivo', 'transferencia', 'otro'])
  medio!: 'efectivo' | 'transferencia' | 'otro';

  @IsOptional()
  @Matches(FECHA, MENSAJE_FECHA)
  pagadoEn?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  nota?: string | null;
}

/** Una misma acción para varias inscripciones del paso 2 (selección masiva). */
export class InscripcionesEnLoteDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(300)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  inscripcionIds!: string[];

  @IsIn(['confirmar', 'quitar_confirmacion', 'no_participa', 'pagar'])
  accion!: 'confirmar' | 'quitar_confirmacion' | 'no_participa' | 'pagar';

  @ValidateIf((o: InscripcionesEnLoteDto) => o.accion === 'pagar')
  @IsDefined({ message: 'Para pagar en lote envía el medio del pago' })
  @ValidateNested()
  @Type(() => PagoEnLoteDto)
  pago?: PagoEnLoteDto;
}

export class CrearCodigoTorneoDto {
  @IsIn(['equipo', 'staff', 'planillero'])
  proposito!: 'equipo' | 'staff' | 'planillero';

  @IsOptional()
  @IsUUID()
  categoriaId?: string | null;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(500)
  usosMaximos?: number;
}

export class NuevaAcademiaInvitadaDto {
  @Recortar()
  @IsString()
  @Length(1, 80)
  nombreAcademia!: string;

  @Recortar()
  @IsString()
  @Length(1, 80)
  nombreEquipo!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(6)
  cantidadTiempos?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  minutosPorTiempo?: number;
}

export class UnirseInvitadaPorInvitacionDto {
  @Recortar()
  @IsString()
  @Length(1, 80)
  nombreAcademia!: string;

  @IsOptional()
  @Recortar()
  @IsString()
  @Length(1, 80)
  nombreEquipo?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(6)
  cantidadTiempos?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  minutosPorTiempo?: number;
}

export class CanjearCodigoTorneoDto {
  @IsString()
  @Length(4, 20)
  codigo!: string;

  @IsOptional()
  @IsUUID()
  equipoId?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => NuevaAcademiaInvitadaDto)
  nuevaAcademia?: NuevaAcademiaInvitadaDto;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  categoriaIds?: string[];
}

export class SugerenciaQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(104)
  fechas?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(500)
  partidosPorFecha?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  sorteo?: number;
}

export class GuardarFormatoDto {
  /** Validada con el esquema zod de `src/torneos/formato/config.ts`. */
  @IsObject()
  formato!: Record<string, unknown>;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  sorteo?: number;
}

export class CrearPlantillaDto {
  @IsOptional()
  @IsUUID()
  academiaId?: string;

  @IsOptional()
  @IsUUID()
  organizadorId?: string;

  @Recortar()
  @IsString()
  @Length(1, 80)
  nombre!: string;

  /** Reglas de la plantilla; o, en su lugar, `torneoId` + `categoriaId`. */
  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsUUID()
  torneoId?: string;

  @IsOptional()
  @IsUUID()
  categoriaId?: string;

  /** Otras categorías del mismo torneo donde aplicarla de una vez. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID('all', { each: true })
  aplicarA?: string[];
}

export class ActualizarPlantillaDto {
  @IsOptional()
  @Recortar()
  @IsString()
  @Length(1, 80)
  nombre?: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;
}

export class AplicarPlantillaDto {
  @IsUUID()
  plantillaId!: string;
}

// ---------- Paso 4: calendario ----------

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;

export class DisponibilidadCanchaDto {
  /** `[{ dia, desde, hasta }]`, validada con zod (`src/torneos/calendario/disponibilidad.ts`). */
  @IsArray()
  @ArrayMaxSize(50)
  disponibilidad!: unknown[];
}

export class GenerarCalendarioDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  @IsUUID(undefined, { each: true })
  categoriaIds?: string[];

  /** Turno de cancha en minutos; 60 por defecto. */
  @IsOptional()
  @IsInt()
  @Min(15)
  @Max(240)
  duracionMinutos?: number;

  /** Si viene, se aplica a todas las canchas del torneo. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  disponibilidad?: unknown[];

  /**
   * Fechas del torneo que se juegan el mismo día (1 por defecto). Con 2, un
   * equipo puede jugar dos partidos el mismo día, en turnos distintos.
   */
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(4)
  fechasPorDia?: number;
}

export class CalendarioQuery {
  @IsOptional()
  @Matches(FECHA, MENSAJE_FECHA)
  fecha?: string;
}

/** Las tres en nulo dejan el partido sin programar. */
export class MoverPartidoDto {
  @IsDefined()
  @ValidateIf((o: MoverPartidoDto) => o.fecha !== null)
  @Matches(FECHA, MENSAJE_FECHA)
  fecha!: string | null;

  @IsDefined()
  @ValidateIf((o: MoverPartidoDto) => o.hora !== null)
  @Matches(HORA, { message: 'La hora va como HH:MM' })
  hora!: string | null;

  @IsDefined()
  @ValidateIf((o: MoverPartidoDto) => o.canchaId !== null)
  @IsUUID()
  canchaId!: string | null;
}

export class PublicarCalendarioDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(64)
  @IsUUID(undefined, { each: true })
  categoriaIds?: string[];
}

class EquipoVinculadoDto {
  @IsUUID()
  equipoId!: string;

  /** Nombre del equipo en el torneo ("Halcones 2015-A"). */
  @Recortar()
  @IsString()
  @Length(1, 80)
  nombre!: string;
}

class CategoriaVinculadaDto {
  @IsUUID()
  categoriaId!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(8)
  @ValidateNested({ each: true })
  @Type(() => EquipoVinculadoDto)
  equipos!: EquipoVinculadoDto[];
}

export class VincularEquiposDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(64)
  @ValidateNested({ each: true })
  @Type(() => CategoriaVinculadaDto)
  categorias!: CategoriaVinculadaDto[];
}

// ---------- Entrega 4A-3: planillas, aprobación, walkover y reclamos ----------

export class PlanillaTorneoPartidoDto {
  @IsInt()
  @Min(0)
  @Max(99)
  golesLocal!: number;

  @IsInt()
  @Min(0)
  @Max(99)
  golesVisitante!: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  eventos?: unknown[];
}

export class AprobarTorneoPartidoDto {
  @IsOptional()
  @IsIn(['local', 'visitante', 'planillero'])
  fuente?: 'local' | 'visitante' | 'planillero';

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99)
  golesLocal?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(99)
  golesVisitante?: number;

  @IsOptional()
  @ValidateIf((o: AprobarTorneoPartidoDto) => o.penalesLocal !== null)
  @IsInt()
  @Min(0)
  @Max(99)
  penalesLocal?: number | null;

  @IsOptional()
  @ValidateIf((o: AprobarTorneoPartidoDto) => o.penalesVisitante !== null)
  @IsInt()
  @Min(0)
  @Max(99)
  penalesVisitante?: number | null;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  eventos?: unknown[];
}

export class WalkoverTorneoPartidoDto {
  @IsIn(['local', 'visitante'])
  ganador!: 'local' | 'visitante';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(20)
  golesGanador?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(20)
  golesPerdedor?: number;
}

export class ReclamarTorneoPartidoDto {
  @Recortar()
  @IsString()
  @Length(3, 500)
  motivo!: string;
}

export class CrearOrganizadorDto {
  @Recortar()
  @IsString()
  @Length(1, 80)
  nombre!: string;

  @IsOptional()
  @Recortar()
  @IsString()
  @MaxLength(30)
  celular?: string | null;

  @IsOptional()
  @Recortar()
  @IsString()
  @MaxLength(120)
  correo?: string | null;
}
