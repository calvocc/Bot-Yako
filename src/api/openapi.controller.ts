import { Controller, Get } from '@nestjs/common';
import { documentoOpenApi, type DocumentoOpenApi } from './openapi';

/** Especificación OpenAPI 3.1 para generar el cliente tipado del panel Next.js. */
@Controller('api/v1')
export class OpenApiController {
  private readonly spec: DocumentoOpenApi = documentoOpenApi();

  @Get('openapi.json')
  obtener(): DocumentoOpenApi {
    return this.spec;
  }
}
