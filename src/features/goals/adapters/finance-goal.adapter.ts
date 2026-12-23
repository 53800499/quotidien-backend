import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { Goal, GoalFinanceRule, Transaction } from '@prisma/client';
import { AdapterProgressResult } from '../dto/goals.dto';

export type FinanceTxInput = Pick<
  Transaction,
  | 'id'
  | 'accountId'
  | 'destinationAccountId'
  | 'categoryId'
  | 'type'
  | 'amount'
  | 'transactionDate'
  | 'status'
  | 'deletedAt'
>;

/**
 * Adaptateur Finance déterministe & anti-doublon.
 * Calcule la progression exclusivement depuis les transactions réelles (status = COMPLETED, deletedAt = null).
 * - Déduplication stricte par transaction.id
 * - Exclusion des auto-transferts (accountId === destinationAccountId)
 * - Les transferts internes ne sont jamais comptés comme revenus ou dépenses
 */
@Injectable()
export class FinanceGoalAdapter {
  evaluate(goal: Goal, transactions: FinanceTxInput[]): AdapterProgressResult {
    const rule = goal.financeRule ?? GoalFinanceRule.NET_SAVINGS;
    const seenIds = new Set<string>();
    const contributing: Array<{ id: string; delta: number }> = [];

    let total = 0;

    for (const tx of transactions) {
      if (tx.deletedAt !== null) continue;
      if (tx.status && tx.status.toUpperCase() !== 'COMPLETED') continue;
      if (seenIds.has(tx.id)) continue;

      const txDate = new Date(tx.transactionDate);
      if (txDate < goal.startDate || txDate > goal.targetDate) continue;

      const amount = Number(tx.amount);
      if (!Number.isFinite(amount) || amount <= 0) continue;

      let delta = 0;

      if (rule === GoalFinanceRule.NET_SAVINGS) {
        if (goal.linkedAccountId) {
          const isSelfTransfer =
            tx.type === 'TRANSFER' &&
            tx.accountId === goal.linkedAccountId &&
            tx.destinationAccountId === goal.linkedAccountId;
          if (isSelfTransfer) continue;

          if (tx.type === 'INCOME' && tx.accountId === goal.linkedAccountId) {
            delta = amount;
          } else if (
            tx.type === 'TRANSFER' &&
            tx.destinationAccountId === goal.linkedAccountId
          ) {
            delta = amount;
          } else if (
            tx.type === 'EXPENSE' &&
            tx.accountId === goal.linkedAccountId
          ) {
            delta = -amount;
          } else if (
            tx.type === 'TRANSFER' &&
            tx.accountId === goal.linkedAccountId
          ) {
            delta = -amount;
          }
        } else if (goal.linkedCategoryId) {
          if (tx.categoryId !== goal.linkedCategoryId) continue;
          if (tx.type === 'INCOME') delta = amount;
          else if (tx.type === 'EXPENSE') delta = -amount;
        } else {
          // Épargne nette globale sur la période (revenus - dépenses, transferts internes exclus)
          if (tx.type === 'INCOME') delta = amount;
          else if (tx.type === 'EXPENSE') delta = -amount;
        }
      } else if (rule === GoalFinanceRule.INCOME_TARGET) {
        if (tx.type !== 'INCOME') continue;
        if (goal.linkedAccountId && tx.accountId !== goal.linkedAccountId) {
          continue;
        }
        if (goal.linkedCategoryId && tx.categoryId !== goal.linkedCategoryId) {
          continue;
        }
        delta = amount;
      } else if (rule === GoalFinanceRule.EXPENSE_CAP) {
        if (tx.type !== 'EXPENSE') continue;
        if (goal.linkedAccountId && tx.accountId !== goal.linkedAccountId) {
          continue;
        }
        if (goal.linkedCategoryId && tx.categoryId !== goal.linkedCategoryId) {
          continue;
        }
        delta = amount;
      }

      if (delta !== 0) {
        seenIds.add(tx.id);
        total += delta;
        contributing.push({ id: tx.id, delta });
      }
    }

    const currentValue = Math.max(0, Math.round(total));
    const fingerprint = this.buildFingerprint(contributing);

    return {
      currentValue,
      effectiveTargetValue: Number(goal.targetValue),
      isVerified: true,
      contributingCount: contributing.length,
      sourceFingerprint: fingerprint,
      details: {
        rule,
        rawNetTotal: Math.round(total),
        linkedAccountId: goal.linkedAccountId,
        linkedCategoryId: goal.linkedCategoryId,
      },
    };
  }

  private buildFingerprint(
    contributing: Array<{ id: string; delta: number }>,
  ): string {
    const canonical = [...contributing]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((c) => `${c.id}:${c.delta}`)
      .join('|');
    return createHash('sha256').update(canonical).digest('hex').slice(0, 24);
  }
}
