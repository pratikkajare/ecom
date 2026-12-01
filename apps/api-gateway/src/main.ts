import 'reflect-metadata';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { CommerceController } from './commerce.controller';

const service = 'api-gateway';

@Controller('health')
class HealthController {
  @Get()
  health() { return { status: 'ok', service }; }
}
@Module({ controllers: [HealthController, CommerceController] })
class AppModule {}
async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['log', 'error', 'warn'] });
  app.enableShutdownHooks();
  const config = new DocumentBuilder().setTitle(service).setVersion('1.0').build();
  SwaggerModule.setup('docs', app, SwaggerModule.createDocument(app, config));
  await app.listen(Number(process.env.PORT ?? 3001), '0.0.0.0');
}
void bootstrap();
