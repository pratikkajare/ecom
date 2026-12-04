import 'reflect-metadata';
import { installHttp } from '@ecom/runtime';
import { Controller, Get, Inject, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Pool } from 'pg';
import { CatalogController } from './catalog.controller';
import { CatalogAdminController } from './catalog-admin.controller';
import { CatalogAdminService } from './catalog-admin.service';
import { CatalogService } from './catalog.service';
import { CATALOG_DATABASE, createCatalogDatabase } from './db/catalog.database';

const service = 'catalog-service';
const databaseUrl = process.env.CATALOG_DATABASE_URL || process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('Set DATABASE_URL or CATALOG_DATABASE_URL');
const parsedUrl = URL.parse(databaseUrl);
if (!parsedUrl || !['postgres:', 'postgresql:'].includes(parsedUrl.protocol)) {
  throw new Error('The configured database URL must be a valid PostgreSQL URL');
}
const pool = new Pool({ connectionString: databaseUrl, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
pool.on('error', () => console.error(JSON.stringify({ service: 'catalog-service', event: 'database_idle_connection_lost' })));

@Controller('health')
class HealthController {
  constructor(@Inject(CatalogService) private readonly catalog: CatalogService) {}

  @Get()
  health() { return { status: 'ok', service }; }

  @Get('ready')
  async ready() {
    await this.catalog.checkReadiness();
    return this.health();
  }
}
@Module({
  controllers: [HealthController, CatalogController, CatalogAdminController],
  providers: [
    CatalogService,
    CatalogAdminService,
    { provide: CATALOG_DATABASE, useValue: createCatalogDatabase(pool) },
  ],
})
class AppModule {}
async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['log', 'error', 'warn'] });
  installHttp(app, 'catalog-service');
  app.enableShutdownHooks();
  const config = new DocumentBuilder().setTitle(service).setVersion('1.0').build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
  await app.listen(Number(process.env.PORT ?? 3002), process.env.HOST ?? '127.0.0.1');
}
void bootstrap();
