export type PaymentOutcome = 'SUCCESS' | 'FAILURE';

export interface Attempt {
  id: string;
  orderId: string;
  amountMinor: string;
  currency: string;
  outcome: PaymentOutcome;
}

export interface Refund {
  id: string;
  amountMinor: string;
  createdAt: Date;
}

export interface CapturedAttempt {
  id: string;
  amount_minor: string;
}
