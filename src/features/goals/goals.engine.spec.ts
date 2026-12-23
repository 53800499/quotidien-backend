import {
  Goal,
  GoalCategory,
  GoalFinanceRule,
  GoalHorizon,
  GoalProgressLogType,
  GoalStatus,
  GoalTrackingMode,
} from '@prisma/client';
import {
  ConflictResolverService,
  EntitySyncCategory,
} from '../sync/services/conflict-resolver.service';
import { FinanceGoalAdapter } from './adapters/finance-goal.adapter';
import { DebtGoalAdapter } from './adapters/debt-goal.adapter';
import { ProjectGoalAdapter } from './adapters/project-goal.adapter';
import { HabitGoalAdapter } from './adapters/habit-goal.adapter';
import { GoalProgressEngineService } from './services/goal-progress-engine.service';
import { GoalCopilotService } from './services/goal-copilot.service';

function makeGoal(overrides: Partial<Goal>): Goal {
  return {
    id: 'goal-1',
    userId: 'user-1',
    title: 'Objectif Test',
    description: null,
    category: GoalCategory.FINANCE,
    trackingMode: GoalTrackingMode.AUTO_VERIFIED,
    horizon: GoalHorizon.ANNUAL,
    financeRule: GoalFinanceRule.NET_SAVINGS,
    startDate: new Date('2027-01-01T00:00:00Z'),
    targetDate: new Date('2027-12-31T23:59:59Z'),
    targetValue: BigInt(1_200_000),
    unit: 'XOF',
    currency: 'XOF',
    color: '0xFF10B981',
    icon: 'flag_rounded',
    linkedAccountId: null,
    linkedCategoryId: null,
    linkedDebtId: null,
    linkedTaskListId: null,
    linkedEventCategoryId: null,
    status: GoalStatus.ACTIVE,
    version: 1,
    deviceId: null,
    createdAt: new Date('2026-12-23T00:00:00Z'),
    updatedAt: new Date('2026-12-23T00:00:00Z'),
    archivedAt: null,
    deletedAt: null,
    ...overrides,
  };
}

describe('Module Goals — Lots 1 & 2 (Sync, Adapters, Progress Engine & Copilot)', () => {
  const conflictResolver = new ConflictResolverService();
  const financeAdapter = new FinanceGoalAdapter();
  const debtAdapter = new DebtGoalAdapter();
  const projectAdapter = new ProjectGoalAdapter();
  const habitAdapter = new HabitGoalAdapter();
  const engine = new GoalProgressEngineService(
    {} as any,
    financeAdapter,
    debtAdapter,
    projectAdapter,
    habitAdapter,
  );
  const copilot = new GoalCopilotService({} as any);

  describe('1. Classification Sync (hors grand livre financier)', () => {
    it('sépare goal_progress_log dans GOAL_PROGRESS_EVENT et non FINANCIAL_LEDGER_EVENT', () => {
      expect(conflictResolver.getEntityCategory('goal_progress_log')).toBe(
        EntitySyncCategory.GOAL_PROGRESS_EVENT,
      );
      expect(conflictResolver.getEntityCategory('transaction')).toBe(
        EntitySyncCategory.FINANCIAL_LEDGER_EVENT,
      );
      expect(conflictResolver.getEntityCategory('debt_payment')).toBe(
        EntitySyncCategory.FINANCIAL_LEDGER_EVENT,
      );
      expect(conflictResolver.getEntityCategory('goal')).toBe(
        EntitySyncCategory.MUTABLE_METADATA,
      );
      expect(conflictResolver.getEntityCategory('goal_milestone')).toBe(
        EntitySyncCategory.MUTABLE_METADATA,
      );
    });
  });

  describe('2. Adaptateur Finance (anti-doublon, transferts & recalcul sur suppression)', () => {
    it('déduplique les transactions, gère les virements vers épargne et ignore les auto-transferts et suppressions', () => {
      const goal = makeGoal({
        linkedAccountId: 'acc-savings',
        financeRule: GoalFinanceRule.NET_SAVINGS,
        targetValue: BigInt(1_000_000),
      });

      const txList = [
        // Transfert entrant vers épargne (+300 000)
        {
          id: 'tx-1',
          accountId: 'acc-checking',
          destinationAccountId: 'acc-savings',
          categoryId: null,
          type: 'TRANSFER' as const,
          amount: BigInt(300_000),
          transactionDate: new Date('2027-02-10T10:00:00Z'),
          status: 'COMPLETED',
          deletedAt: null,
        },
        // Doublon exact de tx-1 (doit être ignoré !)
        {
          id: 'tx-1',
          accountId: 'acc-checking',
          destinationAccountId: 'acc-savings',
          categoryId: null,
          type: 'TRANSFER' as const,
          amount: BigInt(300_000),
          transactionDate: new Date('2027-02-10T10:00:00Z'),
          status: 'COMPLETED',
          deletedAt: null,
        },
        // Auto-transfert sur le même compte (doit être ignoré)
        {
          id: 'tx-self',
          accountId: 'acc-savings',
          destinationAccountId: 'acc-savings',
          categoryId: null,
          type: 'TRANSFER' as const,
          amount: BigInt(500_000),
          transactionDate: new Date('2027-03-01T10:00:00Z'),
          status: 'COMPLETED',
          deletedAt: null,
        },
        // Retrait depuis épargne (-50 000)
        {
          id: 'tx-2',
          accountId: 'acc-savings',
          destinationAccountId: null,
          categoryId: null,
          type: 'EXPENSE' as const,
          amount: BigInt(50_000),
          transactionDate: new Date('2027-03-15T10:00:00Z'),
          status: 'COMPLETED',
          deletedAt: null,
        },
        // Transaction supprimée (doit être ignorée)
        {
          id: 'tx-deleted',
          accountId: 'acc-savings',
          destinationAccountId: null,
          categoryId: null,
          type: 'INCOME' as const,
          amount: BigInt(400_000),
          transactionDate: new Date('2027-04-01T10:00:00Z'),
          status: 'COMPLETED',
          deletedAt: new Date('2027-04-02T10:00:00Z'),
        },
      ];

      const eval1 = engine.evaluatePure(
        goal,
        { transactions: txList },
        new Date('2027-06-01T00:00:00Z'),
      );
      const eval2 = engine.evaluatePure(
        goal,
        { transactions: txList },
        new Date('2027-06-01T00:00:00Z'),
      );

      expect(eval1.currentValue).toBe(250_000);
      expect(eval1.percentage).toBe(25);
      expect(eval1.isVerified).toBe(true);
      expect(eval1.trackingBadge).toBe('VERIFIE');
      // Déterminisme exact
      expect(eval1.sourceFingerprint).toBe(eval2.sourceFingerprint);
    });
  });

  describe('3. Adaptateur Désendettement (paiements confirmés uniquement)', () => {
    it('compte uniquement les paiements non supprimés sur dettes BORROWED et recalcule si annulé', () => {
      const goal = makeGoal({
        category: GoalCategory.DEBT_FREE,
        targetValue: BigInt(500_000),
      });

      const debts = [
        {
          id: 'debt-1',
          type: 'BORROWED' as const,
          totalAmount: BigInt(500_000),
          status: 'ACTIVE' as const,
          deletedAt: null,
          payments: [
            {
              id: 'pay-1',
              amount: BigInt(200_000),
              paymentDate: new Date('2027-02-01T00:00:00Z'),
              deletedAt: null,
            },
            {
              id: 'pay-deleted',
              amount: BigInt(150_000),
              paymentDate: new Date('2027-03-01T00:00:00Z'),
              deletedAt: new Date('2027-03-02T00:00:00Z'),
            },
          ],
        },
        // Créance (LENT) : ne doit pas compter dans un objectif de désendettement
        {
          id: 'debt-lent',
          type: 'LENT' as const,
          totalAmount: BigInt(300_000),
          status: 'ACTIVE' as const,
          deletedAt: null,
          payments: [
            {
              id: 'pay-lent',
              amount: BigInt(300_000),
              paymentDate: new Date('2027-02-15T00:00:00Z'),
              deletedAt: null,
            },
          ],
        },
      ];

      const res = engine.evaluatePure(
        goal,
        { debts },
        new Date('2027-04-01T00:00:00Z'),
      );
      expect(res.currentValue).toBe(200_000);
      expect(res.percentage).toBe(40);
      expect(res.details.remainingCapital).toBe(300_000);
    });
  });

  describe('4. Adaptateur Projets (anti-doublon jalons ↔ tâches)', () => {
    it('exclut une tâche du dossier si elle est déjà liée à un jalon via linkedTaskId', () => {
      const goal = makeGoal({
        category: GoalCategory.PROJECT,
        linkedTaskListId: 'list-1',
        targetValue: BigInt(10),
      });

      const milestones = [
        {
          id: 'm1',
          weight: 2,
          isCompleted: true,
          linkedTaskId: 'task-linked',
          deletedAt: null,
        },
        {
          id: 'm2',
          weight: 2,
          isCompleted: false,
          linkedTaskId: null,
          deletedAt: null,
        },
      ];

      const tasks = [
        // Déjà liée à m1 -> ne doit PAS être comptée en double !
        {
          id: 'task-linked',
          listId: 'list-1',
          status: 'COMPLETED' as const,
          deletedAt: null,
        },
        // Tâche supplémentaire non liée à un jalon -> poids 1
        {
          id: 'task-extra',
          listId: 'list-1',
          status: 'COMPLETED' as const,
          deletedAt: null,
        },
      ];

      const res = engine.evaluatePure(goal, { milestones, tasks });
      // Poids total = m1(2) + m2(2) + task-extra(1) = 5 ; complété = m1(2) + task-extra(1) = 3 => 60%
      expect(res.targetValue).toBe(5);
      expect(res.currentValue).toBe(3);
      expect(res.percentage).toBe(60);
      expect(res.details.deduplicatedLinkedTasksCount).toBe(1);
    });
  });

  describe('5. Adaptateur Habitudes (déduplication par jour & exclusion du futur)', () => {
    it('ne compte qu\'une occurrence par jour et ignore les événements futurs', () => {
      const goal = makeGoal({
        category: GoalCategory.HABIT,
        linkedEventCategoryId: 'HEALTH',
        targetValue: BigInt(10),
      });

      const logs = [
        {
          id: 'log-1',
          logType: GoalProgressLogType.HABIT_OCCURRENCE,
          deltaValue: BigInt(1),
          periodKey: '2027-01-10',
          sourceEntity: 'MANUAL',
          sourceEntityId: null,
          loggedAt: new Date('2027-01-10T08:00:00Z'),
        },
        // Même jour -> dédupliqué
        {
          id: 'log-2',
          logType: GoalProgressLogType.HABIT_OCCURRENCE,
          deltaValue: BigInt(1),
          periodKey: '2027-01-10',
          sourceEntity: 'MANUAL',
          sourceEntityId: null,
          loggedAt: new Date('2027-01-10T18:00:00Z'),
        },
      ];

      const calendarEvents = [
        // Même jour que log-1 -> dédupliqué
        {
          id: 'ev-same-day',
          category: 'HEALTH',
          startAt: new Date('2027-01-10T07:00:00Z'),
          deletedAt: null,
        },
        // Jour passé distinct -> compté (+1)
        {
          id: 'ev-past',
          category: 'HEALTH',
          startAt: new Date('2027-01-12T07:00:00Z'),
          deletedAt: null,
        },
        // Jour futur -> ignoré
        {
          id: 'ev-future',
          category: 'HEALTH',
          startAt: new Date('2027-06-20T07:00:00Z'),
          deletedAt: null,
        },
      ];

      const res = engine.evaluatePure(
        goal,
        { logs, calendarEvents },
        new Date('2027-02-01T00:00:00Z'),
      );
      expect(res.currentValue).toBe(2);
      expect(res.percentage).toBe(20);
    });
  });

  describe('6. Copilote financier (transferts exclus, dettes non doublées, revenus irréguliers)', () => {
    it('exclut transferts et dépenses liées aux dettes, et bascule sur la médiane en cas de revenus irréguliers', () => {
      const transactions = [
        // 3 mois de revenus normaux (200k) + 1 pic exceptionnel (1M) => CV élevé => irrégulier !
        { id: 'i1', type: 'INCOME' as const, amount: 200_000, transactionDate: new Date('2026-09-05'), status: 'COMPLETED', deletedAt: null },
        { id: 'i2', type: 'INCOME' as const, amount: 200_000, transactionDate: new Date('2026-10-05'), status: 'COMPLETED', deletedAt: null },
        { id: 'i3', type: 'INCOME' as const, amount: 200_000, transactionDate: new Date('2026-11-05'), status: 'COMPLETED', deletedAt: null },
        { id: 'i4', type: 'INCOME' as const, amount: 1_000_000, transactionDate: new Date('2026-12-05'), status: 'COMPLETED', deletedAt: null },
        // Dépenses courantes (100k/mois)
        { id: 'e1', type: 'EXPENSE' as const, amount: 100_000, transactionDate: new Date('2026-09-10'), status: 'COMPLETED', deletedAt: null },
        { id: 'e2', type: 'EXPENSE' as const, amount: 100_000, transactionDate: new Date('2026-10-10'), status: 'COMPLETED', deletedAt: null },
        { id: 'e3', type: 'EXPENSE' as const, amount: 100_000, transactionDate: new Date('2026-11-10'), status: 'COMPLETED', deletedAt: null },
        { id: 'e4', type: 'EXPENSE' as const, amount: 100_000, transactionDate: new Date('2026-12-10'), status: 'COMPLETED', deletedAt: null },
        // Dépense liée à un remboursement de dette -> doit être exclue des dépenses courantes !
        { id: 'e-debt', type: 'EXPENSE' as const, amount: 80_000, transactionDate: new Date('2026-12-12'), status: 'COMPLETED', deletedAt: null },
        // Transfert interne -> doit être totalement exclu !
        { id: 'tr-1', type: 'TRANSFER' as const, amount: 500_000, transactionDate: new Date('2026-12-15'), status: 'COMPLETED', deletedAt: null },
      ];

      const debts = [
        {
          id: 'd1',
          type: 'BORROWED' as const,
          totalAmount: 200_000,
          status: 'ACTIVE',
          dueDate: new Date('2027-06-23'),
          deletedAt: null,
          payments: [
            { id: 'dp1', amount: 80_000, farTransactionId: 'e-debt', deletedAt: null },
          ],
        },
      ];

      const analysis = copilot.analyzePure({
        dto: {
          category: GoalCategory.FINANCE,
          targetValue: 1_500_000,
          startDate: '2027-01-01',
          targetDate: '2027-12-31',
        },
        transactions,
        debts,
        lookbackMonths: 6,
        asOfDate: new Date('2026-12-23'),
      });

      expect(analysis.excludedTransferVolume).toBe(500_000);
      expect(analysis.excludedLinkedDebtTxCount).toBe(1);
      expect(analysis.isIncomeIrregular).toBe(true);
      expect(analysis.monthlyIncomeMean).toBe(400_000);
      expect(analysis.monthlyIncomeMedian).toBe(200_000);
      // Doit utiliser la médiane prudente (200k) et NON la moyenne gonflée (400k)
      expect(analysis.baselineMonthlyIncome).toBe(200_000);
      expect(analysis.monthlyOrdinaryExpense).toBe(100_000);
      expect(analysis.remainingDebtTotal).toBe(120_000);
      expect(analysis.monthlySavingsCapacity).toBeLessThanOrEqual(80_000);
      expect(analysis.warnings.length).toBeGreaterThan(0);
    });
  });
});
