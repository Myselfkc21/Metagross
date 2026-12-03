import { UnauthorizedException, type ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Repository } from 'typeorm';
import type { User } from '../../database/entities/user.entity';
import type { AuthenticatedRequest } from './auth.decorators';
import { JwtAuthGuard } from './jwt-auth.guard';

const SECRET = 'test-secret-test-secret-test-secret';

describe('JwtAuthGuard', () => {
  const jwt = new JwtService({ secret: SECRET });
  const user = { id: 3, email: 'a@b.c', name: 'Ada', is_demo: false } as User;
  const users = {
    findOneBy: ({ id }: { id: number }) =>
      Promise.resolve(id === user.id ? user : null),
  } as unknown as Repository<User>;

  const run = async ({
    isPublic = false,
    headers = {},
    query = {},
  }: {
    isPublic?: boolean;
    headers?: Record<string, string>;
    query?: Record<string, string>;
  }) => {
    const reflector = {
      getAllAndOverride: () => isPublic,
    } as unknown as Reflector;
    const request = { headers, query } as unknown as AuthenticatedRequest;
    const context = {
      getHandler: () => null,
      getClass: () => null,
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    const allowed = await new JwtAuthGuard(reflector, jwt, users).canActivate(
      context,
    );
    return { allowed, request };
  };

  const token = (sub: string, secret = SECRET) =>
    new JwtService({ secret }).sign({ sub });

  it('lets public routes through without a token', async () => {
    await expect(run({ isPublic: true })).resolves.toMatchObject({
      allowed: true,
    });
  });

  it('accepts a bearer token and attaches the user', async () => {
    const { allowed, request } = await run({
      headers: { authorization: `Bearer ${token('3')}` },
    });
    expect(allowed).toBe(true);
    expect(request.user).toEqual({
      id: 3,
      email: 'a@b.c',
      name: 'Ada',
      isDemo: false,
    });
  });

  it('accepts an access_token query parameter (for EventSource)', async () => {
    const { request } = await run({ query: { access_token: token('3') } });
    expect(request.user.id).toBe(3);
  });

  it.each([
    ['no token', {}],
    [
      'a token signed with another secret',
      { authorization: `Bearer ${token('3', 'x'.repeat(40))}` },
    ],
    ['a token for a deleted user', { authorization: `Bearer ${token('99')}` }],
  ])('rejects %s', async (_label, headers) => {
    await expect(run({ headers })).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
