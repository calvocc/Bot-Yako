import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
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
  @IsIn(['borrador', 'inscripcion', 'cancelado'])
  estado?: 'borrador' | 'inscripcion' | 'cancelado';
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

export class CanjearCodigoTorneoDto {
  @IsString()
  @Length(4, 20)
  codigo!: string;

  @IsOptional()
  @IsUUID()
  equipoId?: string;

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
