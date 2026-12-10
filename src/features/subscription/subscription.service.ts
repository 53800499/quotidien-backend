import { Injectable, Logger, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { FedaPayService } from './services/fedapay.service';
import {
  CheckoutSubscriptionDto,
  SubscriptionMeResponseDto,
  SubscriptionPlanResponseDto,
  CheckoutResponseDto,
} from './dto/subscription.dto';
import { SubscriptionStatus, PaymentStatus } from '@prisma/client';

@Injectable()
export class SubscriptionService {
  private readonly logger = new Logger(SubscriptionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fedapayService: FedaPayService,
  ) {}

  /**
   * Récupère la liste des forfaits disponibles
   */
  async getAvailablePlans(): Promise<SubscriptionPlanResponseDto[]> {
    let plans = await this.prisma.subscriptionPlan.findMany({
      where: { isActive: true },
      orderBy: { price: 'asc' },
    });

    if (plans.length === 0) {
      await this.initDefaultPlans();
      plans = await this.prisma.subscriptionPlan.findMany({
        where: { isActive: true },
        orderBy: { price: 'asc' },
      });
    }

    return plans.map((p) => ({
      id: p.id,
      code: p.code,
      name: p.name,
      description: p.description ?? undefined,
      price: p.price.toString(),
      currency: p.currency,
      duration: p.duration,
      durationUnit: p.durationUnit,
      isActive: p.isActive,
      entitlements: (p.entitlements as Record<string, any>) || {},
    }));
  }

  /**
   * Récupère ou initialise l'abonnement actif d'un utilisateur (Offline-First cacheable)
   */
  async getOrCreateUserSubscription(userId: string): Promise<SubscriptionMeResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable');
    }

    let sub = await this.prisma.subscription.findFirst({
      where: {
        userId,
        status: { in: [SubscriptionStatus.ACTIVE, SubscriptionStatus.PAST_DUE] },
      },
      include: { plan: true },
      orderBy: { createdAt: 'desc' },
    });

    // Vérifier l'expiration si une date de fin existe
    if (sub && sub.currentPeriodEnd && new Date() > sub.currentPeriodEnd) {
      this.logger.log(`Abonnement #${sub.id} de l'utilisateur ${userId} expiré le ${sub.currentPeriodEnd}. Rétrogradation vers FREE.`);
      await this.prisma.subscription.update({
        where: { id: sub.id },
        data: { status: SubscriptionStatus.EXPIRED },
      });

      await this.prisma.subscriptionEvent.create({
        data: {
          subscriptionId: sub.id,
          eventType: 'EXPIRED',
          details: { expiredAt: new Date() },
        },
      });

      sub = null; // Forcer la re-création sur FREE
    }

    // Si aucun abonnement actif, on provisionne automatiquement le plan FREE (Pas de trial)
    if (!sub) {
      let freePlan = await this.prisma.subscriptionPlan.findUnique({
        where: { code: 'FREE' },
      });

      if (!freePlan) {
        await this.initDefaultPlans();
        freePlan = await this.prisma.subscriptionPlan.findUnique({
          where: { code: 'FREE' },
        });
      }

      sub = await this.prisma.subscription.create({
        data: {
          userId,
          planId: freePlan!.id,
          status: SubscriptionStatus.ACTIVE,
          currentPeriodStart: new Date(),
          currentPeriodEnd: null, // Permanent
          lastVerifiedAt: new Date(),
        },
        include: { plan: true },
      });

      await this.prisma.subscriptionEvent.create({
        data: {
          subscriptionId: sub.id,
          eventType: 'CREATED',
          details: { plan: 'FREE', note: 'Provisionnement par défaut' },
        },
      });
    }

    const planEntitlements = (sub.plan.entitlements as Record<string, any>) || {};
    const customEntitlements = (sub.customEntitlements as Record<string, any>) || {};
    const effectiveEntitlements = { ...planEntitlements, ...customEntitlements };

    return {
      id: sub.id,
      userId: sub.userId,
      status: sub.status,
      plan: {
        id: sub.plan.id,
        code: sub.plan.code,
        name: sub.plan.name,
        description: sub.plan.description ?? undefined,
        price: sub.plan.price.toString(),
        currency: sub.plan.currency,
        duration: sub.plan.duration,
        durationUnit: sub.plan.durationUnit,
        isActive: sub.plan.isActive,
        entitlements: planEntitlements,
      },
      currentPeriodStart: sub.currentPeriodStart,
      currentPeriodEnd: sub.currentPeriodEnd,
      cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
      lastVerifiedAt: new Date(),
      entitlements: effectiveEntitlements,
    };
  }

  /**
   * Initie une commande d'abonnement (FedaPay Mobile Money / Carte)
   */
  async createCheckoutSession(userId: string, dto: CheckoutSubscriptionDto): Promise<CheckoutResponseDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable');
    }

    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { code: dto.planCode },
    });

    if (!plan || !plan.isActive) {
      throw new BadRequestException('Formule d\'abonnement invalide ou inactive');
    }

    // Si l'utilisateur choisit le plan FREE, on applique immédiatement
    if (plan.price === BigInt(0) || plan.code === 'FREE') {
      const activeSub = await this.prisma.subscription.findFirst({
        where: { userId, status: SubscriptionStatus.ACTIVE },
      });

      if (activeSub) {
        await this.prisma.subscription.update({
          where: { id: activeSub.id },
          data: {
            planId: plan.id,
            currentPeriodStart: new Date(),
            currentPeriodEnd: null,
            cancelAtPeriodEnd: false,
          },
        });
      } else {
        await this.prisma.subscription.create({
          data: {
            userId,
            planId: plan.id,
            status: SubscriptionStatus.ACTIVE,
            currentPeriodStart: new Date(),
            currentPeriodEnd: null,
          },
        });
      }

      return {
        paymentUrl: '',
        transactionId: 'free_plan_activated',
        status: 'SUCCESS',
      };
    }

    const amountNumber = Number(plan.price);

    // 1. Création de l'enregistrement de paiement PENDING
    const payment = await this.prisma.payment.create({
      data: {
        userId,
        amount: plan.price,
        currency: plan.currency,
        provider: dto.provider || 'FEDAPAY',
        status: PaymentStatus.PENDING,
        metadata: {
          planId: plan.id,
          planCode: plan.code,
          planDuration: plan.duration,
          planDurationUnit: plan.durationUnit,
        },
      },
    });

    // 2. Appel FedaPay pour créer la transaction et récupérer l'URL de paiement
    const nameParts = (user.name || 'Client').split(' ');
    const firstname = nameParts[0] || 'Client';
    const lastname = nameParts.slice(1).join(' ') || 'Quotidien';

    const fedapayResult = await this.fedapayService.createTransaction({
      amount: amountNumber,
      description: `MonQuotidien ${plan.name} (${plan.currency})`,
      customer: {
        firstname,
        lastname,
        email: user.email || undefined,
        phoneNumber: dto.phoneNumber || user.phone || undefined,
      },
      callbackUrl: dto.callbackUrl,
      customMetadata: {
        paymentId: payment.id,
        userId: user.id,
        planCode: plan.code,
      },
    });

    // 3. Mise à jour de la référence transaction
    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        providerTransactionId: fedapayResult.transactionId,
      },
    });

    return {
      paymentUrl: fedapayResult.paymentUrl,
      transactionId: fedapayResult.transactionId,
      status: 'PENDING',
    };
  }

  /**
   * Vérifie et valide le paiement FedaPay puis active l'abonnement
   */
  async verifyAndActivatePayment(userId: string, transactionId: string): Promise<SubscriptionMeResponseDto> {
    const payment = await this.prisma.payment.findFirst({
      where: {
        userId,
        providerTransactionId: transactionId,
      },
    });

    if (!payment) {
      throw new NotFoundException(`Transaction #${transactionId} introuvable pour cet utilisateur`);
    }

    // Appel direct à FedaPay pour valider le statut réel
    const verification = await this.fedapayService.verifyTransaction(transactionId);

    if (verification.status === 'approved') {
      await this.activateSubscriptionFromPayment(payment);
    } else {
      this.logger.warn(`Transaction #${transactionId} statut actuel: ${verification.status}`);
    }

    return this.getOrCreateUserSubscription(userId);
  }

  /**
   * Traitement sécurisé des Webhooks FedaPay
   */
  async handleFedaPayWebhook(event: string, entity: any): Promise<boolean> {
    this.logger.log(`Réception Webhook FedaPay: événement ${event}, ID: ${entity?.id}`);

    if (event === 'transaction.approved' && entity?.id) {
      const txId = entity.id.toString();
      const payment = await this.prisma.payment.findFirst({
        where: { providerTransactionId: txId },
      });

      if (payment) {
        await this.activateSubscriptionFromPayment(payment);
        return true;
      } else {
        this.logger.warn(`Paiement correspondant à FedaPay #${txId} introuvable en base`);
      }
    }
    return false;
  }

  /**
   * Résiliation de l'abonnement à la fin de la période
   */
  async cancelSubscription(userId: string): Promise<SubscriptionMeResponseDto> {
    const sub = await this.prisma.subscription.findFirst({
      where: { userId, status: SubscriptionStatus.ACTIVE },
      include: { plan: true },
    });

    if (!sub) {
      throw new NotFoundException('Aucun abonnement actif trouvé');
    }

    if (sub.plan.code === 'FREE') {
      return this.getOrCreateUserSubscription(userId);
    }

    const updated = await this.prisma.subscription.update({
      where: { id: sub.id },
      data: {
        cancelAtPeriodEnd: true,
        cancelledAt: new Date(),
      },
      include: { plan: true },
    });

    await this.prisma.subscriptionEvent.create({
      data: {
        subscriptionId: sub.id,
        eventType: 'CANCELLED',
        details: { cancelledAt: new Date(), effectiveEnd: sub.currentPeriodEnd },
      },
    });

    return this.getOrCreateUserSubscription(userId);
  }

  /**
   * Vérification des Entitlements pour les routes API (sécurité serveur)
   */
  async checkEntitlement(userId: string, entitlementCode: string, quantity = 1): Promise<boolean> {
    const sub = await this.getOrCreateUserSubscription(userId);
    const val = sub.entitlements[entitlementCode];

    if (val === undefined || val === false) {
      return false;
    }
    if (val === true) {
      return true;
    }
    if (typeof val === 'number') {
      return quantity <= val;
    }
    return false;
  }

  /**
   * Méthode interne : activation de l'abonnement suite à paiement confirmé
   */
  private async activateSubscriptionFromPayment(payment: any): Promise<void> {
    const metadata = (payment.metadata as Record<string, any>) || {};
    const planId = metadata.planId;
    const planDuration = metadata.planDuration || 1;
    const planDurationUnit = metadata.planDurationUnit || 'MONTH';

    const plan = await this.prisma.subscriptionPlan.findUnique({
      where: { id: planId },
    });

    if (!plan) return;

    // Calcul de la nouvelle date de fin
    const now = new Date();
    const periodEnd = new Date(now);
    if (planDurationUnit === 'YEAR') {
      periodEnd.setFullYear(periodEnd.getFullYear() + planDuration);
    } else {
      periodEnd.setMonth(periodEnd.getMonth() + planDuration);
    }

    // 1. Mettre à jour le paiement
    await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        status: PaymentStatus.SUCCESS,
        paidAt: now,
      },
    });

    // 2. Mettre à jour ou créer la souscription
    const currentSub = await this.prisma.subscription.findFirst({
      where: { userId: payment.userId, status: SubscriptionStatus.ACTIVE },
    });

    if (currentSub) {
      await this.prisma.subscription.update({
        where: { id: currentSub.id },
        data: {
          planId: plan.id,
          status: SubscriptionStatus.ACTIVE,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          cancelAtPeriodEnd: false,
          lastVerifiedAt: now,
        },
      });

      await this.prisma.subscriptionEvent.create({
        data: {
          subscriptionId: currentSub.id,
          eventType: 'UPGRADED',
          details: { planCode: plan.code, periodEnd, paymentId: payment.id },
        },
      });
    } else {
      const newSub = await this.prisma.subscription.create({
        data: {
          userId: payment.userId,
          planId: plan.id,
          status: SubscriptionStatus.ACTIVE,
          currentPeriodStart: now,
          currentPeriodEnd: periodEnd,
          lastVerifiedAt: now,
        },
      });

      await this.prisma.subscriptionEvent.create({
        data: {
          subscriptionId: newSub.id,
          eventType: 'CREATED',
          details: { planCode: plan.code, periodEnd, paymentId: payment.id },
        },
      });
    }

    this.logger.log(`✅ Abonnement ${plan.code} activé avec succès pour l'utilisateur ${payment.userId} jusqu'au ${periodEnd.toISOString()}`);
  }

  /**
   * Initialisation des plans par défaut si absents
   */
  private async initDefaultPlans(): Promise<void> {
    const plans = [
      {
        code: 'FREE',
        name: 'Gratuit',
        description: 'L\'essentiel pour organiser son quotidien et gérer ses finances.',
        price: BigInt(0),
        currency: 'XOF',
        duration: 1,
        durationUnit: 'YEAR',
        entitlements: {
          TASKS_UNLIMITED: true,
          REMINDERS: true,
          RECURRENCES: true,
          FAR_ACCOUNTS_LIMIT: 2,
          DEBTS_ACTIVE_LIMIT: 5,
          ADVANCED_REPORTS: false,
          CLOUD_SYNC: true,
          MAX_DEVICES: 1,
          CLOUD_BACKUP: false,
          EXPORT_DATA: false,
          AI_ASSISTANT: false,
        },
      },
      {
        code: 'PREMIUM_MONTHLY',
        name: 'Premium Mensuel',
        description: 'Accès illimité à toutes les fonctionnalités de MonQuotidien.',
        price: BigInt(1000),
        currency: 'XOF',
        duration: 1,
        durationUnit: 'MONTH',
        entitlements: {
          TASKS_UNLIMITED: true,
          REMINDERS: true,
          RECURRENCES: true,
          FAR_ACCOUNTS_LIMIT: null,
          DEBTS_ACTIVE_LIMIT: null,
          ADVANCED_REPORTS: true,
          CLOUD_SYNC: true,
          MAX_DEVICES: 5,
          CLOUD_BACKUP: true,
          EXPORT_DATA: true,
          AI_ASSISTANT: true,
        },
      },
      {
        code: 'PREMIUM_YEARLY',
        name: 'Premium Annuel',
        description: 'Toutes les fonctionnalités avancées avec 2 mois offerts !',
        price: BigInt(10000),
        currency: 'XOF',
        duration: 1,
        durationUnit: 'YEAR',
        entitlements: {
          TASKS_UNLIMITED: true,
          REMINDERS: true,
          RECURRENCES: true,
          FAR_ACCOUNTS_LIMIT: null,
          DEBTS_ACTIVE_LIMIT: null,
          ADVANCED_REPORTS: true,
          CLOUD_SYNC: true,
          MAX_DEVICES: 10,
          CLOUD_BACKUP: true,
          EXPORT_DATA: true,
          AI_ASSISTANT: true,
        },
      },
    ];

    for (const p of plans) {
      await this.prisma.subscriptionPlan.upsert({
        where: { code: p.code },
        create: {
          code: p.code,
          name: p.name,
          description: p.description,
          price: p.price,
          currency: p.currency,
          duration: p.duration,
          durationUnit: p.durationUnit,
          isActive: true,
          entitlements: p.entitlements,
        },
        update: {
          name: p.name,
          description: p.description,
          price: p.price,
          currency: p.currency,
          duration: p.duration,
          durationUnit: p.durationUnit,
          entitlements: p.entitlements,
        },
      });
    }
  }
}
