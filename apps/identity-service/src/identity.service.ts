import { ConflictException, Inject, Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Pool } from 'pg';
import type { LoginDto, RegisterDto } from './dto/credentials.dto';
import type { User, UserSession, UserWithPassword } from './interfaces/user.interface';

const derive = promisify(scrypt);
const digest = (token: string) => createHash('sha256').update(token).digest('hex');
const columns = 'id, email, full_name AS "name", role';

@Injectable()
export class IdentityService {
  constructor(@Inject(Pool) private readonly database: Pool) {}

  async checkReadiness() {
    try {
      await this.database.query('SELECT 1 FROM identity.users LIMIT 1');
    } catch {
      throw new ServiceUnavailableException('Identity database or schema unavailable');
    }
  }

  async register({ email, password, name }: RegisterDto) {
    const salt = randomBytes(16).toString('hex');
    const hash = (await derive(password, salt, 64) as Buffer).toString('hex');
    const { rows: [user] } = await this.database.query<User>(`
      INSERT INTO identity.users (id, email, full_name, password_hash)
      VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING RETURNING ${columns}
    `, [randomUUID(), email, name, salt + ':' + hash]);
    if (!user) throw new ConflictException('An account already exists for this email');
    return this.issue(user);
  }

  async login({ email, password }: LoginDto) {
    const { rows: [record] } = await this.database.query<UserWithPassword>(`
      SELECT ${columns}, password_hash AS "passwordHash" FROM identity.users WHERE email = $1
    `, [email]);
    const [salt, hash] = record?.passwordHash.split(':') ?? ['0'.repeat(32), '0'.repeat(128)];
    const actual = await derive(password, salt, 64) as Buffer;
    if (!timingSafeEqual(actual, Buffer.from(hash, 'hex')) || !record) {
      throw new UnauthorizedException('Email or password is incorrect');
    }
    return this.issue({ id: record.id, email: record.email, name: record.name, role: record.role });
  }

  async session(token: string) {
    const { rows: [user] } = await this.database.query<User>(`
      SELECT u.id, u.email, u.full_name AS "name", u.role
      FROM identity.sessions s JOIN identity.users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()
    `, [digest(token)]);
    if (!user) throw new UnauthorizedException('Session expired');
    return user;
  }

  async logout(token: string) {
    await this.database.query('DELETE FROM identity.sessions WHERE token_hash = $1', [digest(token)]);
    return { ok: true };
  }

  private async issue(user: User): Promise<UserSession> {
    const token = randomBytes(32).toString('hex');
    await this.database.query('DELETE FROM identity.sessions WHERE user_id = $1 AND expires_at <= now()', [user.id]);
    await this.database.query(`
      INSERT INTO identity.sessions (token_hash, user_id, expires_at)
      VALUES ($1, $2, now() + interval '8 hours')
    `, [digest(token), user.id]);
    return { user, token };
  }
}
