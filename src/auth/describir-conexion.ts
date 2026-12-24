import { nombreDeChat, textos } from '../textos/chats';
import type { CanalIngreso } from './auth.service';
import type { ResultadoConexion } from './chats.service';

export function describirConexion(res: ResultadoConexion, canal: CanalIngreso): string {
  const chat = nombreDeChat(canal);

  switch (res.estado) {
    case 'pregunta':
      return textos.confirmar({ chat, cuenta: res.cuenta, dispositivo: res.dispositivo });
    case 'conectado':
      return textos.listo();
    case 'ya_estaba':
      return textos.yaEstaba(chat);
    case 'otra_cuenta':
      return textos.otraCuenta(chat);
    case 'tiene_otro':
      return textos.tieneOtro(chat);
    case 'no_existe':
      return textos.vencido();
  }
}
