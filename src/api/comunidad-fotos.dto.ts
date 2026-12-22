import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import {
  type AccionResolucionDenuncia,
  type EstadoDenunciaFoto,
  MOTIVOS_DENUNCIA_FOTO,
  type MotivoDenunciaFoto,
} from '../comunidad/reglas-fotos';

export class DenunciarFotoDto {
  @IsIn(MOTIVOS_DENUNCIA_FOTO)
  motivo!: MotivoDenunciaFoto;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  detalle?: string;
}

export class ResolverDenunciaFotoDto {
  @IsIn(['restaurar', 'retirar', 'escalar_caso_grave'])
  accion!: AccionResolucionDenuncia;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  nota?: string;
}

export class ListarDenunciasQueryDto {
  @IsOptional()
  @IsIn(['pendiente', 'restaurada', 'retirada'])
  estado?: EstadoDenunciaFoto;
}

export class DescartarCasoGraveDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  nota?: string;
}
