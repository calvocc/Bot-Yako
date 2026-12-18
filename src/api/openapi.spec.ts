import { documentoOpenApi } from './openapi';

describe('documentoOpenApi', () => {
  it('expone OpenAPI 3.1.0 con esquemas de sesión y todas las áreas del panel', () => {
    const doc = documentoOpenApi();

    expect(doc.openapi).toBe('3.1.0');
    expect(doc.components.securitySchemes).toHaveProperty('bearerAuth');
    expect(doc.components.securitySchemes).toHaveProperty('cookieAuth');

    const rutasEsperadas = [
      '/yo',
      '/auth/salir',
      '/auth/intento',
      '/auth/intento/{intentoId}',
      '/auth/intento/{intentoId}/canjear',
      '/auth/cambiar-cara',
      '/auth/passkey/registro/opciones',
      '/auth/passkey/registro/verificar',
      '/auth/passkey/ingreso/opciones',
      '/auth/passkey/ingreso/verificar',
      '/auth/passkeys',
      '/auth/passkeys/{passkeyId}',
      '/auth/invitado',
      '/academias/{academiaId}/equipos',
      '/equipos/{equipoId}/asistencia',
      '/equipos/{equipoId}/jugadores',
      '/equipos/{equipoId}/estadisticas',
      '/equipos/{equipoId}/alertas',
      '/equipos/{equipoId}/entrenamientos',
      '/equipos/{equipoId}/entrenamientos/{entrenamientoId}',
      '/academias/{academiaId}/ninos',
      '/academias/{academiaId}/ninos/duplicados',
      '/academias/{academiaId}/ninos/fusionar',
      '/academias/{academiaId}/ninos/{personaId}/activar',
      '/academias/{academiaId}/ninos/{personaId}/inactivar',
      '/academias/{academiaId}/ninos/{personaId}/cancelar-inactivacion',
      '/academias/{academiaId}/ninos/{personaId}/historial',
      '/academias/{academiaId}/cobros/configuracion',
      '/academias/{academiaId}/cobros/puntuales',
      '/academias/{academiaId}/cobros/cuentas/{cuentaId}/pagos',
      '/academias/{academiaId}/cobros/cuentas/{cuentaId}/anular',
      '/academias/{academiaId}/cobros/pagos/{pagoId}/comprobante',
      '/academias/{academiaId}/cobros/ninos/{personaId}/paz-y-salvo',
      '/academias/{academiaId}/facturacion',
      '/academias/{academiaId}/facturacion/facturas/{facturaId}',
      '/academias/{academiaId}/entrenadores',
      '/academias/{academiaId}/comunicados',
      '/academias/{academiaId}/invitados',
      '/academias/{academiaId}/invitados/{invitadoId}',
      '/academias/{academiaId}/ia/preguntar',
      '/academias/{academiaId}/ia/consultas/{consultaId}/calificar',
      '/familia/hijos',
      '/familia/hijos/{personaId}',
      '/familia/hijos/{personaId}/foto',
      '/familia/pagos',
      '/familia/pagos/{pagoId}/comprobante',
      '/familia/hijos/{personaId}/paz-y-salvo',
      '/familia/comunicados',
      '/familia/autorizacion',
      '/familia/preguntas',
      '/familia/preguntas/{preguntaId}/responder',
      '/familia/encuestas-salida/{encuestaId}/responder',
      '/academias/{academiaId}/retencion/resumen',
      '/academias/{academiaId}/retencion/familias',
      '/academias/{academiaId}/retencion/familias/{semaforoId}',
      '/academias/{academiaId}/retencion/familias/{semaforoId}/seguimientos',
      '/academias/{academiaId}/retencion/recalcular',
      '/academias/{academiaId}/retencion/configuracion',
      '/torneos',
      '/torneos/{id}',
      '/torneos/{id}/categorias/{cid}',
      '/torneos/{id}/invitaciones',
      '/torneo-invitaciones/{token}',
      '/torneos/{id}/inscripciones/{iid}',
      '/torneos/{id}/inscripciones/{iid}/pagos',
      '/torneos/canjear',
      '/torneos/{id}/categorias/{cid}/sugerencia',
      '/torneos/{id}/categorias/{cid}/fases',
      '/torneos/{id}/sedes-canchas/{canchaId}',
      '/torneos/{id}/calendario',
      '/torneos/{id}/calendario/generar',
      '/torneos/{id}/calendario/publicar',
      '/torneos/{id}/partidos/{pid}',
      '/torneo-invitaciones/{token}/equipos',
      '/torneo-plantillas',
      '/torneos/{id}/por-aprobar',
      '/torneo-partidos/{pid}/planilla',
      '/torneo-partidos/{pid}/aprobar',
      '/torneo-partidos/{pid}/walkover',
      '/torneo-partidos/{pid}/reclamos',
      '/torneos/{id}/tabla',
      '/torneos/{id}/goleadores',
      '/torneos/{id}/valla',
      '/torneos/{id}/categorias/{cid}/cerrar-grupos',
      '/torneos/{id}/llaves',
      '/academias/{academiaId}/estado-invitada',
      '/academias/{academiaId}/activar-yako',
      '/torneo-invitaciones/{token}/unirse-invitada',
      '/organizadores',
      '/organizadores/{id}/aliado',
      '/organizadores/{id}/torneos/{torneoId}/canjear-creditos',
      '/torneos/{id}/inscripciones/{iid}/pagos/{pagoId}/comprobante',
      '/torneos-publicos/{slug}',
      '/familia/torneos',
      '/academias/{academiaId}/personal',
      '/academias/{academiaId}/personal/{personalId}',
      '/academias/{academiaId}/personal/{personalId}/estado',
      '/academias/{academiaId}/personal/{personalId}/invitacion',
      '/academias/{academiaId}/equipos/{equipoId}/personal',
      '/personal-invitaciones/{token}',
      '/personal-invitaciones/{token}/aceptar',
      '/openapi.json',
    ];

    for (const ruta of rutasEsperadas) {
      expect(doc.paths[ruta]).toBeDefined();
    }

    // Todos los PUT deben declarar requestBody para codegen de cliente tipado.
    for (const [, metodos] of Object.entries(doc.paths)) {
      if (metodos.put) {
        expect(metodos.put.requestBody).toBeDefined();
      }
    }
  });
});
