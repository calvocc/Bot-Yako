/**
 * Texto de la invitación para compartir desde el WhatsApp o el correo del
 * organizador (§2, decisión 8): lleva todo lo del paso 1 y el enlace
 * personal. No se envía nada desde Yako todavía.
 */

export interface DatosInvitacion {
  torneo: string;
  descripcion?: string | null;
  fechaInicio?: string | null;
  fechaFin?: string | null;
  sedes: string[];
  premiacion?: string | null;
  instruccionesPago?: string | null;
  equipo: string;
  contacto?: string | null;
  categorias: { nombre: string; valorInscripcion: number }[];
  enlace: string;
}

export interface Compartir {
  texto: string;
  asunto: string;
  whatsapp: string;
  correo: string;
}

const pesos = (v: number): string => `$${v.toLocaleString('es-CO')}`;

function fecha(iso: string): string {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d)).toLocaleDateString('es-CO', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export function textoInvitacion(d: DatosInvitacion): string {
  const lineas: string[] = [];
  lineas.push(d.contacto ? `Hola, ${d.contacto}.` : 'Hola.');
  lineas.push(`${d.equipo} está invitado al torneo *${d.torneo}*.`);
  if (d.descripcion) lineas.push('', d.descripcion);
  lineas.push('');
  if (d.fechaInicio && d.fechaFin) {
    lineas.push(`📅 Del ${fecha(d.fechaInicio)} al ${fecha(d.fechaFin)}`);
  } else if (d.fechaInicio) {
    lineas.push(`📅 Desde el ${fecha(d.fechaInicio)}`);
  }
  if (d.sedes.length) lineas.push(`📍 ${d.sedes.join(', ')}`);
  if (d.categorias.length) {
    lineas.push(
      `⚽ ${d.categorias
        .map((c) =>
          c.valorInscripcion > 0 ? `${c.nombre} (${pesos(c.valorInscripcion)})` : c.nombre,
        )
        .join(', ')}`,
    );
  }
  if (d.premiacion) lineas.push(`🏆 ${d.premiacion}`);
  if (d.instruccionesPago) lineas.push('', `Pago de la inscripción: ${d.instruccionesPago}`);
  lineas.push('', `Acepta o rechaza la invitación aquí: ${d.enlace}`);
  return lineas.join('\n');
}

/** Solo dígitos, con 57 delante si es un celular colombiano de 10 dígitos. */
export function celularWhatsapp(celular: string | null | undefined): string {
  const digitos = (celular ?? '').replace(/\D/g, '');
  return digitos.length === 10 && digitos.startsWith('3') ? `57${digitos}` : digitos;
}

export function compartirInvitacion(
  d: DatosInvitacion,
  celular?: string | null,
  correo?: string | null,
): Compartir {
  const texto = textoInvitacion(d);
  const asunto = `Invitación al torneo ${d.torneo}`;
  const numero = celularWhatsapp(celular);
  return {
    texto,
    asunto,
    whatsapp: `https://wa.me/${numero}?text=${encodeURIComponent(texto)}`,
    correo: `mailto:${encodeURIComponent(correo ?? '')}?subject=${encodeURIComponent(asunto)}&body=${encodeURIComponent(texto.replace(/\*/g, ''))}`,
  };
}
