import {
  createParamDecorator,
  ExecutionContext,
  SetMetadata,
} from '@nestjs/common';
import type { Request } from 'express';

/** The signed-in user, as attached to the request by `JwtAuthGuard`. */
export interface AuthUser {
  id: number;
  email: string;
  name: string;
  isDemo: boolean;
}

export type AuthenticatedRequest = Request & { user: AuthUser };

export const IS_PUBLIC = 'isPublic';

/** Lets a route be called without signing in. */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** Injects the signed-in user into a route handler. */
export const CurrentUser = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): AuthUser =>
    ctx.switchToHttp().getRequest<AuthenticatedRequest>().user,
);
