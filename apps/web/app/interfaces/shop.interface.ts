export interface Product {
  id: string;
  sku: string;
  name: string;
  description: string;
  price: string;
  currency: string;
  categoryId: string;
  categoryName?: string;
  status?: string;
}

export interface Customer {
  id: string;
  email: string;
  name: string;
  role: 'customer' | 'admin';
}

export interface Category {
  id: string;
  name: string;
}

export interface Stock {
  availableQuantity: number;
  reservedQuantity: number;
}

export interface Order {
  id: string;
  status: string;
  total: string;
  currency: string;
  createdAt: string;
  expiresAt: string | null;
  items: { productId: string; name: string; unitPrice: string; quantity: number }[];
}

export interface Notice {
  id: string;
  orderId: string;
  message: string;
  createdAt: string;
}

export interface Refund {
  id: string;
  amountMinor: string;
  createdAt: string;
}
