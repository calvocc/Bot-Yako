import { Type } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  EDADES_RETO,
  ICONOS_INSIGNIA,
  METRICAS_INSIGNIA,
  NIVELES_DIFICULTAD_RETO,
  NIVELES_IMPACTO_RETO,
  POSICIONES_RETO,
  TIPOS_SUPERFICIE_RETO,
  UNIDADES_RETO,
  VENTANAS_INSIGNIA,
  type EdadReto,
  type IconoInsignia,
  type MetricaInsignia,
  type NivelDificultadReto,
  type NivelImpactoReto,
  type PosicionReto,
  type TipoSuperficieReto,
  type UnidadReto,
  type VentanaInsignia,
} from '../insignias/catalogo';

export class CrearRetoAdminDto {
  @IsString()
  @MinLength(2, { message: 'Escribe el nombre del reto' })
  @MaxLength(80, { message: 'El nombre del reto es muy largo' })
  nombre!: string;

  @IsString()
  @MinLength(4, { message: 'Explica brevemente cómo se hace el reto' })
  @MaxLength(240, { message: 'La descripción es muy larga' })
  comoSeHace!: string;

  @IsArray()
  @ArrayUnique()
  @IsIn([...POSICIONES_RETO], { each: true, message: 'Posición no válida' })
  posiciones!: PosicionReto[];

  @IsIn([...EDADES_RETO], { message: 'Rango de edad no válido' })
  edad!: EdadReto;

  @IsOptional()
  @IsIn([...NIVELES_IMPACTO_RETO], { message: 'Nivel de impacto no válido' })
  nivelImpacto?: NivelImpactoReto;

  @IsOptional()
  @IsIn([...TIPOS_SUPERFICIE_RETO], { message: 'Tipo de superficie no válido' })
  tipoSuperficie?: TipoSuperficieReto;

  @IsOptional()
  @IsIn([...NIVELES_DIFICULTAD_RETO], { message: 'Nivel de dificultad no válido' })
  nivelDificultad?: NivelDificultadReto;

  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(120, { message: 'El material es muy largo' })
  material?: string | null;

  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== null && v !== undefined && v !== '')
  @IsUrl(
    { protocols: ['https', 'http'], require_protocol: true },
    { message: 'La URL del GIF/video debe empezar por https://' },
  )
  @MaxLength(500, { message: 'La URL es muy larga' })
  mediaUrl?: string | null;

  @Type(() => Number)
  @IsInt({ message: 'La meta debe ser un número entero' })
  @Min(1, { message: 'La meta mínima es 1' })
  @Max(10000, { message: 'La meta es muy alta' })
  meta!: number;

  @IsIn([...UNIDADES_RETO], { message: 'Unidad no válida' })
  unidad!: UnidadReto;

  @Type(() => Number)
  @IsInt({ message: 'Los puntos deben ser un número entero' })
  @Min(0, { message: 'Los puntos no pueden ser negativos' })
  @Max(500, { message: 'Máximo 500 puntos' })
  puntos!: number;

  @IsBoolean()
  esDestacado!: boolean;
}

export class EditarRetoAdminDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(80)
  nombre?: string;

  @IsOptional()
  @IsString()
  @MinLength(4)
  @MaxLength(240)
  comoSeHace?: string;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn([...POSICIONES_RETO], { each: true })
  posiciones?: PosicionReto[];

  @IsOptional()
  @IsIn([...EDADES_RETO])
  edad?: EdadReto;

  @IsOptional()
  @IsIn([...NIVELES_IMPACTO_RETO])
  nivelImpacto?: NivelImpactoReto;

  @IsOptional()
  @IsIn([...TIPOS_SUPERFICIE_RETO])
  tipoSuperficie?: TipoSuperficieReto;

  @IsOptional()
  @IsIn([...NIVELES_DIFICULTAD_RETO])
  nivelDificultad?: NivelDificultadReto;

  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(120)
  material?: string | null;

  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== null && v !== undefined && v !== '')
  @IsUrl(
    { protocols: ['https', 'http'], require_protocol: true },
    { message: 'La URL del GIF/video debe empezar por https://' },
  )
  @MaxLength(500)
  mediaUrl?: string | null;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  meta?: number;

  @IsOptional()
  @IsIn([...UNIDADES_RETO])
  unidad?: UnidadReto;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500)
  puntos?: number;

  @IsOptional()
  @IsBoolean()
  esDestacado?: boolean;

  @IsOptional()
  @IsBoolean()
  archivado?: boolean;
}

export class ProgramarSemanaAdminDto {
  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== null && v !== undefined)
  @IsUUID('4')
  retoSemanaId?: string | null;

  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== null && v !== undefined)
  @IsUUID('4')
  retoArqueroId?: string | null;

  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== null && v !== undefined)
  @IsUUID('4')
  retoDefensaId?: string | null;

  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== null && v !== undefined)
  @IsUUID('4')
  retoMedioId?: string | null;

  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== null && v !== undefined)
  @IsUUID('4')
  retoDelanteroId?: string | null;

  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== null && v !== undefined)
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  insigniaSorpresaClave?: string | null;
}

export class SimularInsigniaAdminDto {
  @IsIn([...METRICAS_INSIGNIA], { message: 'Métrica no válida' })
  metrica!: MetricaInsignia;

  @Type(() => Number)
  @IsInt({ message: 'La cantidad debe ser un número entero' })
  @Min(1)
  @Max(1000)
  cantidad!: number;

  @IsIn([...VENTANAS_INSIGNIA], { message: 'Ventana de tiempo no válida' })
  ventana!: VentanaInsignia;

  @IsArray()
  @ArrayUnique()
  @IsIn([...POSICIONES_RETO], { each: true })
  posiciones!: PosicionReto[];
}

export class CrearInsigniaAdminDto extends SimularInsigniaAdminDto {
  @IsString()
  @MinLength(2, { message: 'Escribe el nombre de la insignia' })
  @MaxLength(60, { message: 'El nombre es muy largo' })
  nombre!: string;

  @IsIn([...ICONOS_INSIGNIA], { message: 'Dibujo no válido' })
  icono!: IconoInsignia;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500)
  puntos!: number;

  @IsBoolean()
  sorpresa!: boolean;
}

export class EditarInsigniaAdminDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(60)
  nombre?: string;

  @IsOptional()
  @IsIn([...ICONOS_INSIGNIA])
  icono?: IconoInsignia;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsIn([...POSICIONES_RETO], { each: true })
  posiciones?: PosicionReto[];

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(1000)
  cantidad?: number;

  @IsOptional()
  @IsIn([...VENTANAS_INSIGNIA])
  ventana?: VentanaInsignia;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(500)
  puntos?: number;

  @IsOptional()
  @IsBoolean()
  sorpresa?: boolean;

  @IsOptional()
  @IsBoolean()
  archivada?: boolean;
}
