import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { limpiarNombre } from '../core/limpiar-nombre';
import { LIMITES_FORMATO } from '../equipos/equipos.service';
import { DORSAL_MAX, DORSAL_MIN } from '../jugadores/datos-fisicos';
import { type Posicion, POSICIONES } from '../jugadores/posicion';
import { AcudienteDto } from './dto';

/** Los que caben en una lista pegada o traída de una vez. */
export const MAX_LOTE = 60;

const Limpiar = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? limpiarNombre(value) : value,
  );

/** Se puede omitir, pero no mandar en `null`: `IsOptional` deja pasar los dos. */
const SiViene = () => ValidateIf((_, valor) => valor !== undefined);

/**
 * Lo que se puede dejar vacío al crear y al editar. Aparte, porque
 * class-validator hereda los `ValidateIf`: redeclarar el campo no lo vuelve
 * obligatorio.
 */
class LugarYEntrenadoresDto {
  @IsOptional()
  @IsUUID()
  categoriaId?: string | null;

  @IsOptional()
  @IsUUID()
  sedeId?: string | null;

  /** Los ids de `opciones-equipo`. Quien no venga deja de entrenarlo; sin la lista, no cambia. */
  @SiViene()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  entrenadorIds?: string[];
}

export class EditarEquipoDto extends LugarYEntrenadoresDto {
  @SiViene()
  @Limpiar()
  @IsString()
  @Length(1, 60)
  nombre?: string;

  @SiViene()
  @IsInt()
  @Min(LIMITES_FORMATO.tiemposMin)
  @Max(LIMITES_FORMATO.tiemposMax)
  tiempos?: number;

  @SiViene()
  @IsInt()
  @Min(LIMITES_FORMATO.minutosMin)
  @Max(LIMITES_FORMATO.minutosMax)
  minutos?: number;
}

export class CrearEquipoDto extends LugarYEntrenadoresDto {
  @Limpiar()
  @IsString()
  @Length(1, 60)
  nombre!: string;

  @IsInt()
  @Min(LIMITES_FORMATO.tiemposMin)
  @Max(LIMITES_FORMATO.tiemposMax)
  tiempos!: number;

  @IsInt()
  @Min(LIMITES_FORMATO.minutosMin)
  @Max(LIMITES_FORMATO.minutosMax)
  minutos!: number;
}

export class ArchivarEquipoDto {
  @IsIn(['sin_equipo', 'otro_equipo'])
  ninos!: 'sin_equipo' | 'otro_equipo';

  @ValidateIf((o: ArchivarEquipoDto) => o.ninos === 'otro_equipo')
  @IsUUID()
  destinoId?: string;
}

export class AgregarJugadorDto {
  @Limpiar()
  @IsString()
  @Length(1, 80)
  // Un número solo es un dorsal, no un nombre.
  @Matches(/\p{L}/u, { message: 'Escribe el nombre del jugador' })
  nombre!: string;

  @IsOptional()
  @IsInt()
  @Min(DORSAL_MIN)
  @Max(DORSAL_MAX)
  dorsal?: number | null;

  @IsOptional()
  @IsIn(POSICIONES)
  posicion?: Posicion | null;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fechaNacimiento?: string | null;

  @IsOptional()
  @ValidateNested()
  @Type(() => AcudienteDto)
  acudiente?: AcudienteDto | null;

  /** «Sí, es el mismo»: uno de los que devolvió `posible_mismo`. */
  @IsOptional()
  @IsUUID()
  personaId?: string | null;

  /** «No, es otro niño». */
  @IsOptional()
  @IsBoolean()
  esOtro?: boolean;
}

export class LoteJugadoresDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LOTE)
  @ValidateNested({ each: true })
  @Type(() => AgregarJugadorDto)
  jugadores!: AgregarJugadorDto[];
}

export class RevisarListaDto {
  @IsString()
  @MaxLength(12_000)
  texto!: string;
}

export class TraerJugadoresDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_LOTE)
  @ArrayUnique()
  @IsUUID(undefined, { each: true })
  personaIds!: string[];
}

export class DorsalDeEquipoDto {
  @IsUUID()
  equipoId!: string;

  @ValidateIf((_, valor) => valor !== null)
  @IsInt()
  @Min(DORSAL_MIN)
  @Max(DORSAL_MAX)
  dorsal!: number | null;
}

export class EditarNinoDto {
  @SiViene()
  @Limpiar()
  @IsString()
  @Length(1, 80)
  @Matches(/\p{L}/u, { message: 'Escribe el nombre del jugador' })
  nombre?: string;

  @IsOptional()
  @IsIn(POSICIONES)
  posicion?: Posicion | null;

  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  fechaNacimiento?: string | null;

  /** Solo los dorsales que cambian. Entrar o salir de un equipo va aparte. */
  @SiViene()
  @IsArray()
  @ArrayMaxSize(20)
  @ArrayUnique((d: DorsalDeEquipoDto) => d.equipoId)
  @ValidateNested({ each: true })
  @Type(() => DorsalDeEquipoDto)
  dorsales?: DorsalDeEquipoDto[];
}
