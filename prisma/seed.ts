import { PrismaClient, CategoryType, UserRole } from '@prisma/client';

const prisma = new PrismaClient();

const defaultCategories = [
  // EXPENSES
  {
    id: 'cat_food',
    name: 'Alimentation',
    type: CategoryType.EXPENSE,
    icon: 'restaurant',
    color: '0xFF10B981',
    isSystem: true,
  },
  {
    id: 'cat_transport',
    name: 'Transport',
    type: CategoryType.EXPENSE,
    icon: 'directions_car',
    color: '0xFF3B82F6',
    isSystem: true,
  },
  {
    id: 'cat_housing',
    name: 'Logement',
    type: CategoryType.EXPENSE,
    icon: 'home',
    color: '0xFF6366F1',
    isSystem: true,
  },
  {
    id: 'cat_health',
    name: 'Santé',
    type: CategoryType.EXPENSE,
    icon: 'local_hospital',
    color: '0xFFEC4899',
    isSystem: true,
  },
  {
    id: 'cat_education',
    name: 'Éducation',
    type: CategoryType.EXPENSE,
    icon: 'school',
    color: '0xFF8B5CF6',
    isSystem: true,
  },
  {
    id: 'cat_communication',
    name: 'Communication',
    type: CategoryType.EXPENSE,
    icon: 'phone_android',
    color: '0xFF06B6D4',
    isSystem: true,
  },
  {
    id: 'cat_leisure',
    name: 'Loisirs & Sorties',
    type: CategoryType.EXPENSE,
    icon: 'sports_esports',
    color: '0xFFF59E0B',
    isSystem: true,
  },
  {
    id: 'cat_shopping',
    name: 'Shopping',
    type: CategoryType.EXPENSE,
    icon: 'shopping_bag',
    color: '0xFFF97316',
    isSystem: true,
  },
  {
    id: 'cat_subscriptions',
    name: 'Abonnements',
    type: CategoryType.EXPENSE,
    icon: 'subscriptions',
    color: '0xFF14B8A6',
    isSystem: true,
  },
  {
    id: 'cat_bills',
    name: 'Factures (Électricité, Eau)',
    type: CategoryType.EXPENSE,
    icon: 'receipt_long',
    color: '0xFFEF4444',
    isSystem: true,
  },
  {
    id: 'cat_family',
    name: 'Famille & Dons',
    type: CategoryType.EXPENSE,
    icon: 'favorite',
    color: '0xFF84CC16',
    isSystem: true,
  },
  {
    id: 'cat_travel',
    name: 'Voyage',
    type: CategoryType.EXPENSE,
    icon: 'flight',
    color: '0xFF0284C7',
    isSystem: true,
  },
  {
    id: 'cat_expense_other',
    name: 'Autre Dépense',
    type: CategoryType.EXPENSE,
    icon: 'more_horiz',
    color: '0xFF64748B',
    isSystem: true,
  },

  // INCOMES
  {
    id: 'cat_salary',
    name: 'Salaire',
    type: CategoryType.INCOME,
    icon: 'payments',
    color: '0xFF10B981',
    isSystem: true,
  },
  {
    id: 'cat_business',
    name: 'Vente / Commerce',
    type: CategoryType.INCOME,
    icon: 'store',
    color: '0xFF3B82F6',
    isSystem: true,
  },
  {
    id: 'cat_freelance',
    name: 'Prestation / Freelance',
    type: CategoryType.INCOME,
    icon: 'work',
    color: '0xFF6366F1',
    isSystem: true,
  },
  {
    id: 'cat_gift_income',
    name: 'Transfert Reçu / Don',
    type: CategoryType.INCOME,
    icon: 'card_giftcard',
    color: '0xFFEC4899',
    isSystem: true,
  },
  {
    id: 'cat_income_other',
    name: 'Autre Revenu',
    type: CategoryType.INCOME,
    icon: 'attach_money',
    color: '0xFF14B8A6',
    isSystem: true,
  },
];

async function main() {
  console.log('🌱 Début du peuplement (Seed) des catégories par défaut sur la base en ligne...');

  for (const cat of defaultCategories) {
    await prisma.category.upsert({
      where: { id: cat.id },
      create: {
        id: cat.id,
        name: cat.name,
        type: cat.type,
        icon: cat.icon,
        color: cat.color,
        isSystem: true,
        status: 'ACTIVE',
        version: 1,
        userId: null,
      },
      update: {
        name: cat.name,
        type: cat.type,
        icon: cat.icon,
        color: cat.color,
        isSystem: true,
      },
    });
  }

  console.log(`✅ ${defaultCategories.length} catégories système créées/mises à jour avec succès sur le serveur.`);

  console.log('🌱 Début du peuplement des plans d\'abonnement...');
  const defaultPlans = [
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

  for (const plan of defaultPlans) {
    await prisma.subscriptionPlan.upsert({
      where: { code: plan.code },
      create: {
        code: plan.code,
        name: plan.name,
        description: plan.description,
        price: plan.price,
        currency: plan.currency,
        duration: plan.duration,
        durationUnit: plan.durationUnit,
        isActive: true,
        entitlements: plan.entitlements,
      },
      update: {
        name: plan.name,
        description: plan.description,
        price: plan.price,
        currency: plan.currency,
        duration: plan.duration,
        durationUnit: plan.durationUnit,
        entitlements: plan.entitlements,
      },
    });
  }
  console.log('✅ Plans d\'abonnement créés/mis à jour avec succès.');

  const superAdminEmail = (process.env.SUPER_ADMIN_EMAIL || 'bassirousikirou59@gmail.com')
    .trim()
    .toLowerCase();
  const promoted = await prisma.user.updateMany({
    where: { email: superAdminEmail },
    data: { role: UserRole.SUPER_ADMIN },
  });
  if (promoted.count > 0) {
    console.log(`✅ Compte Super Admin promu : ${superAdminEmail}`);
  } else {
    console.log(`ℹ️ Compte Super Admin (${superAdminEmail}) non encore inscrit — il sera promu automatiquement à sa création/connexion.`);
  }
}

main()
  .catch((e) => {
    console.error('❌ Erreur lors du seeding :', e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
