import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';

export class RegistrarPagoAdminDto {
  @IsUUID('4', { message: 'La factura no es válida' })
  facturaId!: string;

  @Type(() => Number)
  @IsInt({ message: 'El monto debe ser un número entero en pesos' })
  @Min(1, { message: 'El monto debe ser mayor a cero' })
  monto!: number;

  @IsString()
  @MinLength(1, { message: 'Escribe la referencia o comprobante del pago' })
  @MaxLength(120, { message: 'La referencia es muy larga' })
  referencia!: string;
}

export class DarMasDiasAdminDto {
  @Type(() => Number)
  @IsInt({ message: 'Los días deben ser un número entero' })
  @Min(1, { message: 'Debe ser al menos 1 día' })
  @Max(180, { message: 'Máximo 180 días a la vez' })
  dias!: number;

  @IsOptional()
  @IsString()
  @MaxLength(200, { message: 'El motivo es muy largo' })
  motivo?: string;
}

export class CambiarPrecioAdminDto {
  @Transform(({ value }: { value: unknown }) =>
    value === null || value === undefined || value === '' ? null : Number(value),
  )
  @ValidateIf((_, value: unknown) => value !== null && value !== undefined)
  @IsInt({ message: 'El precio debe ser un número entero en pesos' })
  @Min(0, { message: 'El precio no puede ser negativo' })
  @Max(500_000, { message: 'El precio supera el tope permitido' })
  precioPorNino?: number | null;

  @IsOptional()
  @IsBoolean({ message: 'exenta debe ser verdadero o falso' })
  exenta?: boolean;
}

export class AgregarSuperadminDto {
  @IsOptional()
  @IsUUID('4', { message: 'El identificador de usuario no es válido' })
  usuarioId?: string;

  @IsOptional()
  @IsString()
  @MinLength(7, { message: 'Escribe un número de celular válido' })
  @MaxLength(24, { message: 'El celular es muy largo' })
  celular?: string;
}
