import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min, MinLength } from 'class-validator';

export class ReportarPagoFamiliaDto {
  @IsIn(['jugador', 'equipo'], { message: 'Escoge plan Jugador o Equipo' })
  plan!: 'jugador' | 'equipo';

  @IsIn(['anual', 'mensual'], { message: 'Escoge temporada completa (anual) o mensual' })
  periodo!: 'anual' | 'mensual';

  @IsString()
  @MinLength(3, { message: 'Escribe la referencia o número del comprobante Nequi' })
  @MaxLength(120, { message: 'La referencia es muy larga' })
  referencia!: string;
}

export class RechazarPagoFamiliaAdminDto {
  @IsString()
  @MinLength(3, { message: 'Indica el motivo del rechazo' })
  @MaxLength(200)
  motivo!: string;
}

export class RegalarDiasFamiliaAdminDto {
  @Type(() => Number)
  @IsInt({ message: 'Los días deben ser un número entero' })
  @Min(1, { message: 'Mínimo 1 día' })
  @Max(365, { message: 'Máximo 365 días' })
  dias!: number;

  @IsOptional()
  @IsIn(['jugador', 'equipo'])
  plan?: 'jugador' | 'equipo';

  @IsOptional()
  @IsString()
  @MaxLength(120)
  motivo?: string;
}

export class ActualizarPlanesFamiliaAdminDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1)
  partidosCompletosGratis!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  jugadorMes!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(50_000_000)
  jugadorAnio!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000_000)
  equipoMes!: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(50_000_000)
  equipoAnio!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(50)
  referidosParaMesGratis!: number;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  nequiNumero?: string | null;

  @IsString()
  @MinLength(1, { message: 'Escribe el nombre del titular de Nequi' })
  @MaxLength(120)
  nequiTitular!: string;
}

export class ActualizarPlanesAcademiaAdminDto {
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  precioPorNino!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(365)
  diasGracia!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(28)
  diaVencimiento!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(28)
  diaSoloLectura!: number;

  @IsOptional()
  @IsString()
  @MaxLength(600)
  instruccionesPago?: string | null;
}
