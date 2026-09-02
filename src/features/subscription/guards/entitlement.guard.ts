import {
  Injectable,
  CanActivate,
  ExecutionContext,
  SetMetadata,
  ForbiddenException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { SubscriptionService } from '../subscription.service';

export const REQUIRE_ENTITLEMENT_KEY = 'require_entitlement';

export interface EntitlementRule {
  feature: string;
  quantity?: number;
}

export const RequireEntitlement = (feature: string, quantity = 1) =>
  SetMetadata(REQUIRE_ENTITLEMENT_KEY, { feature, quantity });

@Injectable()
export class EntitlementGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly subscriptionService: SubscriptionService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const rule = this.reflector.getAllAndOverride<EntitlementRule>(REQUIRE_ENTITLEMENT_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!rule) {
      return true; // Pas de restriction d'entitlement
    }

    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user || !user.id) {
      throw new ForbiddenException('Utilisateur non identifié pour ce contrôle de droits');
    }

    const hasAccess = await this.subscriptionService.checkEntitlement(
      user.id,
      rule.feature,
      rule.quantity,
    );

    if (!hasAccess) {
      throw new ForbiddenException(
        `Fonctionnalité réservée [${rule.feature}] : mise à niveau vers MonQuotidien Premium requise.`,
      );
    }

    return true;
  }
}
