import { BadRequestException } from '@nestjs/common';

export type LoginDto = {
  email: string;
  password: string;
};

export type RegisterDto = LoginDto & {
  name: string;
};

export function parseLogin(body: unknown): LoginDto {
  const input = body as { email?: unknown; password?: unknown } | null;
  const email = typeof input?.email === 'string' ? input.email.trim().toLowerCase() : '';
  const password = typeof input?.password === 'string' ? input.password : '';
  if (email.length > 254 || !/^[^\s@]+@[^\s@.]+(?:\.[^\s@.]+)+$/.test(email) || password.length < 10 || password.length > 128) {
    throw new BadRequestException('Provide a valid email and a password of 10 to 128 characters');
  }
  return { email, password };
}

export function parseRegistration(body: unknown): RegisterDto {
  const credentials = parseLogin(body);
  const input = body as { name?: unknown } | null;
  const name = typeof input?.name === 'string' ? input.name.trim() : '';
  if (!name || name.length > 100) throw new BadRequestException('Provide a name of 1 to 100 characters');
  return { ...credentials, name };
}
