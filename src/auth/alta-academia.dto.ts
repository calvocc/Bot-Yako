import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Length, Matches, ValidateBy } from 'class-validator';
import { esMunicipio } from '../academias/municipios';
import { limpiarTexto, normalizarWhatsapp } from '../api/sitio.dto';
import type { CanalIngreso } from './auth.service';

const EsMunicipio = () =>
  ValidateBy({
    name: 'esMunicipio',
    validator: {
      validate: (valor: unknown) => typeof valor === 'string' && esMunicipio(valor),
      defaultMessage: () => 'Escoge la ciudad o el municipio de la lista',
    },
  });

/** Lo que pide quien ya entró; su nombre es el de su cuenta. */
export class CrearAcademiaDto {
  @Transform(({ value }) => limpiarTexto(value))
  @IsString()
  @Length(2, 80, { message: 'El nombre de la academia va de 2 a 80 letras' })
  academia!: string;

  /** Código DANE del municipio. */
  @EsMunicipio()
  ciudad!: string;

  @Transform(({ value }) => normalizarWhatsapp(value))
  @Matches(/^573\d{9}$/, { message: 'Revisa tu celular: son 10 números y empieza por 3' })
  celular!: string;

  /** La versión de los términos que tenía a la vista al aceptarlos. */
  @IsString()
  @Length(1, 20)
  terminos!: string;
}

export class AltaAcademiaDto extends CrearAcademiaDto {
  @Transform(({ value }) => limpiarTexto(value))
  @IsString()
  @Length(2, 80, { message: 'Tu nombre va de 2 a 80 letras' })
  nombre!: string;

  /** Campo trampa: las personas no lo ven, y un robot lo llena. */
  @IsOptional()
  @IsString()
  @Length(0, 0, { message: 'No pudimos recibir el formulario' })
  web?: string;

  @IsOptional()
  @IsIn(['telegram', 'whatsapp'])
  canal?: CanalIngreso;
}
