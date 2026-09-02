import { Test, TestingModule } from '@nestjs/testing';
import { SubscriptionService } from './subscription.service';
import { PrismaService } from '../../prisma/prisma.service';
import { FedaPayService } from './services/fedapay.service';
import { SubscriptionStatus } from '@prisma/client';

describe('SubscriptionService', () => {
  let service: SubscriptionService;
  let prisma: any;
  let fedapay: any;

  const mockUser = {
    id: 'user-123',
    name: 'Test User',
    email: 'test@example.com',
    phone: '22997000000',
  };

  const mockFreePlan = {
    id: 'plan-free',
    code: 'FREE',
    name: 'Gratuit',
    description: 'Offre gratuite',
    price: BigInt(0),
    currency: 'XOF',
    duration: 1,
    durationUnit: 'YEAR',
    isActive: true,
    entitlements: {
      TASKS_UNLIMITED: true,
      FAR_ACCOUNTS_LIMIT: 2,
      DEBTS_ACTIVE_LIMIT: 5,
      ADVANCED_REPORTS: false,
      CLOUD_BACKUP: false,
    },
  };

  const mockPremiumPlan = {
    id: 'plan-premium',
    code: 'PREMIUM_MONTHLY',
    name: 'Premium Mensuel',
    description: 'Offre premium',
    price: BigInt(1500),
    currency: 'XOF',
    duration: 1,
    durationUnit: 'MONTH',
    isActive: true,
    entitlements: {
      TASKS_UNLIMITED: true,
      FAR_ACCOUNTS_LIMIT: null,
      DEBTS_ACTIVE_LIMIT: null,
      ADVANCED_REPORTS: true,
      CLOUD_BACKUP: true,
    },
  };

  beforeEach(async () => {
    prisma = {
      subscriptionPlan: {
        findMany: jest.fn().mockResolvedValue([mockFreePlan, mockPremiumPlan]),
        findUnique: jest.fn().mockImplementation(({ where }) => {
          if (where.code === 'FREE' || where.id === 'plan-free') return Promise.resolve(mockFreePlan);
          if (where.code === 'PREMIUM_MONTHLY' || where.id === 'plan-premium') return Promise.resolve(mockPremiumPlan);
          return Promise.resolve(null);
        }),
        upsert: jest.fn(),
      },
      subscription: {
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
      },
      subscriptionEvent: {
        create: jest.fn(),
      },
      payment: {
        create: jest.fn().mockResolvedValue({ id: 'payment-1' }),
        update: jest.fn(),
        findFirst: jest.fn(),
      },
      user: {
        findUnique: jest.fn().mockResolvedValue(mockUser),
      },
    };

    fedapay = {
      createTransaction: jest.fn().mockResolvedValue({
        transactionId: 'tx_123',
        paymentUrl: 'https://checkout.fedapay.com/pay/tx_123',
        status: 'PENDING',
      }),
      verifyTransaction: jest.fn().mockResolvedValue({
        status: 'approved',
        amount: 1500,
      }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SubscriptionService,
        { provide: PrismaService, useValue: prisma },
        { provide: FedaPayService, useValue: fedapay },
      ],
    }).compile();

    service = module.get<SubscriptionService>(SubscriptionService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should return available plans', async () => {
    const plans = await service.getAvailablePlans();
    expect(plans).toHaveLength(2);
    expect(plans[0].code).toBe('FREE');
    expect(plans[1].code).toBe('PREMIUM_MONTHLY');
  });

  it('should provision FREE subscription if user has none', async () => {
    prisma.subscription.findFirst.mockResolvedValue(null);
    prisma.subscription.create.mockResolvedValue({
      id: 'sub-new',
      userId: mockUser.id,
      planId: mockFreePlan.id,
      status: SubscriptionStatus.ACTIVE,
      currentPeriodStart: new Date(),
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      lastVerifiedAt: new Date(),
      plan: mockFreePlan,
    });

    const result = await service.getOrCreateUserSubscription(mockUser.id);
    expect(result.status).toBe(SubscriptionStatus.ACTIVE);
    expect(result.plan.code).toBe('FREE');
    expect(result.entitlements.TASKS_UNLIMITED).toBe(true);
    expect(result.entitlements.FAR_ACCOUNTS_LIMIT).toBe(2);
  });

  it('should check entitlements correctly (allowed vs forbidden)', async () => {
    prisma.subscription.findFirst.mockResolvedValue({
      id: 'sub-existing',
      userId: mockUser.id,
      planId: mockFreePlan.id,
      status: SubscriptionStatus.ACTIVE,
      currentPeriodStart: new Date(),
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
      lastVerifiedAt: new Date(),
      plan: mockFreePlan,
    });

    const canBackup = await service.checkEntitlement(mockUser.id, 'CLOUD_BACKUP');
    expect(canBackup).toBe(false);

    const canCreate2Accounts = await service.checkEntitlement(mockUser.id, 'FAR_ACCOUNTS_LIMIT', 2);
    expect(canCreate2Accounts).toBe(true);

    const canCreate5Accounts = await service.checkEntitlement(mockUser.id, 'FAR_ACCOUNTS_LIMIT', 5);
    expect(canCreate5Accounts).toBe(false);
  });

  it('should create a FedaPay checkout session for premium plans', async () => {
    const checkout = await service.createCheckoutSession(mockUser.id, {
      planCode: 'PREMIUM_MONTHLY',
    });

    expect(checkout.status).toBe('PENDING');
    expect(checkout.paymentUrl).toBe('https://checkout.fedapay.com/pay/tx_123');
    expect(checkout.transactionId).toBe('tx_123');
    expect(fedapay.createTransaction).toHaveBeenCalled();
  });
});
