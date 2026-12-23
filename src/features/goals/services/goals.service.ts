import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import {
  GoalCategory,
  GoalProgressLogType,
  GoalStatus,
  GoalTrackingMode,
} from '@prisma/client';
import { PrismaService } from '../../../prisma/prisma.service';
import {
  CreateGoalDto,
  CreateMilestoneDto,
  RecordGoalProgressDto,
  SimulateCopilotDto,
  UpdateGoalDto,
  UpdateMilestoneDto,
} from '../dto/goals.dto';
import { GoalProgressEngineService } from './goal-progress-engine.service';
import { GoalCopilotService } from './goal-copilot.service';

@Injectable()
export class GoalsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly progressEngine: GoalProgressEngineService,
    private readonly copilot: GoalCopilotService,
  ) {}

  async listGoals(
    userId: string,
    filters?: {
      status?: GoalStatus;
      category?: GoalCategory;
      includeArchived?: boolean;
    },
  ) {
    const goals = await this.prisma.goal.findMany({
      where: {
        userId,
        deletedAt: null,
        ...(filters?.status
          ? { status: filters.status }
          : filters?.includeArchived
            ? {}
            : { status: { not: GoalStatus.ARCHIVED } }),
        ...(filters?.category ? { category: filters.category } : {}),
      },
      orderBy: [{ status: 'asc' }, { targetDate: 'asc' }],
      include: {
        milestones: {
          where: { deletedAt: null },
          orderBy: { position: 'asc' },
        },
      },
    });

    const evaluated = await Promise.all(
      goals.map(async (g) => {
        const evaluation = await this.progressEngine.evaluateGoalFromDb(
          userId,
          g,
        );
        return this.serializeGoal(g, evaluation);
      }),
    );

    return evaluated;
  }

  async getGoalDetail(userId: string, goalId: string) {
    const goal = await this.prisma.goal.findFirst({
      where: { id: goalId, userId, deletedAt: null },
      include: {
        milestones: {
          where: { deletedAt: null },
          orderBy: { position: 'asc' },
        },
        progressLogs: {
          orderBy: { loggedAt: 'desc' },
          take: 50,
        },
      },
    });

    if (!goal) {
      throw new NotFoundException('Objectif introuvable.');
    }

    const evaluation = await this.progressEngine.evaluateGoalFromDb(
      userId,
      goal,
    );

    return {
      ...this.serializeGoal(goal, evaluation),
      progressLogs: goal.progressLogs.map((l) => ({
        id: l.id,
        logType: l.logType,
        deltaValue: Number(l.deltaValue),
        computedTotal: Number(l.computedTotal),
        targetValueSnapshot:
          l.targetValueSnapshot !== null ? Number(l.targetValueSnapshot) : null,
        percentageSnapshot: l.percentageSnapshot,
        sourceEntity: l.sourceEntity,
        sourceEntityId: l.sourceEntityId,
        sourceFingerprint: l.sourceFingerprint,
        periodKey: l.periodKey,
        note: l.note,
        metadata: l.metadata,
        loggedAt: l.loggedAt.toISOString(),
      })),
    };
  }

  async createGoal(userId: string, dto: CreateGoalDto) {
    const startDate = new Date(dto.startDate);
    const targetDate = new Date(dto.targetDate);
    if (targetDate <= startDate) {
      throw new BadRequestException(
        'La date cible doit être postérieure à la date de début.',
      );
    }

    // Par défaut, FINANCE et DEBT_FREE sont strictement en AUTO_VERIFIED
    const trackingMode =
      dto.trackingMode ??
      (dto.category === GoalCategory.FINANCE ||
      dto.category === GoalCategory.DEBT_FREE ||
      dto.category === GoalCategory.PROJECT
        ? GoalTrackingMode.AUTO_VERIFIED
        : GoalTrackingMode.AUTO_VERIFIED);

    const created = await this.prisma.goal.create({
      data: {
        userId,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        category: dto.category,
        trackingMode,
        horizon: dto.horizon ?? 'ANNUAL',
        financeRule:
          dto.category === GoalCategory.FINANCE
            ? (dto.financeRule ?? 'NET_SAVINGS')
            : null,
        startDate,
        targetDate,
        targetValue: BigInt(Math.round(dto.targetValue)),
        unit: dto.unit?.trim() || (dto.category === GoalCategory.FINANCE || dto.category === GoalCategory.DEBT_FREE ? 'XOF' : 'unités'),
        currency: dto.currency?.trim() || 'XOF',
        color: dto.color?.trim() || '0xFF10B981',
        icon: dto.icon?.trim() || 'flag_rounded',
        linkedAccountId: dto.linkedAccountId || null,
        linkedCategoryId: dto.linkedCategoryId || null,
        linkedDebtId: dto.linkedDebtId || null,
        linkedTaskListId: dto.linkedTaskListId || null,
        linkedEventCategoryId: dto.linkedEventCategoryId || null,
      },
      include: { milestones: true },
    });

    const evaluation = await this.progressEngine.evaluateGoalFromDb(
      userId,
      created,
    );
    await this.progressEngine.captureIdempotentSnapshot(
      userId,
      created,
      evaluation,
    );

    return this.serializeGoal(created, evaluation);
  }

  async updateGoal(userId: string, goalId: string, dto: UpdateGoalDto) {
    const existing = await this.prisma.goal.findFirst({
      where: { id: goalId, userId, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException('Objectif introuvable.');
    }

    const nextStart = dto.startDate ? new Date(dto.startDate) : existing.startDate;
    const nextTargetDate = dto.targetDate
      ? new Date(dto.targetDate)
      : existing.targetDate;
    if (nextTargetDate <= nextStart) {
      throw new BadRequestException(
        'La date cible doit être postérieure à la date de début.',
      );
    }

    const nextTargetValue =
      dto.targetValue !== undefined
        ? BigInt(Math.round(dto.targetValue))
        : existing.targetValue;

    const targetChanged =
      nextTargetValue !== existing.targetValue ||
      nextTargetDate.getTime() !== existing.targetDate.getTime();

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.goal.update({
        where: { id: existing.id },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.description !== undefined
            ? { description: dto.description?.trim() || null }
            : {}),
          ...(dto.horizon !== undefined ? { horizon: dto.horizon } : {}),
          ...(dto.financeRule !== undefined
            ? { financeRule: dto.financeRule }
            : {}),
          startDate: nextStart,
          targetDate: nextTargetDate,
          targetValue: nextTargetValue,
          ...(dto.unit !== undefined ? { unit: dto.unit.trim() } : {}),
          ...(dto.color !== undefined ? { color: dto.color } : {}),
          ...(dto.icon !== undefined ? { icon: dto.icon } : {}),
          ...(dto.status !== undefined
            ? {
                status: dto.status,
                archivedAt:
                  dto.status === GoalStatus.ARCHIVED ? new Date() : null,
              }
            : {}),
          ...(dto.linkedAccountId !== undefined
            ? { linkedAccountId: dto.linkedAccountId }
            : {}),
          ...(dto.linkedCategoryId !== undefined
            ? { linkedCategoryId: dto.linkedCategoryId }
            : {}),
          ...(dto.linkedDebtId !== undefined
            ? { linkedDebtId: dto.linkedDebtId }
            : {}),
          ...(dto.linkedTaskListId !== undefined
            ? { linkedTaskListId: dto.linkedTaskListId }
            : {}),
          ...(dto.linkedEventCategoryId !== undefined
            ? { linkedEventCategoryId: dto.linkedEventCategoryId }
            : {}),
          version: { increment: 1 },
        },
        include: {
          milestones: {
            where: { deletedAt: null },
            orderBy: { position: 'asc' },
          },
        },
      });

      if (targetChanged) {
        await tx.goalProgressLog.create({
          data: {
            goalId: saved.id,
            userId,
            logType: GoalProgressLogType.TARGET_CHANGED,
            deltaValue: nextTargetValue - existing.targetValue,
            computedTotal: BigInt(0),
            targetValueSnapshot: nextTargetValue,
            sourceEntity: 'MANUAL',
            note: dto.changeReason?.trim() || 'Ajustement de la cible',
            metadata: {
              previousTargetValue: Number(existing.targetValue),
              newTargetValue: Number(nextTargetValue),
              previousTargetDate: existing.targetDate.toISOString(),
              newTargetDate: nextTargetDate.toISOString(),
            },
            idempotencyKey: `target_change_${saved.id}_v${saved.version}`,
          },
        });
      }

      return saved;
    });

    const evaluation = await this.progressEngine.evaluateGoalFromDb(
      userId,
      updated,
    );
    return this.serializeGoal(updated, evaluation);
  }

  /**
   * Archivage non-destructif (règle métier : jamais de suppression définitive).
   */
  async archiveGoal(userId: string, goalId: string) {
    const existing = await this.prisma.goal.findFirst({
      where: { id: goalId, userId, deletedAt: null },
    });
    if (!existing) {
      throw new NotFoundException('Objectif introuvable.');
    }

    const now = new Date();
    const archived = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.goal.update({
        where: { id: existing.id },
        data: {
          status: GoalStatus.ARCHIVED,
          archivedAt: now,
          version: { increment: 1 },
        },
      });

      await tx.goalProgressLog.create({
        data: {
          goalId: saved.id,
          userId,
          logType: GoalProgressLogType.STATUS_CHANGED,
          deltaValue: BigInt(0),
          computedTotal: BigInt(0),
          sourceEntity: 'MANUAL',
          note: 'Objectif archivé',
          metadata: {
            previousStatus: existing.status,
            newStatus: GoalStatus.ARCHIVED,
          },
          idempotencyKey: `archive_${saved.id}_v${saved.version}`,
        },
      });

      return saved;
    });

    return {
      id: archived.id,
      status: archived.status,
      archivedAt: archived.archivedAt?.toISOString(),
      message: 'Objectif archivé (historique conservé).',
    };
  }

  async addMilestone(userId: string, goalId: string, dto: CreateMilestoneDto) {
    const goal = await this.prisma.goal.findFirst({
      where: { id: goalId, userId, deletedAt: null },
    });
    if (!goal) throw new NotFoundException('Objectif introuvable.');

    const milestone = await this.prisma.goalMilestone.create({
      data: {
        goalId: goal.id,
        userId,
        title: dto.title.trim(),
        weight: dto.weight ?? 1,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        linkedTaskId: dto.linkedTaskId || null,
        position: dto.position ?? 0,
      },
    });

    const evaluation = await this.progressEngine.evaluateGoalFromDb(
      userId,
      goal,
    );
    await this.progressEngine.captureIdempotentSnapshot(
      userId,
      goal,
      evaluation,
    );

    return { milestone, evaluation };
  }

  async updateMilestone(
    userId: string,
    goalId: string,
    milestoneId: string,
    dto: UpdateMilestoneDto,
  ) {
    const [goal, existing] = await Promise.all([
      this.prisma.goal.findFirst({
        where: { id: goalId, userId, deletedAt: null },
      }),
      this.prisma.goalMilestone.findFirst({
        where: { id: milestoneId, goalId, userId, deletedAt: null },
      }),
    ]);

    if (!goal || !existing) {
      throw new NotFoundException('Jalon ou objectif introuvable.');
    }

    const updated = await this.prisma.goalMilestone.update({
      where: { id: existing.id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.weight !== undefined ? { weight: dto.weight } : {}),
        ...(dto.dueDate !== undefined
          ? { dueDate: dto.dueDate ? new Date(dto.dueDate) : null }
          : {}),
        ...(dto.position !== undefined ? { position: dto.position } : {}),
        ...(dto.isCompleted !== undefined
          ? {
              isCompleted: dto.isCompleted,
              completedAt: dto.isCompleted ? new Date() : null,
            }
          : {}),
        version: { increment: 1 },
      },
    });

    const evaluation = await this.progressEngine.evaluateGoalFromDb(
      userId,
      goal,
    );
    await this.progressEngine.captureIdempotentSnapshot(
      userId,
      goal,
      evaluation,
    );

    return { milestone: updated, evaluation };
  }

  /**
   * Enregistre un check-in ou une occurrence d'habitude (idempotent).
   * Règle anti-triche : refuse toute modification manuelle du compteur chiffré
   * sur un objectif FINANCE ou DEBT_FREE en mode AUTO_VERIFIED.
   */
  async recordProgressLog(
    userId: string,
    goalId: string,
    dto: RecordGoalProgressDto,
  ) {
    const goal = await this.prisma.goal.findFirst({
      where: { id: goalId, userId, deletedAt: null },
    });
    if (!goal) throw new NotFoundException('Objectif introuvable.');

    const delta = Math.round(dto.deltaValue ?? 0);
    const isAutoFinancialOrDebt =
      goal.trackingMode === GoalTrackingMode.AUTO_VERIFIED &&
      (goal.category === GoalCategory.FINANCE ||
        goal.category === GoalCategory.DEBT_FREE);

    if (isAutoFinancialOrDebt && delta !== 0) {
      throw new BadRequestException(
        'La progression d\'un objectif financier ou de désendettement vérifié est calculée automatiquement depuis vos opérations/remboursements réels et ne peut pas être modifiée manuellement.',
      );
    }

    const periodKey = dto.periodKey || new Date().toISOString().slice(0, 10);
    const logType =
      goal.category === GoalCategory.HABIT
        ? GoalProgressLogType.HABIT_OCCURRENCE
        : GoalProgressLogType.CHECKIN;

    const idempotencyKey =
      dto.idempotencyKey?.trim() ||
      (logType === GoalProgressLogType.HABIT_OCCURRENCE
        ? `habit_${goal.id}_${periodKey}`
        : `checkin_${goal.id}_${randomUUID()}`);

    const existingLog = await this.prisma.goalProgressLog.findUnique({
      where: { idempotencyKey },
    });

    if (!existingLog) {
      await this.prisma.goalProgressLog.create({
        data: {
          goalId: goal.id,
          userId,
          logType,
          deltaValue: BigInt(
            logType === GoalProgressLogType.HABIT_OCCURRENCE
              ? Math.max(1, delta || 1)
              : delta,
          ),
          computedTotal: BigInt(0),
          sourceEntity: 'MANUAL',
          periodKey,
          note: dto.note?.trim() || null,
          idempotencyKey,
        },
      });
    }

    const evaluation = await this.progressEngine.evaluateGoalFromDb(
      userId,
      goal,
    );
    await this.progressEngine.captureIdempotentSnapshot(
      userId,
      goal,
      evaluation,
    );

    return {
      deduplicated: Boolean(existingLog),
      evaluation,
    };
  }

  /**
   * Recalcul explicite & capture d'un snapshot idempotent.
   */
  async recalculateGoal(userId: string, goalId: string) {
    const goal = await this.prisma.goal.findFirst({
      where: { id: goalId, userId, deletedAt: null },
    });
    if (!goal) throw new NotFoundException('Objectif introuvable.');

    const evaluation = await this.progressEngine.evaluateGoalFromDb(
      userId,
      goal,
    );
    const snap = await this.progressEngine.captureIdempotentSnapshot(
      userId,
      goal,
      evaluation,
    );

    return {
      evaluation,
      snapshotCreated: snap.created,
    };
  }

  async simulateCopilot(userId: string, dto: SimulateCopilotDto) {
    return this.copilot.simulateForUser(userId, dto);
  }

  private serializeGoal(goal: any, evaluation: any) {
    return {
      id: goal.id,
      userId: goal.userId,
      title: goal.title,
      description: goal.description,
      category: goal.category,
      trackingMode: goal.trackingMode,
      horizon: goal.horizon,
      financeRule: goal.financeRule,
      startDate: goal.startDate.toISOString(),
      targetDate: goal.targetDate.toISOString(),
      targetValue: Number(goal.targetValue),
      unit: goal.unit,
      currency: goal.currency,
      color: goal.color,
      icon: goal.icon,
      linkedAccountId: goal.linkedAccountId,
      linkedCategoryId: goal.linkedCategoryId,
      linkedDebtId: goal.linkedDebtId,
      linkedTaskListId: goal.linkedTaskListId,
      linkedEventCategoryId: goal.linkedEventCategoryId,
      status: goal.status,
      version: goal.version,
      archivedAt: goal.archivedAt?.toISOString() ?? null,
      createdAt: goal.createdAt.toISOString(),
      updatedAt: goal.updatedAt.toISOString(),
      milestones: (goal.milestones ?? []).map((m: any) => ({
        id: m.id,
        title: m.title,
        weight: m.weight,
        dueDate: m.dueDate?.toISOString() ?? null,
        linkedTaskId: m.linkedTaskId,
        isCompleted: m.isCompleted,
        completedAt: m.completedAt?.toISOString() ?? null,
        position: m.position,
      })),
      evaluation,
    };
  }
}
