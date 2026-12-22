import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { Injectable, Logger, Optional } from '@nestjs/common';
import { TypedConfigService } from '../config/config.service';

export interface ObjetoR2 {
  buffer: Buffer;
  contentType: string;
}

/**
 * Cliente liviano para Cloudflare R2 (compatible S3).
 *
 * El bucket es 100% privado: las fotos de menores nunca se publican en Internet
 * abierto y solo se entregan autenticadas a través de la API.
 */
@Injectable()
export class R2Service {
  private readonly logger = new Logger(R2Service.name);
  private readonly cliente: S3Client | null;
  private readonly bucket: string | null;

  constructor(@Optional() config?: TypedConfigService) {
    const accountId = config?.get('R2_ACCOUNT_ID');
    const endpointCustom = config?.get('R2_ENDPOINT');
    const accessKeyId = config?.get('R2_ACCESS_KEY_ID');
    const secretAccessKey = config?.get('R2_SECRET_ACCESS_KEY');
    const bucket = config?.get('R2_BUCKET');

    const endpoint =
      endpointCustom ?? (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : undefined);

    if (endpoint && accessKeyId && secretAccessKey && bucket) {
      this.bucket = bucket;
      this.cliente = new S3Client({
        region: 'auto',
        endpoint,
        forcePathStyle: Boolean(endpointCustom),
        credentials: { accessKeyId, secretAccessKey },
      });
    } else {
      this.bucket = null;
      this.cliente = null;
    }
  }

  get activo(): boolean {
    return this.cliente !== null && this.bucket !== null;
  }

  async subir(clave: string, contenido: Buffer, contentType: string): Promise<void> {
    if (!this.cliente || !this.bucket) {
      throw new Error('Almacenamiento R2 no configurado');
    }

    await this.cliente.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: clave,
        Body: contenido,
        ContentType: contentType,
        CacheControl: 'private, max-age=31536000, immutable',
      }),
    );
  }

  async obtener(clave: string): Promise<ObjetoR2 | null> {
    if (!this.cliente || !this.bucket) return null;

    try {
      const res = await this.cliente.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: clave,
        }),
      );
      if (!res.Body) return null;
      const bytes = await res.Body.transformToByteArray();
      return {
        buffer: Buffer.from(bytes),
        contentType: res.ContentType ?? 'application/octet-stream',
      };
    } catch (error) {
      const nombre = error instanceof Error ? error.name : '';
      const status =
        typeof error === 'object' && error !== null && '$metadata' in error
          ? (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
          : undefined;
      if (nombre === 'NoSuchKey' || status === 404) return null;
      this.logger.warn(
        `No se pudo leer objeto R2 ${clave}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return null;
    }
  }

  /**
   * Elimina un objeto en R2 de forma best-effort (nunca lanza excepciones).
   * Devuelve `true` solo si R2 estaba activo y confirmó la eliminación, para
   * que tareas como la purga diaria puedan reintentar si hubo fallo transitorio.
   */
  async eliminar(clave: string): Promise<boolean> {
    if (!this.cliente || !this.bucket) return false;

    try {
      await this.cliente.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: clave,
        }),
      );
      return true;
    } catch (error) {
      this.logger.warn(
        `No se pudo eliminar objeto R2 ${clave}: ${error instanceof Error ? error.message : String(error)}`,
      );
      return false;
    }
  }
}
