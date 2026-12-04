import { Body, Controller, Get, Inject, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import { CatalogAdminService } from './catalog-admin.service';
import { parseSaveProduct } from './dto/save-product.dto';

@Controller('admin/products')
export class CatalogAdminController {
  constructor(@Inject(CatalogAdminService) private readonly catalog: CatalogAdminService) {}

  @Get()
  list() {
    return this.catalog.list();
  }

  @Get(':id')
  get(@Param('id', ParseUUIDPipe) id: string) {
    return this.catalog.get(id);
  }

  @Post()
  create(@Body() body: unknown) {
    return this.catalog.create(parseSaveProduct(body));
  }

  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    return this.catalog.update(id, parseSaveProduct(body));
  }
}
