import { Global, Module } from '@nestjs/common';
import { CacheRapidaService } from '../cache/cache-rapida.service';
import { RedisService } from './redis.service';

@Global()
@Module({
  providers: [RedisService, CacheRapidaService],
  exports: [RedisService, CacheRapidaService],
})
export class RedisModule {}
