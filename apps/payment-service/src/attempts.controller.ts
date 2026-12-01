import { BadRequestException, Body, ConflictException, Controller, Inject, Post } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';

interface Attempt {
  id: string;
  orderId: string;
  amountMinor: string;
  currency: string;
  outcome: 'SUCCESS' | 'FAILURE';
}

const attemptColumns = 'id, order_id AS "orderId", amount_minor::text AS "amountMinor", currency, outcome';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

@ApiTags('Mock payments')
@Controller('attempts')
export class AttemptsController {
  constructor(@Inject(Pool) private readonly database: Pool) {}

  @Post()
  @ApiBody({
    schema: {
      type: 'object',
      required: ['orderId', 'amountMinor', 'currency', 'outcome'],
      properties: {
        orderId: { type: 'string', format: 'uuid' },
        amountMinor: { type: 'string', example: '59900' },
        currency: { type: 'string', example: 'INR' },
        outcome: { type: 'string', enum: ['SUCCESS', 'FAILURE'] },
      },
    },
  })
  async record(@Body() body: unknown) {
    const attempt = body as Partial<Attempt> | null;
    if (!attempt || typeof attempt.orderId !== 'string' || !uuid.test(attempt.orderId) ||
        typeof attempt.amountMinor !== 'string' || !/^(0|[1-9]\d{0,18})$/.test(attempt.amountMinor) ||
        BigInt(attempt.amountMinor) > 9223372036854775807n ||
        typeof attempt.currency !== 'string' || !/^[A-Z]{3}$/.test(attempt.currency) ||
        (attempt.outcome !== 'SUCCESS' && attempt.outcome !== 'FAILURE')) {
      throw new BadRequestException('Provide a valid orderId, amountMinor, currency, and mock outcome');
    }
    const { orderId, amountMinor, currency, outcome } = attempt;
    const { rows: [inserted] } = await this.database.query<Attempt>(`
      INSERT INTO payments.attempts (id, order_id, amount_minor, currency, outcome)
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (order_id) DO NOTHING
      RETURNING ${attemptColumns}
    `, [randomUUID(), orderId, amountMinor, currency, outcome]);
    if (inserted) return inserted;

    const { rows: [existing] } = await this.database.query<Attempt>(
      `SELECT ${attemptColumns} FROM payments.attempts WHERE order_id = $1`, [orderId],
    );
    if (existing.amountMinor !== amountMinor || existing.currency !== currency || existing.outcome !== outcome) {
      throw new ConflictException('This order already has a different payment attempt');
    }
    return existing;
  }
}
