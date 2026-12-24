import { IsIn, IsObject, IsOptional, IsString, IsUUID, Length, MaxLength } from 'class-validator';
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import type { Cara } from '../api/sesion';
import type { CanalIngreso } from './auth.service';

export class CrearIntentoDto {
  @IsOptional()
  @IsIn(['telegram', 'whatsapp'])
  canal?: CanalIngreso;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  dispositivo?: string;
}

export class CanalIngresoDto {
  @IsOptional()
  @IsIn(['telegram', 'whatsapp'])
  canal?: CanalIngreso;
}

export class ConectarChatDto {
  @IsIn(['telegram', 'whatsapp'])
  canal!: CanalIngreso;
}

export class CanjearIntentoDto {
  @IsString()
  @Length(43, 43)
  secreto!: string;

  @IsOptional()
  @IsIn(['academia', 'familia'])
  cara?: Cara;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  dispositivo?: string;
}

export class CambiarCaraDto {
  @IsIn(['academia', 'familia'])
  cara!: Cara;
}

export class VerificarRegistroPasskeyDto {
  @IsUUID()
  retoId!: string;

  @IsObject()
  respuesta!: RegistrationResponseJSON;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  dispositivo?: string;
}

export class VerificarIngresoPasskeyDto {
  @IsUUID()
  retoId!: string;

  @IsObject()
  respuesta!: AuthenticationResponseJSON;

  @IsOptional()
  @IsIn(['academia', 'familia'])
  cara?: Cara;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  dispositivo?: string;
}
