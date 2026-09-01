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

    // Lors du premier PULL (cursor === 0), injecter toutes les catégories système
    if (cursor === BigInt(0)) {
      const systemCategories = await this.prisma.category.findMany({
        where: { isSystem: true, deletedAt: null },
      });

      const systemChanges: SyncChangeItemDto[] = systemCategories.map((cat) => ({
        serverSeq: '0',
        entity: 'category',
        entityId: cat.id,
        operation: 'CREATE',
        data: {
          id: cat.id,
          user_id: 'system',
          name: cat.name,
          type: cat.type,
          icon: cat.icon,
          color: cat.color,
          is_system: 1,
          parent_id: cat.parentId,
          status: cat.status,
          version: cat.version,
          created_at: cat.createdAt.toISOString(),
          updated_at: cat.updatedAt.toISOString(),
        },
        serverTimestamp: cat.createdAt,
      }));

      changes = [...systemChanges, ...changes];
    }

    const nextCursor = items.length > 0 ? items[items.length - 1].serverSeq.toString() : query.cursor;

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
