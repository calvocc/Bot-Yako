import { Injectable } from '@nestjs/common';

export interface AlertaRetencionResumen {
  color: 'verde' | 'amarillo' | 'rojo';
  score: number;
  hijos: string[];
  causaPrincipal: string | null;
}

export type ProveedorAlertasRetencion = (
  equipoId: string,
  usuarioId: string,
) => Promise<AlertaRetencionResumen[]>;

/**
 * Registro liviano para enchufar las alertas de retención (Fase 3) en `/alertas`
 * sin crear dependencia circular entre `EstadisticasModule` y `RetencionModule`
 * (mismo patrón que `RegistroAnalisis`).
 */
@Injectable()
export class RegistroAlertasRetencion {
  private proveedor: ProveedorAlertasRetencion | null = null;

  registrar(proveedor: ProveedorAlertasRetencion): void {
    this.proveedor = proveedor;
  }

  obtener(equipoId: string, usuarioId: string): Promise<AlertaRetencionResumen[]> {
    return this.proveedor ? this.proveedor(equipoId, usuarioId) : Promise.resolve([]);
  }
}
