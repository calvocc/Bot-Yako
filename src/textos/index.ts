import { textos as altaAcademia } from './alta-academia';
import { textos as altaFamilia } from './alta-familia';
import { textos as auth } from './auth';
import { textos as chats } from './chats';
import { textos as cobros } from './cobros';
import { textos as comunes } from './comunes';
import { textos as entrenamientos } from './entrenamientos';
import { textos as equipos } from './equipos';
import { textos as estadisticas } from './estadisticas';
import { textos as facturacion } from './facturacion';
import { textos as ia } from './ia';
import { textos as invitaciones } from './invitaciones';
import { textos as jugadores } from './jugadores';
import { textos as ninos } from './ninos';
import { textos as onboarding } from './onboarding';
import { textos as pasosComunes } from './pasos-comunes';
import { textos as partidos } from './partidos';
import { textos as permisos } from './permisos';
import { textos as resumen } from './resumen';
import { textosRetencion as retencion } from './retencion';
import { textos as router } from './router';
import { textos as torneos } from './torneos';
import { textos as whatsapp } from './whatsapp';

/**
 * Catálogo centralizado de todos los textos y botones que ve un usuario.
 *
 * Un archivo por dominio (mismo patrón que `src/db/schema/`), todos
 * reexportados acá: cambiar cualquier mensaje del bot es editar una función
 * en un solo lugar, sin rastrear en qué `.flujo.ts` vive. El dominio de
 * eventos (panel en vivo, bitácora) queda aparte en `src/eventos/mensajes.ts`
 * — ya seguía este mismo patrón desde antes de este catálogo.
 *
 * Ningún call site importa este índice todavía (cada uno importa su archivo
 * de dominio directo); queda como el punto único al que engancharse el día
 * que haga falta importar el catálogo completo. `index.spec.ts` compara esta
 * lista contra los archivos que de verdad existen en el directorio, así que
 * agregar un dominio nuevo sin registrarlo acá (o viceversa) rompe el test en
 * vez de desincronizarse en silencio.
 */
export const textos = {
  altaAcademia,
  altaFamilia,
  auth,
  chats,
  comunes,
  pasosComunes,
  onboarding,
  equipos,
  jugadores,
  ninos,
  facturacion,
  cobros,
  invitaciones,
  permisos,
  partidos,
  resumen,
  estadisticas,
  entrenamientos,
  ia,
  retencion,
  router,
  torneos,
  whatsapp,
};
