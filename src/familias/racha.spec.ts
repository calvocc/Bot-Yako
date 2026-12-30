import { calcularPuntos } from '../insignias/puntos';
import { VALORES_YAKO } from '../insignias/valores';
import { sumarDias } from '../partidos/fechas';
import {
  calcularRacha,
  dentroDeVentanaRetroactiva,
  dificultadPorNivel,
  edadDesdeFechaNacimiento,
  esRetoSeguroParaNino,
  normalizarDiasEntreno,
  rangoEdadEfectivo,
  requiereAvisoSuperficieBlanda,
  seleccionarRetoSeguro,
  type RetoConSeguridad,
} from './racha';

const retoBase = (parcial: Partial<RetoConSeguridad>): RetoConSeguridad => ({
  id: parcial.id ?? 'reto-1',
  nombre: parcial.nombre ?? 'Control con pared',
  comoSeHace: parcial.comoSeHace ?? '20 pases con derecha y 20 con izquierda',
  material: parcial.material ?? 'Balón y pared',
  posiciones: parcial.posiciones ?? [],
  edad: parcial.edad ?? 'todas',
  nivelImpacto: parcial.nivelImpacto ?? 'bajo',
  tipoSuperficie: parcial.tipoSuperficie ?? 'cualquiera',
  nivelDificultad: parcial.nivelDificultad ?? 'basico',
  meta: parcial.meta ?? 40,
  unidad: parcial.unidad ?? 'repeticiones',
  puntos: parcial.puntos ?? 10,
  esDestacado: parcial.esDestacado ?? false,
  archivadoEn: parcial.archivadoEn ?? null,
});

describe('racha deportiva — reglas puras', () => {
  it('cuenta entrenos, partidos, retos y descanso en día de descanso', () => {
    const res = calcularRacha({
      diasEntreno: [1, 3, 5],
      pausadaDesde: null,
      hoy: '2026-12-31',
      registros: [
        { fecha: '2026-12-28', marca: 'entrene', origen: 'familia' },
        { fecha: '2026-12-29', marca: 'descanse', origen: 'familia' },
        { fecha: '2026-12-30', marca: 'reto', origen: 'jugador' },
      ],
    });
    expect(res.rachaActual).toBe(3);
    expect(res.mejorRacha).toBe(3);
    expect(res.comodinesRestantes).toBe(2);
    expect(res.ultimos7Dias).toHaveLength(7);
    expect(res.ultimos7Dias[6].fecha).toBe('2026-12-31');
  });

  it('se rompe si falta un día de entreno sin comodín, y el comodín la salva', () => {
    const rota = calcularRacha({
      diasEntreno: [1, 3, 5],
      pausadaDesde: null,
      hoy: '2026-12-31',
      registros: [{ fecha: '2026-12-28', marca: 'entrene', origen: 'familia' }],
    });
    expect(rota.rachaActual).toBe(0);
    expect(rota.mejorRacha).toBe(1);

    const salvada = calcularRacha({
      diasEntreno: [1, 3, 5],
      pausadaDesde: null,
      hoy: '2026-12-31',
      registros: [
        { fecha: '2026-12-28', marca: 'entrene', origen: 'familia' },
        { fecha: '2026-12-30', marca: 'comodin', origen: 'familia' },
      ],
    });
    expect(salvada.rachaActual).toBe(2);
    expect(salvada.comodinesUsadosMes).toBe(1);
    expect(salvada.comodinesRestantes).toBe(1);
  });

  it('reinicia los comodines al cambiar de mes y calcula comodines por cada día de la ventana', () => {
    const res = calcularRacha({
      diasEntreno: [1, 3, 5],
      pausadaDesde: null,
      hoy: '2027-01-02',
      registros: [
        { fecha: '2026-12-28', marca: 'comodin', origen: 'familia' },
        { fecha: '2026-12-30', marca: 'comodin', origen: 'familia' },
        { fecha: '2027-01-01', marca: 'entrene', origen: 'familia' },
      ],
    });
    expect(res.rachaActual).toBe(3);
    expect(res.comodinesUsadosMes).toBe(0);
    expect(res.comodinesRestantes).toBe(2);

    const dic30 = res.ultimos7Dias.find((d) => d.fecha === '2026-12-30');
    const ene02 = res.ultimos7Dias.find((d) => d.fecha === '2027-01-02');
    expect(dic30?.comodinesRestantesMes).toBe(0);
    expect(ene02?.comodinesRestantesMes).toBe(2);
  });

  it('mantiene la racha intacta durante una pausa y después de reanudarla', () => {
    const registros = Array.from({ length: 10 }, (_, i) => ({
      fecha: sumarDias('2026-12-10', i),
      marca: 'entrene' as const,
      origen: 'familia' as const,
    }));

    // Pausa cerrada del 20 al 27 de diciembre; el 28 vuelve a entrenar
    const res = calcularRacha({
      diasEntreno: [1, 3, 5],
      pausadaDesde: null,
      pausas: [{ desde: '2026-12-20', hasta: '2026-12-27', motivo: 'Lesión' }],
      hoy: '2026-12-28',
      registros: [...registros, { fecha: '2026-12-28', marca: 'entrene', origen: 'familia' }],
    });
    expect(res.pausada).toBe(false);
    expect(res.rachaActual).toBe(11);
    expect(res.mejorRacha).toBe(11);
  });

  it('conserva la racha pasada al cambiar los días de entreno con historialDias', () => {
    // Del 1 al 28 dic entrenaba L/Mi/V (1,3,5) y marcaba descanse en Ma/J (2,4).
    // Desde el 29 dic cambia a Ma/J (2,4).
    const registros = [
      { fecha: '2026-12-21', marca: 'entrene' as const, origen: 'familia' as const }, // lun
      { fecha: '2026-12-22', marca: 'descanse' as const, origen: 'familia' as const }, // mar (antes descanso)
      { fecha: '2026-12-23', marca: 'entrene' as const, origen: 'familia' as const }, // mié
      { fecha: '2026-12-24', marca: 'descanse' as const, origen: 'familia' as const }, // jue (antes descanso)
      { fecha: '2026-12-25', marca: 'entrene' as const, origen: 'familia' as const }, // vie
      { fecha: '2026-12-28', marca: 'entrene' as const, origen: 'familia' as const }, // lun
      { fecha: '2026-12-29', marca: 'entrene' as const, origen: 'familia' as const }, // mar (ahora entreno)
    ];

    const res = calcularRacha({
      diasEntreno: [2, 4],
      historialDias: [
        { desde: '1970-01-01', diasEntreno: [1, 3, 5] },
        { desde: '2026-12-29', diasEntreno: [2, 4] },
      ],
      pausadaDesde: null,
      hoy: '2026-12-29',
      registros,
    });
    expect(res.rachaActual).toBe(7);
    expect(res.mejorRacha).toBe(7);
  });

  it('usa los hitos dinámicos de insignias del catálogo cuando se proporcionan', () => {
    const registros = Array.from({ length: 10 }, (_, i) => ({
      fecha: sumarDias('2026-12-21', i),
      marca: 'entrene' as const,
      origen: 'familia' as const,
    }));

    const res = calcularRacha({
      diasEntreno: [1, 3, 5],
      pausadaDesde: null,
      hoy: '2026-12-30',
      registros,
      hitosInsignia: [
        { clave: 'racha_7', dias: 10, nombre: 'Diez días' },
        { clave: 'racha_14', dias: 14, nombre: 'Dos semanas' },
      ],
    });
    expect(res.insigniasAlcanzadas).toEqual(['racha_7']);
  });

  it('exige al menos un día de descanso por semana y valida ventana de 7 días', () => {
    expect(() => normalizarDiasEntreno([0, 1, 2, 3, 4, 5, 6])).toThrow();
    expect(normalizarDiasEntreno([5, 1, 3, 1])).toEqual([1, 3, 5]);

    expect(dentroDeVentanaRetroactiva('2026-12-30', '2026-12-30')).toBe(true);
    expect(dentroDeVentanaRetroactiva('2026-12-23', '2026-12-30')).toBe(true);
    expect(dentroDeVentanaRetroactiva('2026-12-22', '2026-12-30')).toBe(false);
    expect(dentroDeVentanaRetroactiva('2026-12-31', '2026-12-30')).toBe(false);
  });
});

describe('retos — 3 filtros inteligentes y reglas de seguridad', () => {
  it('sin edad confirmada o 6–8 años solo entrega impacto bajo; <12 nunca recibe impacto alto', () => {
    const pliometria = retoBase({ edad: 'todas', nivelImpacto: 'alto' });
    const agilidad = retoBase({ edad: 'todas', nivelImpacto: 'medio' });
    const tecnica = retoBase({ edad: 'todas', nivelImpacto: 'bajo' });

    // Sin edad: SOLO impacto bajo (igual de estricto que 6–8)
    expect(esRetoSeguroParaNino(pliometria, null)).toBe(false);
    expect(esRetoSeguroParaNino(agilidad, null)).toBe(false);
    expect(esRetoSeguroParaNino(tecnica, null)).toBe(true);

    // 6–8 años: SOLO impacto bajo
    expect(esRetoSeguroParaNino(pliometria, '6_8')).toBe(false);
    expect(esRetoSeguroParaNino(agilidad, '6_8')).toBe(false);
    expect(esRetoSeguroParaNino(tecnica, '6_8')).toBe(true);

    // 9–11 años: bajo o medio, nunca alto
    expect(esRetoSeguroParaNino(pliometria, '9_11')).toBe(false);
    expect(esRetoSeguroParaNino(agilidad, '9_11')).toBe(true);

    // 12+ años: permite alto
    expect(esRetoSeguroParaNino(pliometria, '12_14')).toBe(true);
    expect(esRetoSeguroParaNino(pliometria, '15_mas')).toBe(true);
  });

  it('prioriza la edad sobre el nivel (un niño de 9 años nivel Leyenda no recibe impacto alto)', () => {
    const candidatoInseguro = retoBase({
      id: 'plio',
      nombre: 'Saltos pliométricos',
      posiciones: ['delantero'],
      nivelImpacto: 'alto',
      nivelDificultad: 'avanzado',
    });
    const seguroDelantero = retoBase({
      id: 'control-del',
      nombre: 'Control orientado y definición',
      posiciones: ['delantero'],
      nivelImpacto: 'medio',
      nivelDificultad: 'intermedio',
    });

    const elegido = seleccionarRetoSeguro({
      candidato: candidatoInseguro,
      biblioteca: [candidatoInseguro, seguroDelantero],
      posicion: 'delantero',
      rangoEdad: '9_11',
      nivel: 5,
    });

    expect(elegido?.id).toBe('control-del');
    expect(dificultadPorNivel(1)).toBe('basico');
    expect(dificultadPorNivel(3)).toBe('intermedio');
    expect(dificultadPorNivel(5)).toBe('avanzado');
  });

  it('avisa superficie blanda cuando el reto es de césped o de impacto alto', () => {
    expect(requiereAvisoSuperficieBlanda({ tipoSuperficie: 'blanda', nivelImpacto: 'bajo' })).toBe(
      true,
    );
    expect(
      requiereAvisoSuperficieBlanda({ tipoSuperficie: 'cualquiera', nivelImpacto: 'alto' }),
    ).toBe(true);
    expect(requiereAvisoSuperficieBlanda({ tipoSuperficie: 'pared', nivelImpacto: 'bajo' })).toBe(
      false,
    );
  });

  it('calcula rango de edad desde fecha de nacimiento o respaldo configurado', () => {
    expect(edadDesdeFechaNacimiento('2017-06-10', '2026-12-30')).toBe(9);
    expect(rangoEdadEfectivo({ fechaNacimiento: '2017-06-10', hoy: '2026-12-30' })).toBe('9_11');
    expect(rangoEdadEfectivo({ fechaNacimiento: '2019-03-01', hoy: '2026-12-30' })).toBe('6_8');
    expect(
      rangoEdadEfectivo({ fechaNacimiento: null, rangoEdad: '12_14', hoy: '2026-12-30' }),
    ).toBe('12_14');
    expect(rangoEdadEfectivo({ fechaNacimiento: null, rangoEdad: null, hoy: '2026-12-30' })).toBe(
      null,
    );
  });

  it('suma los puntos de retos cumplidos al total de temporada respetando el tope del 20 %', () => {
    const entrenos = Array.from({ length: 10 }, (_, i) => ({
      fecha: `2026-12-${String(i + 1).padStart(2, '0')}`,
      presente: true,
    }));
    const sinRetos = calcularPuntos(entrenos, [], '2026-12', VALORES_YAKO, 0);
    const conRetos = calcularPuntos(entrenos, [], '2026-12', VALORES_YAKO, 200);
    const topeEsperado = Math.floor((sinRetos.total * 20) / 80);
    expect(sinRetos.retos).toBe(0);
    expect(conRetos.retos).toBe(topeEsperado);
    expect(conRetos.total).toBe(sinRetos.total + topeEsperado);
  });
});
