import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { LedgerSyncService } from './services/ledger-sync.service';
import { ConflictResolverService, EntitySyncCategory } from './services/conflict-resolver.service';
import { SyncPushDto, SyncPushResponseDto, SyncPushResponseItemDto } from './dto/sync-push.dto';
import { SyncPullQueryDto, SyncPullResponseDto, SyncChangeItemDto } from './dto/sync-pull.dto';

@Injectable()
export class SyncService {
  private readonly logger = new Logger(SyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ledgerSyncService: LedgerSyncService,
    private readonly conflictResolver: ConflictResolverService,
  ) {}

  /**
   * Traitement d'un lot d'opérations poussées par le client Flutter
   */
  async processPush(userId: string, dto: SyncPushDto): Promise<SyncPushResponseDto> {
    const processed: SyncPushResponseItemDto[] = [];
    const conflicts: SyncPushResponseItemDto[] = [];
    const failed: SyncPushResponseItemDto[] = [];

    // Mettre à jour l'appareil
    await this.prisma.device.upsert({
      where: { id: dto.deviceId },
      create: {
        id: dto.deviceId,
        userId,
        lastSyncAt: new Date(),
      },
      update: {
        userId,
        lastSyncAt: new Date(),
      },
    });

    for (const op of dto.operations) {
      try {
        // 1. Vérification d'Idempotence stricte
        const existingOp = await this.prisma.syncOperation.findUnique({
          where: { idempotencyKey: op.idempotencyKey },
        });

        if (existingOp) {
          processed.push({
            operationId: op.operationId,
            status: 'PROCESSED',
            serverSeq: existingOp.serverSeq.toString(),
            message: 'Idempotency key already processed (deduplicated)',
          });
          continue;
        }

        const category = this.conflictResolver.getEntityCategory(op.entity);

        // 2. Traitement selon la stratégie d'entité
        if (category === EntitySyncCategory.FINANCIAL_LEDGER_EVENT) {
          // Événement financier immuable (Ledger)
          const result = await this.prisma.$transaction(async (tx) => {
            const applyRes = await this.ledgerSyncService.applyFinancialEvent(
              userId,
              dto.deviceId,
              op,
              tx,
            );

            if (!applyRes.success) {
              throw new Error(applyRes.message ?? 'Financial event failed');
            }

            // Enregistrer l'opération de synchronisation
            const savedOp = await tx.syncOperation.create({
              data: {
                userId,
                deviceId: dto.deviceId,
                idempotencyKey: op.idempotencyKey,
                entity: op.entity.toUpperCase(),
                entityId: op.entityId,
                operation: op.operation.toUpperCase(),
                payload: op.data,
                clientTimestamp: new Date(op.clientTimestamp ?? new Date()),
                status: 'PROCESSED',
              },
            });

            return savedOp;
          });

          processed.push({
            operationId: op.operationId,
            status: 'PROCESSED',
            serverSeq: result.serverSeq.toString(),
          });
        } else if (category === EntitySyncCategory.GOAL_PROGRESS_EVENT) {
          // Événement append-only du module Objectifs (check-in, occurrence d'habitude, snapshot, révision cible)
          // Strictement séparé du grand livre financier (LedgerSyncService)
          const result = await this.applyGoalProgressEventOperation(
            userId,
            dto.deviceId,
            op,
          );
          processed.push({
            operationId: op.operationId,
            status: 'PROCESSED',
            serverSeq: result.serverSeq.toString(),
          });
        } else {
          // Métadonnées modifiables (Catégories, Tâches, Budgets, Comptes, Contacts)
          const result = await this.applyMetadataOperation(userId, dto.deviceId, op);

          if (result.isConflict) {
            conflicts.push({
              operationId: op.operationId,
              status: 'CONFLICT',
              message: result.message,
            });
          } else {
            processed.push({
              operationId: op.operationId,
              status: 'PROCESSED',
              serverSeq: result.serverSeq?.toString(),
            });
          }
        }
      } catch (error) {
        this.logger.error(`Push failed for operation ${op.operationId}`, error);
        failed.push({
          operationId: op.operationId,
          status: 'FAILED',
          message: (error as Error).message,
        });
      }
    }

    return { processed, conflicts, failed };
  }

  /**
   * Traitement d'une opération sur métadonnées (Comptes, Catégories, Tâches, etc.)
   */
  private async applyMetadataOperation(userId: string, deviceId: string, op: any) {
    const entity = op.entity.toLowerCase();
    const data = op.data;

    return await this.prisma.$transaction(async (tx) => {
      if (entity === 'category') {
        await tx.category.upsert({
          where: { id: op.entityId },
          create: {
            id: op.entityId,
            userId,
            name: data.name ?? 'Nouvelle Catégorie',
            type: data.type ?? 'EXPENSE',
            parentId: data.parent_id ?? data.parentId,
            icon: data.icon,
            color: data.color,
            isSystem: data.is_system ?? false,
            version: data.version ?? 1,
            deviceId,
          },
          update: {
            name: data.name ?? undefined,
            type: data.type ?? undefined,
            icon: data.icon ?? undefined,
            color: data.color ?? undefined,
            version: { increment: 1 },
            deviceId,
            deletedAt: op.operation === 'DELETE' ? new Date() : null,
          },
        });
      } else if (entity === 'account') {
        await tx.account.upsert({
          where: { id: op.entityId },
          create: {
            id: op.entityId,
            userId,
            name: data.name ?? 'Compte Principal',
            type: data.type ?? 'CHECKING',
            currency: data.currency ?? 'XOF',
            initialBalance: BigInt(data.initial_balance ?? data.initialBalance ?? 0),
            version: data.version ?? 1,
            deviceId,
          },
          update: {
            name: data.name ?? undefined,
            type: data.type ?? undefined,
            version: { increment: 1 },
            deviceId,
            deletedAt: op.operation === 'DELETE' ? new Date() : null,
          },
        });
      } else if (entity === 'task') {
        await tx.task.upsert({
          where: { id: op.entityId },
          create: {
            id: op.entityId,
            userId,
            listId: data.list_id ?? data.listId,
            title: data.title ?? 'Tâche',
            description: data.description,
            priority: data.priority ?? 'MEDIUM',
            status: data.status ?? 'PENDING',
            dueDate: data.due_date ? new Date(data.due_date) : null,
            dueTime: data.due_time,
            version: data.version ?? 1,
            deviceId,
          },
          update: {
            title: data.title ?? undefined,
            description: data.description ?? undefined,
            priority: data.priority ?? undefined,
            status: data.status ?? undefined,
            dueDate: data.due_date ? new Date(data.due_date) : undefined,
            version: { increment: 1 },
            deviceId,
            deletedAt: op.operation === 'DELETE' ? new Date() : null,
          },
        });
      } else if (entity === 'event_category' || entity === 'eventcategory') {
        await tx.eventCategory.upsert({
          where: { userId_id: { userId, id: op.entityId } },
          create: {
            id: op.entityId,
            userId,
            name: data.name ?? 'Catégorie',
            icon: data.icon ?? data.iconKey ?? 'event_note',
            color: data.color ?? '0xFF6366F1',
            isDefault: Boolean(data.is_default ?? data.isDefault ?? false),
            version: data.version ?? 1,
            deviceId,
          },
          update: {
            name: data.name ?? undefined,
            icon: data.icon ?? data.iconKey ?? undefined,
            color: data.color ?? undefined,
            isDefault:
              data.is_default !== undefined || data.isDefault !== undefined
                ? Boolean(data.is_default ?? data.isDefault)
                : undefined,
            version: { increment: 1 },
            deviceId,
            deletedAt: op.operation === 'DELETE' ? new Date() : null,
          },
        });
      } else if (entity === 'calendar_event') {
        await tx.calendarEvent.upsert({
          where: { id: op.entityId },
          create: {
            id: op.entityId,
            userId,
            title: data.title ?? 'Événement',
            description: data.description ?? null,
            location: data.location ?? null,
            startAt: new Date(data.start_at ?? data.startAt ?? new Date()),
            endAt: new Date(data.end_at ?? data.endAt ?? data.start_at ?? data.startAt ?? new Date()),
            isAllDay: Boolean(data.is_all_day ?? data.isAllDay ?? false),
            category: data.category ?? 'PERSONAL',
            color: data.color ?? '0xFF6366F1',
            reminderMinutesBefore:
              data.reminder_minutes_before ?? data.reminderMinutesBefore ?? null,
            recurrenceFrequency:
              data.recurrence_frequency ?? data.recurrenceFrequency ?? 'NONE',
            recurrenceEndDate:
              data.recurrence_end_date || data.recurrenceEndDate
                ? new Date(data.recurrence_end_date ?? data.recurrenceEndDate)
                : null,
            version: data.version ?? 1,
            deviceId,
          },
          update: {
            title: data.title ?? undefined,
            description: data.description !== undefined ? data.description : undefined,
            location: data.location !== undefined ? data.location : undefined,
            startAt:
              data.start_at || data.startAt
                ? new Date(data.start_at ?? data.startAt)
                : undefined,
            endAt:
              data.end_at || data.endAt
                ? new Date(data.end_at ?? data.endAt)
                : undefined,
            isAllDay:
              data.is_all_day !== undefined || data.isAllDay !== undefined
                ? Boolean(data.is_all_day ?? data.isAllDay)
                : undefined,
            category: data.category ?? undefined,
            color: data.color ?? undefined,
            reminderMinutesBefore:
              data.reminder_minutes_before !== undefined ||
              data.reminderMinutesBefore !== undefined
                ? (data.reminder_minutes_before ?? data.reminderMinutesBefore)
                : undefined,
            recurrenceFrequency:
              data.recurrence_frequency ?? data.recurrenceFrequency ?? undefined,
            recurrenceEndDate:
              data.recurrence_end_date !== undefined ||
              data.recurrenceEndDate !== undefined
                ? (data.recurrence_end_date ?? data.recurrenceEndDate)
                  ? new Date(data.recurrence_end_date ?? data.recurrenceEndDate)
                  : null
                : undefined,
            version: { increment: 1 },
            deviceId,
            deletedAt: op.operation === 'DELETE' ? new Date() : null,
          },
        });
      } else if (entity === 'budget') {
        let categoryId = (data.category_id ?? data.categoryId)?.toString().trim();
        if (categoryId && categoryId.length > 0) {
          const cat = await tx.category.findUnique({ where: { id: categoryId } });
          if (!cat) categoryId = null;
        } else {
          categoryId = null;
        }

        await tx.budget.upsert({
          where: { id: op.entityId },
          create: {
            id: op.entityId,
            userId,
            categoryId,
            amount: BigInt(data.amount ?? 0),
            currency: data.currency ?? 'XOF',
            periodType: data.period_type ?? data.periodType ?? 'MONTHLY',
            startDate: new Date(data.start_date ?? data.startDate ?? new Date()),
            endDate: new Date(data.end_date ?? data.endDate ?? new Date()),
            alertThreshold: data.alert_threshold ?? data.alertThreshold ?? 80,
            status: data.status ?? 'ACTIVE',
            version: data.version ?? 1,
            deviceId,
          },
          update: {
            amount: data.amount ? BigInt(data.amount) : undefined,
            alertThreshold: data.alert_threshold ?? data.alertThreshold ?? undefined,
            status: data.status ?? undefined,
            version: { increment: 1 },
            deviceId,
            deletedAt: op.operation === 'DELETE' ? new Date() : null,
          },
        });
      } else if (entity === 'recurrence') {
        const accountId = (data.account_id ?? data.accountId)?.toString().trim();
        if (accountId && accountId.length > 0) {
          await tx.account.upsert({
            where: { id: accountId },
            create: {
              id: accountId,
              userId,
              name: 'Compte Principal',
              version: 1,
              deviceId,
            },
            update: {},
          });
        }
        let categoryId = (data.category_id ?? data.categoryId)?.toString().trim();
        if (categoryId && categoryId.length > 0) {
          const cat = await tx.category.findUnique({ where: { id: categoryId } });
          if (!cat) categoryId = null;
        } else {
          categoryId = null;
        }

        await tx.recurrence.upsert({
          where: { id: op.entityId },
          create: {
            id: op.entityId,
            userId,
            accountId: accountId ?? 'default_account',
            categoryId,
            type: data.type ?? 'EXPENSE',
            amount: BigInt(data.amount ?? 0),
            currency: data.currency ?? 'XOF',
            frequency: data.frequency ?? 'MONTHLY',
            startDate: new Date(data.start_date ?? data.startDate ?? new Date()),
            nextOccurrence: new Date(data.next_occurrence ?? data.nextOccurrence ?? new Date()),
            endDate: data.end_date || data.endDate ? new Date(data.end_date ?? data.endDate) : null,
            description: data.description,
            status: data.status ?? 'ACTIVE',
            version: data.version ?? 1,
            deviceId,
          },
          update: {
            amount: data.amount ? BigInt(data.amount) : undefined,
            nextOccurrence: data.next_occurrence || data.nextOccurrence ? new Date(data.next_occurrence ?? data.nextOccurrence) : undefined,
            status: data.status ?? undefined,
            version: { increment: 1 },
            deviceId,
            deletedAt: op.operation === 'DELETE' ? new Date() : null,
          },
        });
      } else if (entity === 'debt') {
        const personId = (data.person_id ?? data.personId)?.toString().trim();
        if (personId && personId.length > 0) {
          await tx.person.upsert({
            where: { id: personId },
            create: {
              id: personId,
              userId,
              name: data.person_name ?? 'Contact',
              version: 1,
              deviceId,
            },
            update: {},
          });
        }

        await tx.debt.upsert({
          where: { id: op.entityId },
          create: {
            id: op.entityId,
            userId,
            personId: personId ?? 'default_person',
            type: data.type ?? 'BORROWED',
            totalAmount: BigInt(data.total_amount ?? data.totalAmount ?? 0),
            currency: data.currency ?? 'XOF',
            dueDate: data.due_date || data.dueDate ? new Date(data.due_date ?? data.dueDate) : null,
            description: data.description,
            status: data.status ?? 'ACTIVE',
            version: data.version ?? 1,
            deviceId,
          },
          update: {
            totalAmount: data.total_amount || data.totalAmount ? BigInt(data.total_amount ?? data.totalAmount) : undefined,
            dueDate: data.due_date || data.dueDate ? new Date(data.due_date ?? data.dueDate) : undefined,
            status: data.status ?? undefined,
            description: data.description ?? undefined,
            version: { increment: 1 },
            deviceId,
            deletedAt: op.operation === 'DELETE' ? new Date() : null,
          },
        });
      } else if (entity === 'task_list' || entity === 'tasklist') {
        await tx.taskList.upsert({
          where: { id: op.entityId },
          create: {
            id: op.entityId,
            userId,
            name: data.name ?? 'Liste',
            icon: data.icon ?? 'folder_outlined',
            color: data.color ?? '0xFF00D09C',
            position: data.position ?? 0,
          },
          update: {
            name: data.name ?? undefined,
            icon: data.icon ?? undefined,
            color: data.color ?? undefined,
            position: data.position ?? undefined,
            deletedAt: op.operation === 'DELETE' ? new Date() : null,
          },
        });
      } else if (entity === 'person') {
        await tx.person.upsert({
          where: { id: op.entityId },
          create: {
            id: op.entityId,
            userId,
            name: data.name ?? 'Contact',
            phone: data.phone,
            email: data.email,
            avatarColor: data.avatar_color ?? data.avatarColor,
            notes: data.notes,
            version: data.version ?? 1,
            deviceId,
          },
          update: {
            name: data.name ?? undefined,
            phone: data.phone ?? undefined,
            email: data.email ?? undefined,
            version: { increment: 1 },
            deviceId,
            deletedAt: op.operation === 'DELETE' ? new Date() : null,
          },
        });
      } else if (entity === 'goal') {
        await tx.goal.upsert({
          where: { id: op.entityId },
          create: {
            id: op.entityId,
            userId,
            title: data.title ?? 'Objectif',
            description: data.description ?? null,
            category: (data.category ?? 'FINANCE').toUpperCase(),
            trackingMode: (
              data.tracking_mode ??
              data.trackingMode ??
              'AUTO_VERIFIED'
            ).toUpperCase(),
            horizon: (data.horizon ?? 'ANNUAL').toUpperCase(),
            financeRule: data.finance_rule ?? data.financeRule ?? null,
            startDate: new Date(
              data.start_date ?? data.startDate ?? new Date(),
            ),
            targetDate: new Date(
              data.target_date ?? data.targetDate ?? new Date(),
            ),
            targetValue: BigInt(
              Math.round(Number(data.target_value ?? data.targetValue ?? 1)),
            ),
            unit: data.unit ?? 'XOF',
            currency: data.currency ?? 'XOF',
            color: data.color ?? '0xFF10B981',
            icon: data.icon ?? 'flag_rounded',
            linkedAccountId:
              data.linked_account_id ?? data.linkedAccountId ?? null,
            linkedCategoryId:
              data.linked_category_id ?? data.linkedCategoryId ?? null,
            linkedDebtId: data.linked_debt_id ?? data.linkedDebtId ?? null,
            linkedTaskListId:
              data.linked_task_list_id ?? data.linkedTaskListId ?? null,
            linkedEventCategoryId:
              data.linked_event_category_id ??
              data.linkedEventCategoryId ??
              null,
            status: (data.status ?? 'ACTIVE').toUpperCase(),
            version: data.version ?? 1,
            deviceId,
            archivedAt:
              data.archived_at || data.archivedAt
                ? new Date(data.archived_at ?? data.archivedAt)
                : null,
          },
          update: {
            title: data.title ?? undefined,
            description: data.description ?? undefined,
            horizon: data.horizon ? data.horizon.toUpperCase() : undefined,
            financeRule:
              data.finance_rule !== undefined || data.financeRule !== undefined
                ? (data.finance_rule ?? data.financeRule)
                : undefined,
            startDate:
              data.start_date || data.startDate
                ? new Date(data.start_date ?? data.startDate)
                : undefined,
            targetDate:
              data.target_date || data.targetDate
                ? new Date(data.target_date ?? data.targetDate)
                : undefined,
            targetValue:
              data.target_value !== undefined || data.targetValue !== undefined
                ? BigInt(
                    Math.round(Number(data.target_value ?? data.targetValue)),
                  )
                : undefined,
            unit: data.unit ?? undefined,
            color: data.color ?? undefined,
            icon: data.icon ?? undefined,
            status: data.status ? data.status.toUpperCase() : undefined,
            archivedAt:
              data.archived_at || data.archivedAt
                ? new Date(data.archived_at ?? data.archivedAt)
                : undefined,
            linkedAccountId:
              data.linked_account_id !== undefined ||
              data.linkedAccountId !== undefined
                ? (data.linked_account_id ?? data.linkedAccountId)
                : undefined,
            linkedCategoryId:
              data.linked_category_id !== undefined ||
              data.linkedCategoryId !== undefined
                ? (data.linked_category_id ?? data.linkedCategoryId)
                : undefined,
            linkedDebtId:
              data.linked_debt_id !== undefined ||
              data.linkedDebtId !== undefined
                ? (data.linked_debt_id ?? data.linkedDebtId)
                : undefined,
            linkedTaskListId:
              data.linked_task_list_id !== undefined ||
              data.linkedTaskListId !== undefined
                ? (data.linked_task_list_id ?? data.linkedTaskListId)
                : undefined,
            linkedEventCategoryId:
              data.linked_event_category_id !== undefined ||
              data.linkedEventCategoryId !== undefined
                ? (data.linked_event_category_id ?? data.linkedEventCategoryId)
                : undefined,
            version: { increment: 1 },
            deviceId,
            deletedAt: op.operation === 'DELETE' ? new Date() : null,
          },
        });
      } else if (entity === 'goal_milestone') {
        const goalId = data.goal_id ?? data.goalId;
        if (goalId) {
          await tx.goalMilestone.upsert({
            where: { id: op.entityId },
            create: {
              id: op.entityId,
              goalId,
              userId,
              title: data.title ?? 'Jalon',
              weight: Number(data.weight ?? 1),
              dueDate:
                data.due_date || data.dueDate
                  ? new Date(data.due_date ?? data.dueDate)
                  : null,
              linkedTaskId: data.linked_task_id ?? data.linkedTaskId ?? null,
              isCompleted:
                data.is_completed === 1 ||
                data.is_completed === true ||
                data.isCompleted === true,
              completedAt:
                data.completed_at || data.completedAt
                  ? new Date(data.completed_at ?? data.completedAt)
                  : null,
              position: Number(data.position ?? 0),
              version: data.version ?? 1,
              deviceId,
            },
            update: {
              title: data.title ?? undefined,
              weight:
                data.weight !== undefined ? Number(data.weight) : undefined,
              dueDate:
                data.due_date !== undefined || data.dueDate !== undefined
                  ? data.due_date || data.dueDate
                    ? new Date(data.due_date ?? data.dueDate)
                    : null
                  : undefined,
              isCompleted:
                data.is_completed !== undefined ||
                data.isCompleted !== undefined
                  ? data.is_completed === 1 ||
                    data.is_completed === true ||
                    data.isCompleted === true
                  : undefined,
              completedAt:
                data.completed_at || data.completedAt
                  ? new Date(data.completed_at ?? data.completedAt)
                  : undefined,
              position:
                data.position !== undefined ? Number(data.position) : undefined,
              version: { increment: 1 },
              deviceId,
              deletedAt: op.operation === 'DELETE' ? new Date() : null,
            },
          });
        }
      }

      const syncOp = await tx.syncOperation.create({
        data: {
          userId,
          deviceId,
          idempotencyKey: op.idempotencyKey,
          entity: op.entity.toUpperCase(),
          entityId: op.entityId,
          operation: op.operation.toUpperCase(),
          payload: op.data,
          clientTimestamp: new Date(op.clientTimestamp ?? new Date()),
          status: 'PROCESSED',
        },
      });

      return { isConflict: false, serverSeq: syncOp.serverSeq, message: undefined as string | undefined };
    });
  }

  /**
   * Traitement dédié, append-only et idempotent des événements de progression d'objectifs
   * (check-ins, occurrences d'habitudes, snapshots, révisions de cible) — hors grand livre financier.
   */
  private async applyGoalProgressEventOperation(
    userId: string,
    deviceId: string,
    op: any,
  ) {
    const data = op.data ?? {};
    const logIdempotencyKey =
      data.idempotency_key ?? data.idempotencyKey ?? op.idempotencyKey;

    return this.prisma.$transaction(async (tx) => {
      const goalId = data.goal_id ?? data.goalId;
      if (goalId) {
        const existingLog = await tx.goalProgressLog.findUnique({
          where: { idempotencyKey: logIdempotencyKey },
        });
        if (!existingLog) {
          await tx.goalProgressLog.create({
            data: {
              id: op.entityId,
              goalId,
              userId,
              logType: (
                data.log_type ??
                data.logType ??
                'CHECKIN'
              ).toUpperCase(),
              deltaValue: BigInt(
                Math.round(Number(data.delta_value ?? data.deltaValue ?? 0)),
              ),
              computedTotal: BigInt(
                Math.round(
                  Number(data.computed_total ?? data.computedTotal ?? 0),
                ),
              ),
              targetValueSnapshot:
                data.target_value_snapshot != null ||
                data.targetValueSnapshot != null
                  ? BigInt(
                      Math.round(
                        Number(
                          data.target_value_snapshot ??
                            data.targetValueSnapshot,
                        ),
                      ),
                    )
                  : null,
              percentageSnapshot:
                data.percentage_snapshot ?? data.percentageSnapshot ?? null,
              sourceEntity: data.source_entity ?? data.sourceEntity ?? 'MANUAL',
              sourceEntityId:
                data.source_entity_id ?? data.sourceEntityId ?? null,
              sourceFingerprint:
                data.source_fingerprint ?? data.sourceFingerprint ?? null,
              periodKey: data.period_key ?? data.periodKey ?? null,
              note: data.note ?? null,
              metadata: data.metadata ?? undefined,
              idempotencyKey: logIdempotencyKey,
              deviceId,
              loggedAt: new Date(
                data.logged_at ?? data.loggedAt ?? new Date(),
              ),
            },
          });
        }
      }

      const syncOp = await tx.syncOperation.create({
        data: {
          userId,
          deviceId,
          idempotencyKey: op.idempotencyKey,
          entity: op.entity.toUpperCase(),
          entityId: op.entityId,
          operation: op.operation.toUpperCase(),
          payload: op.data,
          clientTimestamp: new Date(op.clientTimestamp ?? new Date()),
          status: 'PROCESSED',
        },
      });

      return { serverSeq: syncOp.serverSeq };
    });
  }

  /**
   * Récupération différentielle (PULL) avec filtrage d'écho
   */
  async processPull(userId: string, query: SyncPullQueryDto): Promise<SyncPullResponseDto> {
    const limit = Math.min(parseInt(query.limit ?? '50', 10), 100);
    const cursor = query.cursor ? BigInt(query.cursor) : BigInt(0);

    // Récupérer les opérations créées après le curseur, excluant celles émises par le terminal demandeur
    const operations = await this.prisma.syncOperation.findMany({
      where: {
        userId,
        serverSeq: { gt: cursor },
        ...(query.deviceId ? { deviceId: { not: query.deviceId } } : {}),
      },
      orderBy: { serverSeq: 'asc' },
      take: limit + 1,
    });

    const hasMore = operations.length > limit;
    const items = hasMore ? operations.slice(0, limit) : operations;

    let changes: SyncChangeItemDto[] = items.map((op) => ({
      serverSeq: op.serverSeq.toString(),
      entity: op.entity.toLowerCase(),
      entityId: op.entityId,
      operation: op.operation,
      data: op.payload as Record<string, any>,
      serverTimestamp: op.serverTimestamp,
    }));

    // Lors du premier PULL (cursor === 0), injecter l'état complet initial de l'utilisateur (Snapshot complet)
    if (cursor === BigInt(0)) {
      const [
        systemAndUserCategories,
        accounts,
        transactions,
        budgets,
        recurrences,
        taskLists,
        tasks,
        persons,
        debts,
        calendarEvents,
        eventCategories,
        goals,
        goalMilestones,
        goalProgressLogs,
      ] = await Promise.all([
        this.prisma.category.findMany({
          where: { OR: [{ userId }, { isSystem: true }], deletedAt: null },
        }),
        this.prisma.account.findMany({
          where: { userId, deletedAt: null },
        }),
        this.prisma.transaction.findMany({
          where: { userId, deletedAt: null },
        }),
        this.prisma.budget.findMany({
          where: { userId, deletedAt: null },
        }),
        this.prisma.recurrence.findMany({
          where: { userId, deletedAt: null },
        }),
        this.prisma.taskList.findMany({
          where: { userId, deletedAt: null },
        }),
        this.prisma.task.findMany({
          where: { userId, deletedAt: null },
          include: { subtasks: true, reminders: true },
        }),
        this.prisma.person.findMany({
          where: { userId, deletedAt: null },
        }),
        this.prisma.debt.findMany({
          where: { userId, deletedAt: null },
          include: { payments: { where: { deletedAt: null } } },
        }),
        this.prisma.calendarEvent.findMany({
          where: { userId, deletedAt: null },
        }),
        this.prisma.eventCategory.findMany({
          where: { userId, deletedAt: null },
        }),
        this.prisma.goal.findMany({
          where: { userId, deletedAt: null },
        }),
        this.prisma.goalMilestone.findMany({
          where: { userId, deletedAt: null },
        }),
        this.prisma.goalProgressLog.findMany({
          where: { userId },
          orderBy: { loggedAt: 'desc' },
          take: 250,
        }),
      ]);

      const snapshotChanges: SyncChangeItemDto[] = [];

      // 1. Categories
      for (const cat of systemAndUserCategories) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'category',
          entityId: cat.id,
          operation: 'CREATE',
          data: {
            id: cat.id,
            user_id: cat.userId ?? 'system',
            name: cat.name,
            type: cat.type,
            icon: cat.icon,
            color: cat.color,
            is_system: cat.isSystem ? 1 : 0,
            parent_id: cat.parentId,
            status: cat.status,
            version: cat.version,
            created_at: cat.createdAt.toISOString(),
            updated_at: cat.updatedAt.toISOString(),
          },
          serverTimestamp: cat.createdAt,
        });
      }

      // 2. Accounts
      for (const acc of accounts) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'account',
          entityId: acc.id,
          operation: 'CREATE',
          data: {
            id: acc.id,
            user_id: acc.userId,
            name: acc.name,
            type: acc.type,
            currency: acc.currency,
            initial_balance: Number(acc.initialBalance),
            status: acc.status,
            version: acc.version,
            created_at: acc.createdAt.toISOString(),
            updated_at: acc.updatedAt.toISOString(),
          },
          serverTimestamp: acc.createdAt,
        });
      }

      // 3. Transactions
      for (const tx of transactions) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'transaction',
          entityId: tx.id,
          operation: 'CREATE',
          data: {
            id: tx.id,
            user_id: tx.userId,
            account_id: tx.accountId,
            destination_account_id: tx.destinationAccountId,
            category_id: tx.categoryId,
            type: tx.type,
            amount: Number(tx.amount),
            currency: tx.currency,
            transaction_date: tx.transactionDate.toISOString(),
            description: tx.description,
            note: tx.note,
            status: tx.status,
            version: tx.version,
            created_at: tx.createdAt.toISOString(),
            updated_at: tx.updatedAt.toISOString(),
          },
          serverTimestamp: tx.createdAt,
        });
      }

      // 4. Budgets
      for (const b of budgets) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'budget',
          entityId: b.id,
          operation: 'CREATE',
          data: {
            id: b.id,
            user_id: b.userId,
            category_id: b.categoryId,
            amount: Number(b.amount),
            currency: b.currency,
            period_type: b.periodType,
            start_date: b.startDate.toISOString(),
            end_date: b.endDate.toISOString(),
            alert_threshold: b.alertThreshold,
            status: b.status,
            version: b.version,
            created_at: b.createdAt.toISOString(),
            updated_at: b.updatedAt.toISOString(),
          },
          serverTimestamp: b.createdAt,
        });
      }

      // 5. Recurrences
      for (const r of recurrences) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'recurrence',
          entityId: r.id,
          operation: 'CREATE',
          data: {
            id: r.id,
            user_id: r.userId,
            account_id: r.accountId,
            category_id: r.categoryId,
            type: r.type,
            amount: Number(r.amount),
            currency: r.currency,
            frequency: r.frequency,
            start_date: r.startDate.toISOString(),
            next_occurrence: r.nextOccurrence.toISOString(),
            end_date: r.endDate ? r.endDate.toISOString() : null,
            description: r.description,
            status: r.status,
            version: r.version,
            created_at: r.createdAt.toISOString(),
            updated_at: r.updatedAt.toISOString(),
          },
          serverTimestamp: r.createdAt,
        });
      }

      // 6. Task Lists
      for (const tl of taskLists) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'task_list',
          entityId: tl.id,
          operation: 'CREATE',
          data: {
            id: tl.id,
            user_id: tl.userId,
            name: tl.name,
            icon: tl.icon,
            color: tl.color,
            position: tl.position,
            created_at: tl.createdAt.toISOString(),
            updated_at: tl.updatedAt.toISOString(),
          },
          serverTimestamp: tl.createdAt,
        });
      }

      // 7. Tasks, Subtasks, Reminders
      for (const t of tasks) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'task',
          entityId: t.id,
          operation: 'CREATE',
          data: {
            id: t.id,
            user_id: t.userId,
            list_id: t.listId,
            title: t.title,
            description: t.description,
            priority: t.priority,
            status: t.status,
            due_date: t.dueDate ? t.dueDate.toISOString() : null,
            due_time: t.dueTime,
            recurrence_rule_id: t.recurrenceRuleId,
            completed_at: t.completedAt ? t.completedAt.toISOString() : null,
            version: t.version,
            created_at: t.createdAt.toISOString(),
            updated_at: t.updatedAt.toISOString(),
          },
          serverTimestamp: t.createdAt,
        });

        for (const sub of t.subtasks) {
          snapshotChanges.push({
            serverSeq: '0',
            entity: 'task_subtask',
            entityId: sub.id,
            operation: 'CREATE',
            data: {
              id: sub.id,
              task_id: sub.taskId,
              title: sub.title,
              is_completed: sub.isCompleted ? 1 : 0,
              position: sub.position,
              created_at: sub.createdAt.toISOString(),
              updated_at: sub.updatedAt.toISOString(),
            },
            serverTimestamp: sub.createdAt,
          });
        }

        for (const rem of t.reminders) {
          snapshotChanges.push({
            serverSeq: '0',
            entity: 'task_reminder',
            entityId: rem.id,
            operation: 'CREATE',
            data: {
              id: rem.id,
              task_id: rem.taskId,
              reminder_at: rem.reminderAt.toISOString(),
              is_triggered: rem.isTriggered ? 1 : 0,
              created_at: rem.createdAt.toISOString(),
              updated_at: rem.updatedAt.toISOString(),
            },
            serverTimestamp: rem.createdAt,
          });
        }
      }

      // 8. Persons (Contacts)
      for (const p of persons) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'person',
          entityId: p.id,
          operation: 'CREATE',
          data: {
            id: p.id,
            user_id: p.userId,
            name: p.name,
            phone: p.phone,
            email: p.email,
            avatar_color: p.avatarColor,
            notes: p.notes,
            version: p.version,
            created_at: p.createdAt.toISOString(),
            updated_at: p.updatedAt.toISOString(),
          },
          serverTimestamp: p.createdAt,
        });
      }

      // 9. Debts & Payments
      for (const d of debts) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'debt',
          entityId: d.id,
          operation: 'CREATE',
          data: {
            id: d.id,
            user_id: d.userId,
            person_id: d.personId,
            type: d.type,
            total_amount: Number(d.totalAmount),
            currency: d.currency,
            due_date: d.dueDate ? d.dueDate.toISOString() : null,
            description: d.description,
            status: d.status,
            version: d.version,
            created_at: d.createdAt.toISOString(),
            updated_at: d.updatedAt.toISOString(),
          },
          serverTimestamp: d.createdAt,
        });

        for (const p of d.payments) {
          snapshotChanges.push({
            serverSeq: '0',
            entity: 'debt_payment',
            entityId: p.id,
            operation: 'CREATE',
            data: {
              id: p.id,
              debt_id: p.debtId,
              amount: Number(p.amount),
              currency: p.currency,
              payment_date: p.paymentDate.toISOString(),
              note: p.note,
              far_transaction_id: p.farTransactionId,
              far_account_id: p.farAccountId,
              version: p.version,
              created_at: p.createdAt.toISOString(),
              updated_at: p.updatedAt.toISOString(),
            },
            serverTimestamp: p.createdAt,
          });
        }
      }

      // 10. Event Categories (Agenda) — pulled BEFORE calendar_events
      for (const ec of eventCategories) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'event_category',
          entityId: ec.id,
          operation: 'CREATE',
          data: {
            id: ec.id,
            user_id: ec.userId,
            name: ec.name,
            icon: ec.icon,
            color: ec.color,
            is_default: ec.isDefault ? 1 : 0,
            version: ec.version,
            created_at: ec.createdAt.toISOString(),
            updated_at: ec.updatedAt.toISOString(),
          },
          serverTimestamp: ec.createdAt,
        });
      }

      // 11. Calendar Events (Agenda)
      for (const ev of calendarEvents) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'calendar_event',
          entityId: ev.id,
          operation: 'CREATE',
          data: {
            id: ev.id,
            user_id: ev.userId,
            title: ev.title,
            description: ev.description,
            location: ev.location,
            start_at: ev.startAt.toISOString(),
            end_at: ev.endAt.toISOString(),
            is_all_day: ev.isAllDay ? 1 : 0,
            category: ev.category,
            color: ev.color,
            reminder_minutes_before: ev.reminderMinutesBefore,
            recurrence_frequency: ev.recurrenceFrequency,
            recurrence_end_date: ev.recurrenceEndDate
              ? ev.recurrenceEndDate.toISOString()
              : null,
            version: ev.version,
            created_at: ev.createdAt.toISOString(),
            updated_at: ev.updatedAt.toISOString(),
          },
          serverTimestamp: ev.createdAt,
        });
      }

      // 12. Goals, Milestones & Progress Logs
      for (const g of goals) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'goal',
          entityId: g.id,
          operation: 'CREATE',
          data: {
            id: g.id,
            user_id: g.userId,
            title: g.title,
            description: g.description,
            category: g.category,
            tracking_mode: g.trackingMode,
            horizon: g.horizon,
            finance_rule: g.financeRule,
            start_date: g.startDate.toISOString(),
            target_date: g.targetDate.toISOString(),
            target_value: Number(g.targetValue),
            unit: g.unit,
            currency: g.currency,
            color: g.color,
            icon: g.icon,
            linked_account_id: g.linkedAccountId,
            linked_category_id: g.linkedCategoryId,
            linked_debt_id: g.linkedDebtId,
            linked_task_list_id: g.linkedTaskListId,
            linked_event_category_id: g.linkedEventCategoryId,
            status: g.status,
            version: g.version,
            archived_at: g.archivedAt?.toISOString() ?? null,
            created_at: g.createdAt.toISOString(),
            updated_at: g.updatedAt.toISOString(),
          },
          serverTimestamp: g.createdAt,
        });
      }

      for (const m of goalMilestones) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'goal_milestone',
          entityId: m.id,
          operation: 'CREATE',
          data: {
            id: m.id,
            goal_id: m.goalId,
            user_id: m.userId,
            title: m.title,
            weight: m.weight,
            due_date: m.dueDate?.toISOString() ?? null,
            linked_task_id: m.linkedTaskId,
            is_completed: m.isCompleted ? 1 : 0,
            completed_at: m.completedAt?.toISOString() ?? null,
            position: m.position,
            version: m.version,
            created_at: m.createdAt.toISOString(),
            updated_at: m.updatedAt.toISOString(),
          },
          serverTimestamp: m.createdAt,
        });
      }

      for (const l of goalProgressLogs) {
        snapshotChanges.push({
          serverSeq: '0',
          entity: 'goal_progress_log',
          entityId: l.id,
          operation: 'CREATE',
          data: {
            id: l.id,
            goal_id: l.goalId,
            user_id: l.userId,
            log_type: l.logType,
            delta_value: Number(l.deltaValue),
            computed_total: Number(l.computedTotal),
            target_value_snapshot:
              l.targetValueSnapshot !== null
                ? Number(l.targetValueSnapshot)
                : null,
            percentage_snapshot: l.percentageSnapshot,
            source_entity: l.sourceEntity,
            source_entity_id: l.sourceEntityId,
            source_fingerprint: l.sourceFingerprint,
            period_key: l.periodKey,
            note: l.note,
            metadata: l.metadata,
            idempotency_key: l.idempotencyKey,
            logged_at: l.loggedAt.toISOString(),
            created_at: l.createdAt.toISOString(),
          },
          serverTimestamp: l.createdAt,
        });
      }

      changes = [...snapshotChanges, ...changes];
    }

    // Calculer le curseur suivant
    let nextCursor = query.cursor;
    if (items.length > 0) {
      nextCursor = items[items.length - 1].serverSeq.toString();
    } else if (cursor === BigInt(0)) {
      const latestOp = await this.prisma.syncOperation.findFirst({
        where: { userId },
        orderBy: { serverSeq: 'desc' },
      });
      nextCursor = latestOp ? latestOp.serverSeq.toString() : '0';
    }

    // Mettre à jour le curseur de l'appareil demandeur
    if (query.deviceId && nextCursor) {
      await this.prisma.device.updateMany({
        where: { id: query.deviceId, userId },
        data: {
          lastSyncCursor: BigInt(nextCursor),
          lastSyncAt: new Date(),
        },
      });
    }

    return {
      changes,
      nextCursor,
      hasMore,
    };
  }
}

