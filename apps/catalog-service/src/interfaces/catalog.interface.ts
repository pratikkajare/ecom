export type ProductStatus = 'ACTIVE' | 'DRAFT' | 'ARCHIVED';

export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string;
  categoryId: string;
  categoryName: string;
  price: string;
  currency: string;
}

export interface AdminProduct extends Omit<Product, 'categoryName'> {
  status: ProductStatus;
}

export interface Category {
  id: string;
  name: string;
}
