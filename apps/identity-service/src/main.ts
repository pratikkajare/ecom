import 'reflect-metadata';
import { installHttp } from '@ecom/runtime';
import { Controller, Get, Inject, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { Pool } from 'pg';
import { IdentityController } from './identity.controller';
import { IdentityService } from './identity.service';

const connectionString = process.env.IDENTITY_DATABASE_URL || process.env.DATABASE_URL;
if (!connectionString) throw new Error('Set IDENTITY_DATABASE_URL or DATABASE_URL');
const pool = new Pool({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
pool.on('error', () => console.error(JSON.stringify({ service: 'identity-service', event: 'database_idle_connection_lost' })));

@Controller('health')
class HealthController {
  constructor(@Inject(IdentityService) private readonly identity: IdentityService) {}

  @Get()
  health() { return { status: 'ok', service: 'identity-service' }; }

  @Get('ready')
  async ready() {
    await this.identity.checkReadiness();
    return this.health();
  }
}

@Module({
  controllers: [HealthController, IdentityController],
  providers: [IdentityService, { provide: Pool, useValue: pool }],
})
class AppModule {}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  installHttp(app, 'identity-service');
  app.enableShutdownHooks();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('identity-service').build()));
  await app.listen(Number(process.env.PORT ?? 3006), process.env.HOST ?? '127.0.0.1');
}
void bootstrap();
