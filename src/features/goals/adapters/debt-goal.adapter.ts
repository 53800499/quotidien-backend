import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { Debt, DebtPayment, Goal } from '@prisma/client';
import { AdapterProgressResult } from '../dto/goals.dto';

export type DebtWithPaymentsInput = Pick<
  Debt,
  'id' | 'type' | 'totalAmount' | 'status' | 'deletedAt'
> & {
  payments: Array<
    Pick<DebtPayment, 'id' | 'amount' | 'paymentDate' | 'deletedAt'>
  >;
};

/**
 * Adaptateur Désendettement déterministe & anti-doublon.
 * Calcule la progression exclusivement depuis les remboursements confirmés (`debt_payments`),
 * sans jamais relire `transactions` (empêche tout double comptage avec `farTransactionId`).
 */
@Injectable()
export class DebtGoalAdapter {
  evaluate(goal: Goal, debts: DebtWithPaymentsInput[]): AdapterProgressResult {
    const relevantDebts = debts.filter((d) => {
      if (d.deletedAt !== null) return false;
      if (d.status === 'CANCELLED') return false;
      if (d.type !== 'BORROWED') return false;
      if (goal.linkedDebtId && d.id !== goal.linkedDebtId) return false;
      return true;
    });

    const seenPaymentIds = new Set<string>();
    const contributing: Array<{ id: string; amount: number }> = [];

    let totalDebtPrincipal = 0;
    let totalPaidInPeriod = 0;
    let totalPaidAllTime = 0;

    for (const debt of relevantDebts) {
      totalDebtPrincipal += Number(debt.totalAmount);

      for (const payment of debt.payments) {
        if (payment.deletedAt !== null) continue;
        if (seenPaymentIds.has(payment.id)) continue;

        const amount = Number(payment.amount);
        if (!Number.isFinite(amount) || amount <= 0) continue;

        seenPaymentIds.add(payment.id);
        totalPaidAllTime += amount;

        const pDate = new Date(payment.paymentDate);
        if (pDate >= goal.startDate && pDate <= goal.targetDate) {
          totalPaidInPeriod += amount;
          contributing.push({ id: payment.id, amount });
        }
      }
    }

    const remainingCapital = Math.max(0, totalDebtPrincipal - totalPaidAllTime);
    const effectiveTarget =
      Number(goal.targetValue) > 0
        ? Number(goal.targetValue)
        : Math.max(1, totalDebtPrincipal);

    const canonical = [...contributing]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((c) => `${c.id}:${c.amount}`)
      .join('|');
    const sourceFingerprint = createHash('sha256')
      .update(canonical)
      .digest('hex')
      .slice(0, 24);

    return {
      currentValue: Math.round(totalPaidInPeriod),
      effectiveTargetValue: effectiveTarget,
      isVerified: true,
      contributingCount: contributing.length,
      sourceFingerprint,
      details: {
        debtsTrackedCount: relevantDebts.length,
        totalDebtPrincipal: Math.round(totalDebtPrincipal),
        totalPaidAllTime: Math.round(totalPaidAllTime),
        remainingCapital: Math.round(remainingCapital),
      },
    };
  }
}
