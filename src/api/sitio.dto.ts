import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

export const limpiarTexto = (valor: unknown) =>
  typeof valor === 'string' ? valor.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim() : valor;

/** `300 123 45 67` → `573001234567`. Un celular de Colombia puede venir sin indicativo. */
export function normalizarWhatsapp(valor: unknown): unknown {
  if (typeof valor !== 'string') return valor;
  if (/[^\d\s()+.-]/.test(valor)) return valor;
  const digitos = valor.replace(/\D/g, '').replace(/^00/, '');
  return /^3\d{9}$/.test(digitos) ? `57${digitos}` : digitos;
}

export class SolicitudSitioDto {
  @IsIn(['academia', 'torneo'])
  tipo!: 'academia' | 'torneo';

  @Transform(({ value }) => limpiarTexto(value))
  @IsString()
  @Length(2, 80, { message: 'El nombre de la academia o del torneo va de 2 a 80 letras' })
  organizacion!: string;

  @Transform(({ value }) => limpiarTexto(value))
  @IsString()
  @Length(2, 80, { message: 'Tu nombre va de 2 a 80 letras' })
  nombre!: string;

  @Transform(({ value }) => normalizarWhatsapp(value))
  @Matches(/^\d{10,15}$/, { message: 'Revisa el número de WhatsApp' })
  whatsapp!: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(9999)
  cantidad?: number;
}
