import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Pool } from 'pg';
import type { RecordAttemptDto } from './dto/record-attempt.dto';
import type { Attempt } from './interfaces/payment.interface';

const attemptColumns = 'id, order_id AS "orderId", amount_minor::text AS "amountMinor", currency, outcome';

@Injectable()
export class AttemptsService {
  constructor(@Inject(Pool) private readonly database: Pool) {}

  async record({ orderId, amountMinor, currency, outcome }: RecordAttemptDto) {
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
