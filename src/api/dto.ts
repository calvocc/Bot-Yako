import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { MAX_ACUDIENTES } from './panel.service';

/** Recorta espacios antes de validar: "   " queda vacío y no pasa `Length(1, …)`. */
const Recortar = () =>
  Transform(({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value));

export class BuscarEquiposQuery {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;
}

export class ListarNinosQuery {
  @IsOptional()
  @IsString()
  @MaxLength(60)
  q?: string;

  @IsOptional()
  @IsIn(['activos', 'salida', 'inactivos'])
  pestana?: 'activos' | 'salida' | 'inactivos';

  @IsOptional()
  @IsUUID()
  equipo?: string;

  @IsOptional()
  @IsUUID()
  categoria?: string;

  @IsOptional()
  @IsIn(['al_dia', 'mora', 'riesgo'])
  pagos?: 'al_dia' | 'mora' | 'riesgo';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10000)
  pagina?: number;
}

export class AcudienteDto {
  @Recortar()
  @IsString()
  @Length(1, 80)
  nombre!: string;

  @Recortar()
  @IsString()
  @Length(7, 25)
  celular!: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  parentesco?: string | null;
}

export class GuardarAcudientesDto {
  @IsArray()
  @ArrayMaxSize(MAX_ACUDIENTES)
  @ValidateNested({ each: true })
  @Type(() => AcudienteDto)
  acudientes!: AcudienteDto[];
}

export class CrearSedeDto {
  @Recortar()
  @IsString()
  @Length(1, 60)
  nombre!: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  direccion?: string | null;
}

export class CrearCategoriaDto {
  @Recortar()
  @IsString()
  @Length(1, 40)
  nombre!: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  orden?: number;
}

/** `null` quita la sede o la categoría; omitirla la deja como está. */
export class AsignarEquipoDto {
  @IsOptional()
  @IsUUID()
  sedeId?: string | null;

  @IsOptional()
  @IsUUID()
  categoriaId?: string | null;
}
