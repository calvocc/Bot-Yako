import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import type {
  MedioPagoPersonal,
  ModalidadPagoPersonal,
  PeriodicidadPagoPersonal,
  PeriodoLiquidacion,
  TipoAjusteLiquidacion,
} from '../personal/calculo-pagos';

const MODALIDADES: readonly ModalidadPagoPersonal[] = ['fijo', 'por_actividad', 'mixto'];
const PERIODICIDADES: readonly PeriodicidadPagoPersonal[] = ['mensual', 'quincenal'];
const MEDIOS: readonly MedioPagoPersonal[] = [
  'efectivo',
  'transferencia',
  'nequi',
  'daviplata',
  'otro',
];
const TIPOS_AJUSTE: readonly TipoAjusteLiquidacion[] = ['bono', 'descuento'];
const PERIODOS: readonly PeriodoLiquidacion[] = [0, 1, 2];

export class PeriodoPagosPersonalQuery {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(2020)
  @Max(2100)
  anio?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(12)
  mes?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @IsIn(PERIODOS)
  periodo?: PeriodoLiquidacion;
}

export class GuardarEsquemaPagoDto {
  @IsIn(MODALIDADES)
  modalidad!: ModalidadPagoPersonal;

  @IsIn(PERIODICIDADES)
  periodicidad!: PeriodicidadPagoPersonal;

  @IsInt()
  @Min(0)
  @Max(500_000_000)
  valorFijo!: number;

  @IsInt()
  @Min(0)
  @Max(50_000_000)
  valorEntrenamiento!: number;

  @IsInt()
  @Min(0)
  @Max(50_000_000)
  valorPartido!: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  datosBancarios?: string | null;

  @IsBoolean()
  activo!: boolean;
}

export class PreliquidarPeriodoDto {
  @IsInt()
  @Min(2020)
  @Max(2100)
  anio!: number;

  @IsInt()
  @Min(1)
  @Max(12)
  mes!: number;

  @IsInt()
  @IsIn(PERIODOS)
  periodo!: PeriodoLiquidacion;

  @IsOptional()
  @IsUUID()
  personalId?: string;
}

export class ActualizarBorradorLiquidacionDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(500)
  entrenamientosLiquidados?: number;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(200)
  partidosLiquidados?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  observaciones?: string | null;
}

export class AgregarAjusteLiquidacionDto {
  @IsIn(TIPOS_AJUSTE)
  tipo!: TipoAjusteLiquidacion;

  @IsString()
  @MinLength(2)
  @MaxLength(140)
  concepto!: string;

  @IsInt()
  @Min(1)
  @Max(500_000_000)
  valor!: number;
}

export class AnularPagoPersonalDto {
  @IsOptional()
  @IsString()
  @MaxLength(300)
  motivo?: string | null;
}

export class RegistrarPagoPersonalDto {
  @IsInt()
  @Min(1)
  @Max(500_000_000)
  monto!: number;

  @IsOptional()
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'La fecha debe tener formato AAAA-MM-DD' })
  fecha?: string;

  @IsIn(MEDIOS)
  medio!: MedioPagoPersonal;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  referencia?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  nota?: string | null;
}
