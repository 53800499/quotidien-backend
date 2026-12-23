import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import {
  Goal,
  GoalCategory,
  GoalFinanceRule,
  GoalProgressLogType,
  GoalTrackingMode,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  AdapterProgressResult,
  GoalEvaluationResult,
  GoalPacingStatus,
} from '../dto/goals.dto';
import {
  FinanceGoalAdapter,
  FinanceTxInput,
} from '../adapters/finance-goal.adapter';
import {
  DebtGoalAdapter,
  DebtWithPaymentsInput,
} from '../adapters/debt-goal.adapter';
import {
  ProjectGoalAdapter,
  ProjectMilestoneInput,
  ProjectTaskInput,
} from '../adapters/project-goal.adapter';
import {
  HabitEventInput,
  HabitGoalAdapter,
  HabitLogInput,
} from '../adapters/habit-goal.adapter';

export interface GoalEvaluationSources {
  transactions?: FinanceTxInput[];
  debts?: DebtWithPaymentsInput[];
  milestones?: ProjectMilestoneInput[];
  tasks?: ProjectTaskInput[];
  logs?: HabitLogInput[];
  calendarEvents?: HabitEventInput[];
}

/**
 * Moteur central de calcul des progressions :
 * - 100% déterministe : mêmes entrées => même résultat exact
 * - Recalcule toujours depuis les sources réelles actives (zéro dérive en cas de modification/suppression source)
 * - Distingue strictement VERIFIE (données réelles) vs DECLARATIF
 * - Snapshots historiques reproductibles et idempotents via `sourceFingerprint` + `idempotencyKey`
 */
@Injectable()
export class GoalProgressEngineService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly financeAdapter: FinanceGoalAdapter,
    private readonly debtAdapter: DebtGoalAdapter,
    private readonly projectAdapter: ProjectGoalAdapter,
    private readonly habitAdapter: HabitGoalAdapter,
  ) {}

  /**
   * Évaluation pure et déterministe (testable unitairement sans base de données).
   */
  evaluatePure(
    goal: Goal,
    sources: GoalEvaluationSources,
    asOfDate: Date = new Date(),
  ): GoalEvaluationResult {
    let adapterRes: AdapterProgressResult;

    if (goal.trackingMode === GoalTrackingMode.DECLARATIVE) {
      adapterRes = this.evaluateDeclarative(goal, sources.logs ?? []);
    } else {
      switch (goal.category) {
        case GoalCategory.FINANCE:
          adapterRes = this.financeAdapter.evaluate(
            goal,
            sources.transactions ?? [],
          );
          break;
        case GoalCategory.DEBT_FREE:
          adapterRes = this.debtAdapter.evaluate(goal, sources.debts ?? []);
          break;
        case GoalCategory.PROJECT:
          adapterRes = this.projectAdapter.evaluate(
            goal,
            sources.milestones ?? [],
            sources.tasks ?? [],
          );
          break;
        case GoalCategory.HABIT:
          adapterRes = this.habitAdapter.evaluate(
            goal,
            sources.logs ?? [],
            sources.calendarEvents ?? [],
            asOfDate,
          );
          break;
      }
    }

    const targetValue = Math.max(1, adapterRes.effectiveTargetValue);
    const currentValue = Math.max(0, adapterRes.currentValue);

    const isExpenseCap =
      goal.category === GoalCategory.FINANCE &&
      goal.financeRule === GoalFinanceRule.EXPENSE_CAP;

    // Pour EXPENSE_CAP (plafond de dépenses), on mesure la consommation par rapport au plafond
    const rawPercentage = (currentValue / targetValue) * 100;
    const percentage = Number(Math.min(100, Math.max(0, rawPercentage)).toFixed(1));
    const remainingValue = Math.max(0, targetValue - currentValue);

    // Temps écoulé & rythme attendu
    const totalDurationMs = Math.max(
      86_400_000,
      goal.targetDate.getTime() - goal.startDate.getTime(),
    );
    const elapsedMs = Math.max(
      0,
      Math.min(totalDurationMs, asOfDate.getTime() - goal.startDate.getTime()),
    );
    const expectedPercentageAtDate = Number(
      ((elapsedMs / totalDurationMs) * 100).toFixed(1),
    );

    const remainingMs = Math.max(0, goal.targetDate.getTime() - asOfDate.getTime());
    const remainingMonths = Math.max(
      1,
      Math.ceil(remainingMs / (30.4375 * 86_400_000)),
    );
    const requiredPerRemainingMonth = Math.ceil(remainingValue / remainingMonths);

    const pacingStatus = this.computePacing({
      percentage,
      expectedPercentageAtDate,
      isExpenseCap,
      isCompleted: !isExpenseCap && currentValue >= targetValue,
      isOverCap: isExpenseCap && currentValue > targetValue,
    });

    return {
      goalId: goal.id,
      currentValue,
      targetValue,
      remainingValue,
      percentage,
      expectedPercentageAtDate,
      pacingStatus,
      isVerified: adapterRes.isVerified,
      trackingBadge: adapterRes.isVerified ? 'VERIFIE' : 'DECLARATIF',
      requiredPerRemainingMonth,
      remainingMonths,
      contributingCount: adapterRes.contributingCount,
      sourceFingerprint: adapterRes.sourceFingerprint,
      details: adapterRes.details,
    };
  }

  /**
   * Charge les données sources live depuis PostgreSQL et évalue un objectif de façon déterministe.
   */
  async evaluateGoalFromDb(
    userId: string,
    goal: Goal,
    asOfDate: Date = new Date(),
  ): Promise<GoalEvaluationResult> {
    const sources: GoalEvaluationSources = {};

    if (goal.trackingMode === GoalTrackingMode.DECLARATIVE) {
      sources.logs = await this.prisma.goalProgressLog.findMany({
        where: { goalId: goal.id, userId },
        select: {
          id: true,
          logType: true,
          deltaValue: true,
          periodKey: true,
          sourceEntity: true,
          sourceEntityId: true,
          loggedAt: true,
        },
      });
    } else if (goal.category === GoalCategory.FINANCE) {
      sources.transactions = await this.prisma.transaction.findMany({
        where: {
          userId,
          deletedAt: null,
          transactionDate: { gte: goal.startDate, lte: goal.targetDate },
        },
        select: {
          id: true,
          accountId: true,
          destinationAccountId: true,
          categoryId: true,
          type: true,
          amount: true,
          transactionDate: true,
          status: true,
          deletedAt: true,
        },
      });
    } else if (goal.category === GoalCategory.DEBT_FREE) {
      sources.debts = await this.prisma.debt.findMany({
        where: {
          userId,
          deletedAt: null,
          type: 'BORROWED',
          ...(goal.linkedDebtId ? { id: goal.linkedDebtId } : {}),
        },
        select: {
          id: true,
          type: true,
          totalAmount: true,
          status: true,
          deletedAt: true,
          payments: {
            where: { deletedAt: null },
            select: {
              id: true,
              amount: true,
              paymentDate: true,
              deletedAt: true,
            },
          },
        },
      });
    } else if (goal.category === GoalCategory.PROJECT) {
      const [milestones, tasks] = await Promise.all([
        this.prisma.goalMilestone.findMany({
          where: { goalId: goal.id, userId, deletedAt: null },
          select: {
            id: true,
            weight: true,
            isCompleted: true,
            linkedTaskId: true,
            deletedAt: true,
          },
        }),
        goal.linkedTaskListId
          ? this.prisma.task.findMany({
              where: {
                userId,
                listId: goal.linkedTaskListId,
                deletedAt: null,
              },
              select: {
                id: true,
                listId: true,
                status: true,
                deletedAt: true,
              },
            })
          : Promise.resolve([]),
      ]);
      sources.milestones = milestones;
      sources.tasks = tasks;
    } else if (goal.category === GoalCategory.HABIT) {
      const [logs, calendarEvents] = await Promise.all([
        this.prisma.goalProgressLog.findMany({
          where: {
            goalId: goal.id,
            userId,
            logType: GoalProgressLogType.HABIT_OCCURRENCE,
          },
          select: {
            id: true,
            logType: true,
            deltaValue: true,
            periodKey: true,
            sourceEntity: true,
            sourceEntityId: true,
            loggedAt: true,
          },
        }),
        goal.linkedEventCategoryId
          ? this.prisma.calendarEvent.findMany({
              where: {
                userId,
                category: goal.linkedEventCategoryId,
                deletedAt: null,
                startAt: { gte: goal.startDate, lte: goal.targetDate },
              },
              select: {
                id: true,
                category: true,
                startAt: true,
                deletedAt: true,
              },
            })
          : Promise.resolve([]),
      ]);
      sources.logs = logs;
      sources.calendarEvents = calendarEvents;
    }

    return this.evaluatePure(goal, sources, asOfDate);
  }

  /**
   * Capture un snapshot historique reproductible et idempotent.
   * Si un snapshot identique existe déjà pour (goalId, periodKey, sourceFingerprint),
   * aucune ligne dupliquée n'est créée.
   */
  async captureIdempotentSnapshot(
    userId: string,
    goal: Goal,
    evaluation: GoalEvaluationResult,
    asOfDate: Date = new Date(),
  ) {
    const periodKey = asOfDate.toISOString().slice(0, 10); // YYYY-MM-DD
    const idempotencyKey = `snapshot_${goal.id}_${periodKey}_${evaluation.sourceFingerprint}_${evaluation.targetValue}`;

    const existing = await this.prisma.goalProgressLog.findUnique({
      where: { idempotencyKey },
    });
    if (existing) {
      return { created: false, snapshot: existing };
    }

    const snapshot = await this.prisma.goalProgressLog.create({
      data: {
        goalId: goal.id,
        userId,
        logType: GoalProgressLogType.SNAPSHOT,
        deltaValue: BigInt(0),
        computedTotal: BigInt(evaluation.currentValue),
        targetValueSnapshot: BigInt(evaluation.targetValue),
        percentageSnapshot: evaluation.percentage,
        sourceEntity: 'ENGINE',
        sourceFingerprint: evaluation.sourceFingerprint,
        periodKey,
        metadata: {
          pacingStatus: evaluation.pacingStatus,
          contributingCount: evaluation.contributingCount,
          isVerified: evaluation.isVerified,
          details: evaluation.details,
        },
        idempotencyKey,
        loggedAt: asOfDate,
      },
    });

    return { created: true, snapshot };
  }

  private evaluateDeclarative(
    goal: Goal,
    logs: HabitLogInput[],
  ): AdapterProgressResult {
    const seen = new Set<string>();
    let sum = 0;
    const tokens: string[] = [];

    for (const log of logs) {
      if (
        log.logType !== GoalProgressLogType.CHECKIN &&
        log.logType !== GoalProgressLogType.HABIT_OCCURRENCE
      ) {
        continue;
      }
      if (seen.has(log.id)) continue;
      seen.add(log.id);
      const delta = Number(log.deltaValue);
      sum += delta;
      tokens.push(`${log.id}:${delta}`);
    }

    const sourceFingerprint = createHash('sha256')
      .update(tokens.sort().join('|'))
      .digest('hex')
      .slice(0, 24);

    return {
      currentValue: Math.max(0, Math.round(sum)),
      effectiveTargetValue: Math.max(1, Number(goal.targetValue)),
      isVerified: false,
      contributingCount: seen.size,
      sourceFingerprint,
      details: { mode: 'DECLARATIVE' },
    };
  }

  private computePacing(params: {
    percentage: number;
    expectedPercentageAtDate: number;
    isExpenseCap: boolean;
    isCompleted: boolean;
    isOverCap: boolean;
  }): GoalPacingStatus {
    if (params.isExpenseCap) {
      if (params.isOverCap) return 'AT_RISK';
      if (params.percentage > params.expectedPercentageAtDate + 15) {
        return 'BEHIND';
      }
      if (params.percentage <= params.expectedPercentageAtDate - 10) {
        return 'AHEAD';
      }
      return 'ON_TRACK';
    }

    if (params.isCompleted) return 'COMPLETED';
    const gap = params.percentage - params.expectedPercentageAtDate;
    if (gap >= 10) return 'AHEAD';
    if (gap >= -10) return 'ON_TRACK';
    if (gap >= -25) return 'BEHIND';
    return 'AT_RISK';
  }
}
