/** Lo que el bot pide antes de crear la academia, igual que la página. */
export async function crearAcademiaPorChat(
  decir: (texto: string) => Promise<unknown>,
  tocar: (id: string) => Promise<unknown>,
  nombre: string,
): Promise<void> {
  await decir('/start');
  await tocar('onb:crear');
  await decir(nombre);
  await decir('Medellín');
  await decir('Carolina Díaz');
  await decir('300 555 0188');
  await tocar('onb:acepto');
}
