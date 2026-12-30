import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { RANGOS_EDAD_NINO, type RangoEdadNino } from '../insignias/catalogo';
import { MARCAS_RACHA, ORIGENES_RACHA, type MarcaRacha, type OrigenRacha } from './racha';

export class ConfigurarRachaDto {
  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(6, { message: 'Deja al menos un día de descanso por semana' })
  @Type(() => Number)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  diasEntreno?: number[];

  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== null && v !== undefined)
  @IsIn([...RANGOS_EDAD_NINO], { message: 'Rango de edad no válido' })
  rangoEdad?: RangoEdadNino | null;

  @IsOptional()
  @IsBoolean()
  pausada?: boolean;

  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(10)
  pausadaDesde?: string | null;

  @IsOptional()
  @ValidateIf((_, v: unknown) => v !== null && v !== undefined)
  @IsString()
  @MaxLength(80, { message: 'El motivo es muy largo' })
  pausadaMotivo?: string | null;
}

export class MarcarDiaRachaDto {
  @ValidateIf((_, v: unknown) => v !== null)
  @IsIn([...MARCAS_RACHA], { message: 'Marca de racha no válida' })
  marca!: MarcaRacha | null;

  @IsOptional()
  @IsIn([...ORIGENES_RACHA], { message: 'Origen no válido' })
  origen?: OrigenRacha;
}

export class CompletarRetoDto {
  @IsOptional()
  @IsIn([...ORIGENES_RACHA], { message: 'Origen no válido' })
  origen?: OrigenRacha;
}
