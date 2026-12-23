import { ExecutionContext, HttpException, HttpStatus } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { RATE_LIMIT_KEY, RateLimitConfig, RateLimitGuard } from './rate-limit.guard';

function createMockContext(opts: {
  ip?: string;
  forwardedFor?: string;
  userId?: string;
  method?: string;
  path?: string;
}): { ctx: ExecutionContext; headers: Record<string, string> } {
  const headers: Record<string, string> = {};
  const req = {
    ip: opts.ip ?? '127.0.0.1',
    method: opts.method ?? 'POST',
    baseUrl: '/api/v1',
    path: opts.path ?? '/auth/login',
    route: { path: opts.path ?? '/auth/login' },
    url: opts.path ?? '/auth/login',
    headers: opts.forwardedFor ? { 'x-forwarded-for': opts.forwardedFor } : {},
    user: opts.userId ? { id: opts.userId } : undefined,
  };
  const res = {
    setHeader: (k: string, v: string) => {
      headers[k] = v;
    },
  };
  const ctx = {
    getType: () => 'http',
    getHandler: () => () => undefined,
    getClass: () => class TestController {},
    switchToHttp: () => ({
      getRequest: () => req,
      getResponse: () => res,
    }),
  } as unknown as ExecutionContext;
  return { ctx, headers };
}

describe('RateLimitGuard', () => {
  let reflector: Reflector;
  let guard: RateLimitGuard;

  beforeEach(() => {
    reflector = new Reflector();
    guard = new RateLimitGuard(reflector);
  });

  it('autorise les requêtes sous la limite et renseigne les en-têtes X-RateLimit-*', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue({
      limit: 3,
      windowSeconds: 60,
    } as RateLimitConfig);

    const { ctx, headers } = createMockContext({ ip: '10.0.0.1', path: '/auth/login' });
    expect(guard.canActivate(ctx)).toBe(true);
    expect(headers['X-RateLimit-Limit']).toBe('3');
    expect(headers['X-RateLimit-Remaining']).toBe('2');
  });

  it('bloque au-delà de la limite avec HTTP 429 et Retry-After', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue({
      limit: 2,
      windowSeconds: 60,
    } as RateLimitConfig);

    const { ctx: c1 } = createMockContext({ ip: '10.0.0.2', path: '/auth/login' });
    const { ctx: c2 } = createMockContext({ ip: '10.0.0.2', path: '/auth/login' });
    const { ctx: c3, headers } = createMockContext({ ip: '10.0.0.2', path: '/auth/login' });

    expect(guard.canActivate(c1)).toBe(true);
    expect(guard.canActivate(c2)).toBe(true);

    try {
      guard.canActivate(c3);
      fail('Devrait lever une HttpException 429');
    } catch (err) {
      expect(err).toBeInstanceOf(HttpException);
      expect((err as HttpException).getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      expect(headers['Retry-After']).toBeDefined();
    }
  });

  it('isole les compteurs par client (x-forwarded-for / userId)', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue({
      limit: 1,
      windowSeconds: 60,
    } as RateLimitConfig);

    const { ctx: clientA } = createMockContext({
      forwardedFor: '192.0.2.10, 10.0.0.1',
      path: '/auth/register',
    });
    const { ctx: clientB } = createMockContext({
      forwardedFor: '192.0.2.20, 10.0.0.1',
      path: '/auth/register',
    });

    expect(guard.canActivate(clientA)).toBe(true);
    expect(guard.canActivate(clientB)).toBe(true);
    expect(() => guard.canActivate(clientA)).toThrow(HttpException);
  });

  it('ne bloque jamais les endpoints de santé (/health)', () => {
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue({
      limit: 1,
      windowSeconds: 60,
    } as RateLimitConfig);

    const { ctx } = createMockContext({ ip: '10.0.0.5', path: '/health' });
    expect(guard.canActivate(ctx)).toBe(true);
    expect(guard.canActivate(ctx)).toBe(true);
    expect(guard.canActivate(ctx)).toBe(true);
    expect(RATE_LIMIT_KEY).toBe('mq_rate_limit');
  });
});
