import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PaymentStatus, SubscriptionStatus } from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import { SubscriptionService } from '../subscription.service';
import {
  AdminListSubscriptionsQueryDto,
  GrantSubscriptionDto,
  RevokeSubscriptionDto,
} from '../dto/admin-subscription.dto';

@Injectable()
export class AdminSubscriptionService {
  private readonly logger = new Logger(AdminSubscriptionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptionService: SubscriptionService,
  ) {}

  /**
   * Statistiques globales des utilisateurs et abonnements pour le Super Admin
   */
  async getStats() {
    const now = new Date();

    const [
      totalUsers,
      activePaidSubscriptions,
      expiredOrCancelledSubscriptions,
      manualGrantsCount,
      revenueAgg,
    ] = await Promise.all([
      this.prisma.user.count({
        where: { deletedAt: null },
      }),
      this.prisma.subscription.count({
        where: {
          status: SubscriptionStatus.ACTIVE,
          plan: { code: { not: 'FREE' } },
          OR: [
            { currentPeriodEnd: null },
            { currentPeriodEnd: { gt: now } },
          ],
        },
      }),
      this.prisma.subscription.count({
        where: {
          status: { in: [SubscriptionStatus.EXPIRED, SubscriptionStatus.CANCELLED] },
          plan: { code: { not: 'FREE' } },
        },
      }),
      this.prisma.payment.count({
        where: {
          provider: 'MANUAL',
          status: PaymentStatus.SUCCESS,
        },
      }),
      this.prisma.payment.aggregate({
        where: { status: PaymentStatus.SUCCESS },
        _sum: { amount: true },
      }),
    ]);

    return {
      totalUsers,
      activePremiumSubscriptions: activePaidSubscriptions,
      freeUsers: Math.max(0, totalUsers - activePaidSubscriptions),
      expiredOrCancelledSubscriptions,
      manualGrantsCount,
      totalRevenueXof: (revenueAgg._sum.amount ?? BigInt(0)).toString(),
    };
  }

  /**
   * Liste paginée et filtrable des utilisateurs avec leur abonnement et dernier paiement
   */
  async listUsersWithSubscriptions(query: AdminListSubscriptionsQueryDto) {
    const page = query.page ?? 1;
    const limit = query.limit ?? 50;
    const search = query.search?.trim();
    const planCode = query.planCode?.trim().toUpperCase();
    const statusFilter = query.status?.trim().toUpperCase();
    const onlySubscribers = query.onlySubscribers === 'true';
    const now = new Date();

    // Construire le filtre Prisma sur User
    const where: any = {
      deletedAt: null,
    };

    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { email: { contains: search, mode: 'insensitive' } },
        { phone: { contains: search, mode: 'insensitive' } },
      ];
    }

    if (onlySubscribers || planCode === 'PAID') {
      where.subscriptions = {
        some: {
          plan: { code: { not: 'FREE' } },
          ...(statusFilter && statusFilter !== 'ALL'
            ? { status: statusFilter as SubscriptionStatus }
            : {}),
        },
      };
    } else if (planCode && planCode !== 'ALL') {
      if (planCode === 'FREE') {
        // Utilisateurs sans abonnement payant actif
        where.AND = [
          ...(where.AND ?? []),
          {
            NOT: {
              subscriptions: {
                some: {
                  status: SubscriptionStatus.ACTIVE,
                  plan: { code: { not: 'FREE' } },
                },
              },
            },
          },
        ];
      } else {
        where.subscriptions = {
          some: {
            plan: { code: planCode },
            ...(statusFilter && statusFilter !== 'ALL'
              ? { status: statusFilter as SubscriptionStatus }
              : {}),
          },
        };
      }
    } else if (statusFilter && statusFilter !== 'ALL') {
      where.subscriptions = {
        some: {
          status: statusFilter as SubscriptionStatus,
        },
      };
    }

    const [total, users] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        select: {
          id: true,
          name: true,
          email: true,
          phone: true,
          role: true,
          defaultCurrency: true,
          createdAt: true,
          subscriptions: {
            include: { plan: true },
            orderBy: { updatedAt: 'desc' },
            take: 1,
          },
          payments: {
            where: { status: PaymentStatus.SUCCESS },
            orderBy: { createdAt: 'desc' },
            take: 1,
            select: {
              id: true,
              provider: true,
              amount: true,
              currency: true,
              status: true,
              paidAt: true,
              metadata: true,
              createdAt: true,
            },
          },
        },
      }),
    ]);

    const items = users.map((u) => {
      const latestSub = u.subscriptions[0] ?? null;
      const latestPayment = u.payments[0] ?? null;

      let effectiveStatus: string = latestSub?.status ?? 'FREE';
      if (
        latestSub &&
        latestSub.status === SubscriptionStatus.ACTIVE &&
        latestSub.currentPeriodEnd &&
        now > latestSub.currentPeriodEnd
      ) {
        effectiveStatus = SubscriptionStatus.EXPIRED;
      }

      const isPremium =
        latestSub != null &&
        latestSub.plan.code !== 'FREE' &&
        effectiveStatus === SubscriptionStatus.ACTIVE;

      return {
        user: {
          id: u.id,
          name: u.name,
          email: u.email,
          phone: u.phone,
          role: u.role,
          defaultCurrency: u.defaultCurrency,
          createdAt: u.createdAt,
        },
        isPremium,
        subscription: latestSub
          ? {
              id: latestSub.id,
              status: effectiveStatus,
              planCode: latestSub.plan.code,
              planName: latestSub.plan.name,
              price: latestSub.plan.price.toString(),
              currency: latestSub.plan.currency,
              startedAt: latestSub.startedAt,
              currentPeriodStart: latestSub.currentPeriodStart,
              currentPeriodEnd: latestSub.currentPeriodEnd,
              cancelAtPeriodEnd: latestSub.cancelAtPeriodEnd,
              updatedAt: latestSub.updatedAt,
            }
          : null,
        latestPayment: latestPayment
          ? {
              id: latestPayment.id,
              provider: latestPayment.provider,
              amount: latestPayment.amount.toString(),
              currency: latestPayment.currency,
              status: latestPayment.status,
              paidAt: latestPayment.paidAt,
              metadata: latestPayment.metadata,
              createdAt: latestPayment.createdAt,
            }
          : null,
      };
    });

    return {
      items,
      meta: {
        total,
        page,
        limit,
        totalPages: Math.max(1, Math.ceil(total / limit)),
      },
    };
  }

  /**
   * Octroie manuellement un abonnement à un utilisateur (par userId ou userEmail)
   */
  async grantSubscription(
    adminUser: { id: string; email?: string | null },
    dto: GrantSubscriptionDto,
  ) {
    if (!dto.userId && !dto.userEmail) {
      throw new BadRequestException(
        'Veuillez fournir soit userId soit userEmail pour identifier l\'utilisateur',
      );
    }

    // S'assurer que les plans par défaut existent
    await this.subscriptionService.getAvailablePlans();

    const targetUser = await this.prisma.user.findFirst({
      where: {
        deletedAt: null,
        ...(dto.userId
          ? { id: dto.userId }
          : { email: dto.userEmail!.trim().toLowerCase() }),
      },
    });

    if (!targetUser) {
      throw new NotFoundException('Utilisateur cible introuvable');
    }

    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { code: dto.planCode.trim().toUpperCase() },
    });

    if (!plan) {
      throw new BadRequestException(`Forfait inconnu : ${dto.planCode}`);
    }

    const now = new Date();
    let periodEnd: Date | null = null;

    if (plan.code !== 'FREE') {
      periodEnd = new Date(now);
      if (dto.durationDays && dto.durationDays > 0) {
        periodEnd.setDate(periodEnd.getDate() + dto.durationDays);
      } else if (plan.durationUnit === 'YEAR') {
        periodEnd.setFullYear(periodEnd.getFullYear() + plan.duration);
      } else if (plan.durationUnit === 'DAY') {
        periodEnd.setDate(periodEnd.getDate() + plan.duration);
      } else {
        periodEnd.setMonth(periodEnd.getMonth() + plan.duration);
      }
    }

    const existingSub = await this.prisma.subscription.findFirst({
      where: { userId: targetUser.id },
      orderBy: { updatedAt: 'desc' },
    });

    let subscription;
    if (existingSub) {
      subscription = await this.prisma.subscription.update({
        where: { id: existingSub.id },
        data: {
          planId: plan.id,
          status: SubscriptionStatus.ACTIVE,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: false,
          cancelledAt: null,
          lastVerifiedAt: now,
        },
        include: { plan: true },
      });
    } else {
      subscription = await this.prisma.subscription.create({
        data: {
          userId: targetUser.id,
          planId: plan.id,
          status: SubscriptionStatus.ACTIVE,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: false,
          lastVerifiedAt: now,
        },
        include: { plan: true },
      });
    }

    // Enregistrer un paiement MANUAL si demandé et forfait non gratuit
    let payment: { id: string } | null = null;
    if (dto.recordPayment !== false && plan.code !== 'FREE') {
      const paymentAmount =
        dto.amount !== undefined && dto.amount !== null
          ? BigInt(Math.round(dto.amount))
          : plan.price;

      payment = await this.prisma.payment.create({
        data: {
          userId: targetUser.id,
          subscriptionId: subscription.id,
          provider: 'MANUAL',
          amount: paymentAmount,
          currency: plan.currency,
          status: PaymentStatus.SUCCESS,
          paidAt: now,
          metadata: {
            grantedByUserId: adminUser.id,
            grantedByEmail: adminUser.email ?? 'super_admin',
            planCode: plan.code,
            durationDays: dto.durationDays ?? null,
            note: dto.note?.trim() || 'Octroi manuel par Super Admin',
          },
        },
      });
    }

    // Historique d'événement d'abonnement
    await this.prisma.subscriptionEvent.create({
      data: {
        subscriptionId: subscription.id,
        eventType: 'MANUAL_GRANT',
        details: {
          grantedByUserId: adminUser.id,
          grantedByEmail: adminUser.email ?? 'super_admin',
          planCode: plan.code,
          periodEnd,
          durationDays: dto.durationDays ?? null,
          note: dto.note?.trim() || null,
          paymentId: payment?.id ?? null,
        },
      },
    });

    // Journal d'audit
    await this.prisma.auditLog.create({
      data: {
        userId: adminUser.id,
        action: 'MANUAL_SUBSCRIPTION_GRANT',
        entity: 'Subscription',
        entityId: subscription.id,
        details: {
          targetUserId: targetUser.id,
          targetUserEmail: targetUser.email,
          planCode: plan.code,
          periodEnd,
          note: dto.note?.trim() || null,
        },
      },
    });

    this.logger.log(
      `✅ Super Admin (${adminUser.email}) a octroyé ${plan.code} à ${targetUser.email ?? targetUser.id} jusqu'au ${periodEnd?.toISOString() ?? 'illimité'}`,
    );

    return {
      message: `Abonnement ${plan.name} octroyé avec succès à ${targetUser.name}`,
      user: {
        id: targetUser.id,
        name: targetUser.name,
        email: targetUser.email,
        phone: targetUser.phone,
      },
      subscription: {
        id: subscription.id,
        status: subscription.status,
        planCode: subscription.plan.code,
        planName: subscription.plan.name,
        currentPeriodStart: subscription.currentPeriodStart,
        currentPeriodEnd: subscription.currentPeriodEnd,
      },
      paymentId: payment?.id ?? null,
    };
  }

  /**
   * Révoque l'abonnement payant d'un utilisateur et le repasse en FREE
   */
  async revokeSubscription(
    adminUser: { id: string; email?: string | null },
    targetUserId: string,
    dto?: RevokeSubscriptionDto,
  ) {
    const targetUser = await this.prisma.user.findUnique({
      where: { id: targetUserId },
    });

    if (!targetUser) {
      throw new NotFoundException('Utilisateur introuvable');
    }

    await this.subscriptionService.getAvailablePlans();
    const freePlan = await this.prisma.subscriptionPlan.findUnique({
      where: { code: 'FREE' },
    });

    if (!freePlan) {
      throw new BadRequestException('Plan FREE introuvable');
    }

    const currentSub = await this.prisma.subscription.findFirst({
      where: { userId: targetUserId },
      orderBy: { updatedAt: 'desc' },
    });

    const now = new Date();
    let updatedSub;

    if (currentSub) {
      updatedSub = await this.prisma.subscription.update({
        where: { id: currentSub.id },
        data: {
          planId: freePlan.id,
          status: SubscriptionStatus.ACTIVE,
          currentPeriodStart: now,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
          cancelledAt: now,
          lastVerifiedAt: now,
        },
        include: { plan: true },
      });

      await this.prisma.subscriptionEvent.create({
        data: {
          subscriptionId: updatedSub.id,
          eventType: 'MANUAL_REVOKE',
          details: {
            revokedByUserId: adminUser.id,
            revokedByEmail: adminUser.email ?? 'super_admin',
            note: dto?.note?.trim() || 'Révocation manuelle par Super Admin',
          },
        },
      });
    }

    await this.prisma.auditLog.create({
      data: {
        userId: adminUser.id,
        action: 'MANUAL_SUBSCRIPTION_REVOKE',
        entity: 'Subscription',
        entityId: updatedSub?.id ?? null,
        details: {
          targetUserId,
          targetUserEmail: targetUser.email,
          note: dto?.note?.trim() || null,
        },
      },
    });

    return {
      message: `Abonnement de ${targetUser.name} révoqué (retour au forfait Gratuit)`,
      userId: targetUserId,
      planCode: 'FREE',
    };
  }
}
