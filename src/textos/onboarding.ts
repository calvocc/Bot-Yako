import { plano } from './alta-academia';

/** Textos de `/start` (creación de academia + primer equipo, o canje de código). */
export const textos = {
  cierre: () =>
    'Ya puedes crear otro equipo con /nuevoequipo, invitar a los papás con /invitar, o ver tus equipos con /equipos.',

  holaDeNuevo: (lista: string, cierre: string) =>
    `¡Hola de nuevo! Ya estás en:\n\n${lista}\n\n${cierre}`,

  bienvenida: () =>
    '¡Hola! Soy Yako ⚽, llevo las estadísticas de tu academia.\n\nPara empezar, dime:',
  botonTengoInvitacion: '🔑 Tengo invitación',
  botonCrearAcademia: '🏫 Crear academia',
  eligeUnaOpcion: () => 'Elige una de las dos opciones:',

  pedirCodigo: () => 'Pega el código de invitación que te compartieron.',
  pedirCodigoConError: (error: string) => `${error}\n\nPega el código aquí:`,

  preguntaNombreAcademia: () =>
    'Perfecto, vas a ser el administrador.\n\n¿Cómo se llama la academia u organización?',
  nombreAcademiaCorto: () => 'El nombre va de 2 a 80 letras. ¿Cómo se llama?',

  preguntaCiudad: () => '¿En qué ciudad o municipio está? Escribe el nombre.',
  ciudadNoEncontrada: () =>
    'No encuentro ese municipio. Revisa cómo está escrito y escríbelo otra vez.',
  variasCiudades: (opciones: readonly string[], hayMas: boolean) =>
    [
      '¿Cuál es?',
      '',
      ...opciones.map((o, i) => `${i + 1}. ${o}`),
      ...(hayMas ? ['', 'Si no está, escribe el nombre completo.'] : []),
    ].join('\n'),
  preguntaNombrePersona: () => '¿Cuál es tu nombre y apellido?',
  preguntaCelular: () => '¿Cuál es tu celular?',
  celularNoSirve: () => 'Revisa el número: son 10 y empieza por 3. ¿Cuál es tu celular?',
  confirmarAcademia: (d: {
    academia: string;
    ciudad: string;
    nombre: string;
    celular: string;
    diasPrueba: number;
    sitio: string;
  }) =>
    [
      `¿Creamos *${plano(d.academia)}*?`,
      '',
      d.ciudad,
      `${plano(d.nombre)} · ${d.celular}`,
      '',
      `Quedas a cargo de la dirección, con ${d.diasPrueba} días sin pagar.`,
      '',
      `Al crearla aceptas los términos (${d.sitio}/terminos) y la política de datos (${d.sitio}/privacidad).`,
    ].join('\n'),
  botonAceptar: 'Acepto, crearla',
  botonCorregir: 'Corregir los datos',

  academiaCreada: (nombreAcademia: string) =>
    `Academia "${nombreAcademia}" creada ✅\n\nAhora el primer equipo o categoría. ¿Cómo se llama? (por ejemplo: Sub-11)`,
  academiaYaTuya: (nombreAcademia: string) =>
    `Ya diriges "${nombreAcademia}", así que seguimos con esa.\n\nVamos con el primer equipo o categoría. ¿Cómo se llama? (por ejemplo: Sub-11)`,
  nombreEquipoRepetido: (nombreRepetido: string) =>
    `Ya tienes un equipo llamado "${nombreRepetido}". Elige otro nombre:`,
  preguntaNombreEquipo: () => '¿Cómo se llama el equipo? (por ejemplo: Sub-11)',

  preguntaFormato: (equipoNombre: string) => `¿Formato de partido para ${equipoNombre}?`,
  botonFormatoOtro: 'Otro',
};
