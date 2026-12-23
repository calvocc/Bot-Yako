import type { Boton, RespuestaBot } from '../channels/channel.types';
import { botonComando } from '../conversacion/comandos';
import { ETIQUETA_ROL_CORTA, type Rol } from '../identidad/roles';
import { COMANDO_AUTORIZAR_1581, compactarUuid } from '../retencion/encuestas.service';
import { textos as textosComunes } from '../textos/comunes';
import { textos } from '../textos/invitaciones';
import type { ResultadoCanje } from './invitaciones.service';

type CanjeConRol = Extract<ResultadoCanje, { estado: 'ok' }> & { rol: Rol };

/**
 * Copy de cada desenlace del canje, en un solo lugar.
 *
 * `/start` y `/unirme` canjean igual pero terminan distinto, así que compartir
 * los mensajes evita que se desincronicen.
 */
export function mensajeDeCanje(resultado: ResultadoCanje | CanjeConRol): RespuestaBot {
  switch (resultado.estado) {
    case 'ok':
      return {
        texto: textos.canje.ok(ETIQUETA_ROL_CORTA[resultado.rol], resultado.equipoNombre),
        botones: [botonComando('ayuda', textosComunes.botonAyuda())],
        // Recién ganó acceso a un equipo nuevo: su menú (nativo y /ayuda) se
        // queda corto hasta que se refresque.
        actualizarMenu: true,
      };

    case 'ya_eras_miembro':
      return {
        texto: textos.canje.yaEraMiembro(ETIQUETA_ROL_CORTA[resultado.rol], resultado.equipoNombre),
        botones: [botonComando('equipos', textos.canje.botonYaEraMiembro())],
      };

    case 'ok_jugador': {
      const botones: Boton[] = [];
      if (resultado.personaId) {
        const compacto = compactarUuid(resultado.personaId);
        botones.push(
          botonComando(COMANDO_AUTORIZAR_1581, '✅ Autorizar datos', `${compacto}:1`),
          botonComando(COMANDO_AUTORIZAR_1581, 'Solo ver info', `${compacto}:0`),
        );
      }
      botones.push(botonComando('ayuda', textosComunes.botonAyuda()));
      return {
        texto: textos.canje.okJugador(resultado.jugadorNombre, resultado.equipoNombre),
        botones,
        // Igual que 'ok': recién quedó vinculado a un jugador (Frente B), y
        // eso también le suma equipos a `equiposDe`.
        actualizarMenu: true,
      };
    }

    case 'ya_vinculado_jugador':
      return {
        texto: textos.canje.yaVinculadoJugador(resultado.jugadorNombre, resultado.equipoNombre),
        botones: [botonComando('mishijos', textos.canje.botonYaVinculadoJugador())],
      };

    case 'ok_personal':
      return {
        texto: textos.canje.okPersonal(
          resultado.academiaNombre,
          resultado.cargo,
          resultado.todosLosEquipos,
          resultado.equiposCount,
        ),
        botones: [botonComando('ayuda', textosComunes.botonAyuda())],
        actualizarMenu: true,
      };

    case 'ya_vinculado_personal':
      return {
        texto: textos.canje.yaVinculadoPersonal(resultado.academiaNombre),
        botones: [botonComando('equipos', textos.canje.botonYaEraMiembro())],
      };

    case 'ok_acudiente':
      return {
        texto: textos.acudiente.listo(resultado.ninoNombre),
        botones: [botonComando('mishijos', textos.canje.botonYaVinculadoJugador())],
        actualizarMenu: true,
      };

    case 'ya_vinculado_acudiente':
      return { texto: textos.acudiente.yaLoSigues(resultado.ninoNombre) };

    case 'no_existe':
      return { texto: textos.canje.noExiste() };

    case 'expirada':
      return { texto: textos.canje.expirada() };

    case 'agotada':
      return { texto: textos.canje.agotada() };

    case 'revocada':
      return { texto: textos.canje.revocada() };
  }
}
