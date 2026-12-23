import { ProveedorIa, type PedidoIa, type RespuestaIa } from '../proveedor-ia';

/**
 * Proveedor guionado para los tests: devuelve las respuestas en orden y
 * guarda cada pedido para poder revisar qué se le mandó a "la IA" (por
 * ejemplo, que ningún nombre real salió del bot).
 */
export class ProveedorIaFalso extends ProveedorIa {
  readonly proveedor = 'falso';
  readonly modelo = 'guion';
  readonly activo: boolean = true;
  readonly pedidos: PedidoIa[] = [];

  constructor(private readonly guion: (Partial<RespuestaIa> | Error)[]) {
    super();
  }

  responder(pedido: PedidoIa): Promise<RespuestaIa> {
    // Copia: el agente sigue agregando mensajes al mismo arreglo.
    this.pedidos.push({ ...pedido, mensajes: [...pedido.mensajes] });

    const siguiente = this.guion.shift();

    if (!siguiente) return Promise.reject(new Error('El guion se terminó'));

    if (siguiente instanceof Error) return Promise.reject(siguiente);

    return Promise.resolve({
      llamadas: [],
      uso: { entrada: 10, salida: 5 },
      ...siguiente,
    });
  }
}
