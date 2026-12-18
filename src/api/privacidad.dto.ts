import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
} from 'class-validator';
import type {
  EstadoSolicitudPrivacidad,
  TipoSolicitudPrivacidad,
} from '../privacidad/reglas-privacidad';

export class CrearSolicitudPrivacidadDto {
  @IsOptional()
  @IsUUID()
  personaId?: string;

  @IsOptional()
  @IsUUID()
  academiaId?: string;

  @IsIn(['supresion', 'rectificacion', 'revocatoria'])
  tipo!: TipoSolicitudPrivacidad;

  @IsString()
  @MinLength(10)
  @MaxLength(1000)
  motivo!: string;
}

export class ResolverSolicitudPrivacidadDto {
  @IsIn(['en_revision', 'atendida', 'rechazada'])
  estado!: Exclude<EstadoSolicitudPrivacidad, 'pendiente'>;

  @IsString()
  @MinLength(5)
  @MaxLength(1500)
  respuesta!: string;

  @IsOptional()
  @IsBoolean()
  anonimizarMenor?: boolean;
}
