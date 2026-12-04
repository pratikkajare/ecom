export interface Item {
  productId: string;
  quantity: number;
}

export type FinalStatus = 'COMMITTED' | 'RELEASED';

export interface Reservation {
  id: string;
  orderId: string;
  status: 'RESERVED' | 'REJECTED' | FinalStatus;
}

export interface Stock {
  productId: string;
  availableQuantity: number;
  reservedQuantity: number;
}
