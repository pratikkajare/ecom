export interface RequestedItem {
  productId: string;
  quantity: number;
}

export interface CatalogProduct {
  name: string;
  sku: string;
  price: string;
  currency: string;
}

export interface OrderItem extends RequestedItem {
  name: string;
  sku: string;
  unitPrice: string;
}

export type Outcome = 'SUCCESS' | 'FAILURE';
type Decision = Outcome | 'EXPIRE';
type Status =
  | 'RESERVING' | 'OUT_OF_STOCK' | 'PENDING_PAYMENT' | 'PROCESSING_PAYMENT'
  | 'CONFIRMED' | 'PAYMENT_FAILED' | 'EXPIRED';

export interface Order {
  id: string;
  customerId: string;
  requestHash: string;
  items: OrderItem[];
  amountMinor: string;
  currency: string;
  status: Status;
  reservationId: string | null;
  paymentId: string | null;
  paymentDecision: Decision | null;
  expiresAt: Date | null;
  createdAt: Date;
}
