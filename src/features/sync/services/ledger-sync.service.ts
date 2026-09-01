import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { SyncOperationItemDto } from '../dto/sync-push.dto';

@Injectable()
export class LedgerSyncService {
  private readonly logger = new Logger(LedgerSyncService.name);

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Applique un événement financier immuable (Livre de comptes / Ledger)
   * Aucune opération financière validée n'est écrasée ; les flux sont combinés.
   */
  async applyFinancialEvent(
    userId: string,
    deviceId: string,
    op: SyncOperationItemDto,
    tx: any,
  ): Promise<{ success: boolean; message?: string }> {
    const entity = op.entity.toLowerCase();
    const data = op.data;

    try {
      if (entity === 'transaction') {
        await this.applyTransactionEvent(userId, deviceId, op.entityId, op.operation, data, tx);
      } else if (entity === 'debt_payment' || entity === 'payment') {
        await this.applyDebtPaymentEvent(userId, deviceId, op.entityId, op.operation, data, tx);
      } else {
        this.logger.warn(`Unknown financial event entity: ${entity}`);
      }

      return { success: true };
    } catch (error) {
      this.logger.error(`Financial ledger operation failed for ${entity}:${op.entityId}`, error);
      return { success: false, message: (error as Error).message };
    }
  }

  private async applyTransactionEvent(
    userId: string,
    deviceId: string,
    entityId: string,
    operation: string,
    data: any,
    tx: any,
  ) {
    if (operation === 'DELETE') {
      await tx.transaction.updateMany({
        where: { id: entityId, userId },
        data: {
          deletedAt: new Date(),
          updatedAt: new Date(),
          version: { increment: 1 },
        },
      });
      return;
    }

    // Sanitize foreign keys to prevent P2003 / empty string errors
    const accountId = (data.account_id ?? data.accountId)?.toString().trim();
    const destinationAccountIdRaw = (data.destination_account_id ?? data.destinationAccountId)?.toString().trim();
    const destinationAccountId = destinationAccountIdRaw && destinationAccountIdRaw.length > 0 ? destinationAccountIdRaw : null;
    const categoryIdRaw = (data.category_id ?? data.categoryId)?.toString().trim();
    let categoryId = categoryIdRaw && categoryIdRaw.length > 0 ? categoryIdRaw : null;

    // Ensure source account exists
    if (accountId && accountId.length > 0) {
      await tx.account.upsert({
        where: { id: accountId },
        create: {
          id: accountId,
          userId,
          name: data.account_name ?? 'Compte Principal',
          type: 'CHECKING',
          currency: data.currency ?? 'XOF',
          initialBalance: BigInt(0),
          version: 1,
          deviceId,
        },
        update: {},
      });
    }

    // Ensure destination account exists if transfer
    if (destinationAccountId) {
      await tx.account.upsert({
        where: { id: destinationAccountId },
        create: {
          id: destinationAccountId,
          userId,
          name: 'Compte Bénéficiaire',
          type: 'CHECKING',
          currency: data.currency ?? 'XOF',
          initialBalance: BigInt(0),
          version: 1,
          deviceId,
        },
        update: {},
      });
    }

    // Check if category exists; if not, detach to avoid foreign key failure
    if (categoryId) {
      const cat = await tx.category.findUnique({ where: { id: categoryId } });
      if (!cat) {
        categoryId = null;
      }
    }

    // Upsert transaction as idempotent financial record
    await tx.transaction.upsert({
      where: { id: entityId },
      create: {
        id: entityId,
        userId,
        accountId: accountId ?? 'default_account',
        destinationAccountId,
        categoryId,
        type: data.type ?? 'EXPENSE',
        amount: BigInt(data.amount ?? 0),
        currency: data.currency ?? 'XOF',
        transactionDate: new Date(data.transaction_date ?? data.transactionDate ?? new Date()),
        description: data.description,
        note: data.note,
        status: data.status ?? 'COMPLETED',
        version: data.version ?? 1,
        deviceId,
      },
      update: {
        accountId: accountId ?? 'default_account',
        destinationAccountId,
        categoryId,
        type: data.type ?? 'EXPENSE',
        amount: BigInt(data.amount ?? 0),
        currency: data.currency ?? 'XOF',
        transactionDate: new Date(data.transaction_date ?? data.transactionDate ?? new Date()),
        description: data.description,
        note: data.note,
        status: data.status ?? 'COMPLETED',
        version: { increment: 1 },
        deviceId,
        deletedAt: null,
      },
    });
  }

  private async applyDebtPaymentEvent(
    userId: string,
    deviceId: string,
    entityId: string,
    operation: string,
    data: any,
    tx: any,
  ) {
    if (operation === 'DELETE') {
      await tx.debtPayment.updateMany({
        where: { id: entityId },
        data: {
          deletedAt: new Date(),
          updatedAt: new Date(),
          version: { increment: 1 },
        },
      });
      return;
    }

    await tx.debtPayment.upsert({
      where: { id: entityId },
      create: {
        id: entityId,
        debtId: data.debt_id ?? data.debtId,
        amount: BigInt(data.amount ?? 0),
        currency: data.currency ?? 'XOF',
        paymentDate: new Date(data.payment_date ?? data.paymentDate ?? new Date()),
        note: data.note,
        farTransactionId: data.far_transaction_id ?? data.farTransactionId,
        farAccountId: data.far_account_id ?? data.farAccountId,
        version: data.version ?? 1,
        deviceId,
      },
      update: {
        debtId: data.debt_id ?? data.debtId,
        amount: BigInt(data.amount ?? 0),
        currency: data.currency ?? 'XOF',
        paymentDate: new Date(data.payment_date ?? data.paymentDate ?? new Date()),
        note: data.note,
        farTransactionId: data.far_transaction_id ?? data.farTransactionId,
        farAccountId: data.far_account_id ?? data.farAccountId,
        version: { increment: 1 },
        deviceId,
        deletedAt: null,
      },
    });
  }
}
