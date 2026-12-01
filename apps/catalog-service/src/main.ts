import 'reflect-metadata';
import { Controller, Get, Module, ServiceUnavailableException } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Pool } from 'pg';
import { CatalogController } from './catalog.controller';

const service = 'catalog-service';
const databaseUrl = process.env.CATALOG_DATABASE_URL || process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('Set DATABASE_URL or CATALOG_DATABASE_URL');
const parsedUrl = URL.parse(databaseUrl);
if (!parsedUrl || !['postgres:', 'postgresql:'].includes(parsedUrl.protocol)) {
  throw new Error('The configured database URL must be a valid PostgreSQL URL');
}
const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000 });

@Controller('health')
class HealthController {
  @Get()
  health() { return { status: 'ok', service }; }

  @Get('ready')
  async ready() {
    try { await pool.query('SELECT 1 FROM catalog.products LIMIT 1'); return { status: 'ok', service }; }
    catch { throw new ServiceUnavailableException('Catalog database or schema unavailable'); }
  }
}
@Module({
  controllers: [HealthController, CatalogController],
  providers: [{ provide: Pool, useValue: pool }],
})
class AppModule {}
async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['log', 'error', 'warn'] });
  app.enableShutdownHooks();
  const config = new DocumentBuilder().setTitle(service).setVersion('1.0').build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
  await app.listen(Number(process.env.PORT ?? 3002), '0.0.0.0');
}
void bootstrap();
