import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { User } from '../../database/entities/user.entity';
import { AuthenticatedRequest, IS_PUBLIC } from './auth.decorators';

/**
 * Applied to every route. Accepts `Authorization: Bearer <token>`, or an
 * `access_token` query parameter for clients that can't set headers, such as
 * the browser's EventSource used for live updates.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    @InjectRepository(User) private readonly users: Repository<User>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const token = extractToken(request);
    if (!token) throw new UnauthorizedException('Sign in to continue');

    let userId: number;
    try {
      userId = Number((await this.jwt.verifyAsync<{ sub: string }>(token)).sub);
    } catch {
      throw new UnauthorizedException('Your session has expired');
    }

    const user = await this.users.findOneBy({ id: userId });
    if (!user) throw new UnauthorizedException('Account not found');

    request.user = {
      id: user.id,
      email: user.email,
      name: user.name,
      isDemo: user.is_demo,
    };
    return true;
  }
}

function extractToken(request: AuthenticatedRequest): string | undefined {
  const [scheme, value] = request.headers.authorization?.split(' ') ?? [];
  if (scheme === 'Bearer' && value) return value;
  const query = request.query.access_token;
  return typeof query === 'string' ? query : undefined;
}
