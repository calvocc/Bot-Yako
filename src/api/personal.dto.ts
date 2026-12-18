import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { ROLES, type Rol } from '../identidad/roles';
import { PERMISOS_MODULO, type PermisoModulo } from '../personal/permisos';

export class AsignacionEquipoPersonalDto {
  @IsUUID()
  equipoId!: string;

  @IsOptional()
  @IsIn(ROLES)
  rolEquipo?: Rol;
}

export class CrearPersonalDto {
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  nombre!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  cargo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  celular?: string | null;

  @IsOptional()
  @IsEmail()
  @MaxLength(120)
  correo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notas?: string | null;

  @IsIn(ROLES)
  rolBase!: Rol;

  @IsBoolean()
  todosLosEquipos!: boolean;

  @IsArray()
  @ArrayMaxSize(30)
  @IsIn(PERMISOS_MODULO, { each: true })
  permisos!: PermisoModulo[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AsignacionEquipoPersonalDto)
  equipos?: AsignacionEquipoPersonalDto[];
}

export class ActualizarPersonalDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(100)
  nombre?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  cargo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  celular?: string | null;

  @IsOptional()
  @IsEmail()
  @MaxLength(120)
  correo?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  notas?: string | null;

  @IsOptional()
  @IsIn(ROLES)
  rolBase?: Rol;

  @IsOptional()
  @IsBoolean()
  todosLosEquipos?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(30)
  @IsIn(PERMISOS_MODULO, { each: true })
  permisos?: PermisoModulo[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AsignacionEquipoPersonalDto)
  equipos?: AsignacionEquipoPersonalDto[];
}

export class CambiarEstadoPersonalDto {
  @IsIn(['activo', 'suspendido'])
  estado!: 'activo' | 'suspendido';
}

export class AsignarEntrenadoresEquipoDto {
  @IsArray()
  @ArrayMaxSize(30)
  @IsUUID(undefined, { each: true })
  personalIds!: string[];
}
