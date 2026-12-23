import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';

export const RATE_LIMIT_KEY = 'mq_rate_limit';

export interface RateLimitConfig {
  limit: number;
  windowSeconds: number;
}

/**
 * Définit une limite de requêtes spécifique pour une route ou un contrôleur.
 * Exemple : @RateLimit(10, 60) => max 10 requêtes par minute par client.
 */
export const RateLimit = (limit: number, windowSeconds: number) =>
  SetMetadata(RATE_LIMIT_KEY, { limit, windowSeconds } as RateLimitConfig);

interface Bucket {
  count: number;
  resetAt: number;
}

/**
 * Guard de limitation de débit (Rate Limiting) sans dépendance externe,
 * conçu pour rester très léger en RAM (Render 512 Mo) tout en protégeant
 * les routes sensibles (/auth/*, /agenda/import/analyze) contre le brute-force
 * et l'abus de quota IA.
 */
@Injectable()
export class RateLimitGuard implements CanActivate {
  private readonly buckets = new Map<string, Bucket>();
  private readonly defaultLimit = 120;
  private readonly defaultWindowSeconds = 60;
  private readonly maxBuckets = 2500;

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    if (context.getType() !== 'http') {
      return true;
    }

    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();

    // Ne pas bloquer les sondes de santé Render/uptime
    const path: string = req.route?.path ?? req.url ?? '';
    if (path.includes('health')) {
      return true;
    }

    const customConfig = this.reflector.getAllAndOverride<RateLimitConfig>(
      RATE_LIMIT_KEY,
      [context.getHandler(), context.getClass()],
    );

    const limit = customConfig?.limit ?? this.defaultLimit;
    const windowMs = (customConfig?.windowSeconds ?? this.defaultWindowSeconds) * 1000;

    const clientKey = this.resolveClientKey(req);
    const routeKey = `${req.method}:${req.baseUrl || ''}${req.route?.path || req.path || ''}`;
    const bucketKey = `${clientKey}|${routeKey}`;

    const now = Date.now();
    this.pruneIfNeeded(now);

    let bucket = this.buckets.get(bucketKey);
    if (!bucket || now >= bucket.resetAt) {
      bucket = { count: 1, resetAt: now + windowMs };
      this.buckets.set(bucketKey, bucket);
    } else {
      bucket.count += 1;
    }

    const remaining = Math.max(0, limit - bucket.count);
    const retryAfterSec = Math.max(1, Math.ceil((bucket.resetAt - now) / 1000));

    if (typeof res?.setHeader === 'function') {
      res.setHeader('X-RateLimit-Limit', String(limit));
      res.setHeader('X-RateLimit-Remaining', String(remaining));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(bucket.resetAt / 1000)));
    }

    if (bucket.count > limit) {
      if (typeof res?.setHeader === 'function') {
        res.setHeader('Retry-After', String(retryAfterSec));
      }
      throw new HttpException(
        {
          statusCode: HttpStatus.TOO_MANY_REQUESTS,
          error: 'Too Many Requests',
          message: `Trop de requêtes. Veuillez réessayer dans ${retryAfterSec} seconde(s).`,
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    return true;
  }

  private resolveClientKey(req: any): string {
    const userId = req.user?.id;
    if (userId) return `u:${userId}`;

    const forwarded = req.headers?.['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.trim().length > 0) {
      return `ip:${forwarded.split(',')[0].trim()}`;
    }
    return `ip:${req.ip || req.socket?.remoteAddress || 'unknown'}`;
  }

  private pruneIfNeeded(now: number): void {
    if (this.buckets.size < this.maxBuckets) return;
    for (const [key, b] of this.buckets.entries()) {
      if (now >= b.resetAt) {
        this.buckets.delete(key);
      }
    }
  }

  /** Utilitaire pour les tests unitaires */
  reset(): void {
    this.buckets.clear();
  }
}
