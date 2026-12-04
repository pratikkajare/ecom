import { BadRequestException } from '@nestjs/common';

export type RefundDto = {
  key: string;
  amountMinor: string;
};

export function parseRefund(key: string | undefined, body: unknown): RefundDto {
  const amountMinor = (body as { amountMinor?: unknown } | null)?.amountMinor;
  if (!key || !/^[a-zA-Z0-9._:-]{1,128}$/.test(key) || typeof amountMinor !== 'string' ||
      !/^[1-9]\d{0,18}$/.test(amountMinor) || BigInt(amountMinor) > 9223372036854775807n) {
    throw new BadRequestException('Provide an idempotency key and a positive amountMinor string');
  }
  return { key, amountMinor };
}
