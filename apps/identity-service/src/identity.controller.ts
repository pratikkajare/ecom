import { Body, Controller, Get, Headers, Inject, Post, UnauthorizedException } from '@nestjs/common';
import { IdentityService } from './identity.service';
import { parseLogin, parseRegistration } from './dto/credentials.dto';

function sessionToken(header: string | undefined) {
  const token = header?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
  if (!token) throw new UnauthorizedException('Sign in to continue');
  return token;
}

@Controller('api/v1/auth')
export class IdentityController {
  constructor(@Inject(IdentityService) private readonly identity: IdentityService) {}

  @Post('register')
  async register(@Body() body: unknown) {
    return this.identity.register(parseRegistration(body));
  }

  @Post('login')
  async login(@Body() body: unknown) {
    return this.identity.login(parseLogin(body));
  }

  @Get('session')
  async session(@Headers('authorization') header?: string) {
    return this.identity.session(sessionToken(header));
  }

  @Post('logout')
  async logout(@Headers('authorization') header?: string) {
    return this.identity.logout(sessionToken(header));
  }
}
