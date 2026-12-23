import { Seudonimos } from './seudonimos';

const plantel = new Seudonimos([
  { id: 'h', nombre: 'Hernán Rosas', dorsal: 19 },
  { id: 'j1', nombre: 'Juan Pérez', dorsal: 8 },
  { id: 'j2', nombre: 'Juan Gómez', dorsal: 11 },
  { id: 'sin', nombre: 'Tomás', dorsal: null },
  { id: 'r1', nombre: 'Martín Díaz', dorsal: 4 },
  { id: 'r2', nombre: 'Samuel Ríos', dorsal: 4 },
]);

describe('Seudonimos', () => {
  it('usa el dorsal cuando es único y un correlativo si no', () => {
    expect(plantel.alias('h')).toBe('J19');
    expect(plantel.alias('sin')).toBe('S1');
    // Dorsal repetido: no puede ser J4 para los dos.
    expect(plantel.alias('r1')).toBe('S2');
    expect(plantel.alias('r2')).toBe('S3');
    expect(plantel.idDe('j19')).toBe('h');
    expect(plantel.idDe('J99')).toBeNull();
  });

  it('anonimiza nombre completo y de pila, sin importar tildes ni mayúsculas', () => {
    expect(plantel.anonimizar('¿Cómo le fue a hernan rosas?')).toBe('¿Cómo le fue a J19?');
    expect(plantel.anonimizar('¿Y Hernán en la Copa?')).toBe('¿Y J19 en la Copa?');
    expect(plantel.anonimizar('Tomás, ¿cuántos minutos?')).toBe('S1, ¿cuántos minutos?');
  });

  it('un nombre de pila compartido queda con los dos alias, para que la IA pregunte', () => {
    expect(plantel.anonimizar('¿Cuántos goles lleva Juan?')).toBe('¿Cuántos goles lleva J8/J11?');
    expect(plantel.anonimizar('¿Y Juan Gómez?')).toBe('¿Y J11?');
  });

  it('no toca palabras que solo empiezan igual que un nombre', () => {
    expect(plantel.anonimizar('Juanita y Hernández')).toBe('Juanita y Hernández');
  });

  it('revierte los alias al nombre', () => {
    expect(plantel.revertir('J19 recuperó más que S1; J8/J11 empatados. J190 no existe.')).toBe(
      'Hernán Rosas recuperó más que Tomás; Juan Pérez/Juan Gómez empatados. J190 no existe.',
    );
  });

  it('para una familia puede dejar solo el nombre de su hijo', () => {
    expect(plantel.revertir('J19 va detrás de S1 y J8.', plantel.idDe('J19')!)).toBe(
      'Hernán Rosas va detrás de otro jugador y otro jugador.',
    );
  });
});
