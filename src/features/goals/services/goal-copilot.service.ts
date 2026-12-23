import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service';
import { CopilotAnalysisResult, SimulateCopilotDto } from '../dto/goals.dto';

export interface CopilotTxRecord {
  id: string;
  type: 'EXPENSE' | 'INCOME' | 'TRANSFER';
  amount: bigint | number;
  transactionDate: Date;
  status: string;
  deletedAt: Date | null;
}

export interface CopilotDebtRecord {
  id: string;
  type: 'LENT' | 'BORROWED';
  totalAmount: bigint | number;
  status: string;
  dueDate: Date | null;
  deletedAt: Date | null;
  payments: Array<{
    id: string;
    amount: bigint | number;
    farTransactionId: string | null;
    deletedAt: Date | null;
  }>;
}

/**
 * Copilote des Objectifs :
 * Calcule une capacité d'épargne fiable à partir des vraies données utilisateur en :
 * 1. Excluant strictement les transferts internes (type === 'TRANSFER')
 * 2. Excluant des dépenses courantes les transactions déjà liées à un DebtPayment (`farTransactionId`)
 *    afin de ne JAMAIS compter deux fois un remboursement de dette
 * 3. Détectant les revenus irréguliers (CV > 0.25) pour basculer automatiquement sur la médiane mensuelle
 *    au lieu d'une moyenne gonflée par une prime ponctuelle
 */
@Injectable()
export class GoalCopilotService {
  constructor(private readonly prisma: PrismaService) {}

  async simulateForUser(
    userId: string,
    dto: SimulateCopilotDto,
    asOfDate: Date = new Date(),
  ): Promise<CopilotAnalysisResult> {
    const lookbackMonths = Math.min(12, Math.max(1, dto.lookbackMonths ?? 6));
    const lookbackStart = new Date(
      asOfDate.getFullYear(),
      asOfDate.getMonth() - lookbackMonths,
      1,
    );

    const [transactions, debts] = await Promise.all([
      this.prisma.transaction.findMany({
        where: {
          userId,
          deletedAt: null,
          transactionDate: { gte: lookbackStart, lte: asOfDate },
        },
        select: {
          id: true,
          type: true,
          amount: true,
          transactionDate: true,
          status: true,
          deletedAt: true,
        },
      }),
      this.prisma.debt.findMany({
        where: {
          userId,
          deletedAt: null,
          type: 'BORROWED',
          status: 'ACTIVE',
        },
        select: {
          id: true,
          type: true,
          totalAmount: true,
          status: true,
          dueDate: true,
          deletedAt: true,
          payments: {
            where: { deletedAt: null },
            select: {
              id: true,
              amount: true,
              farTransactionId: true,
              deletedAt: true,
            },
          },
        },
      }),
    ]);

    return this.analyzePure({
      dto,
      transactions,
      debts,
      lookbackMonths,
      asOfDate,
    });
  }

  /**
   * Calcul pur & déterministe de la capacité financière du Copilote (testable unitairement).
   */
  analyzePure(params: {
    dto: SimulateCopilotDto;
    transactions: CopilotTxRecord[];
    debts: CopilotDebtRecord[];
    lookbackMonths: number;
    asOfDate?: Date;
  }): CopilotAnalysisResult {
    const asOfDate = params.asOfDate ?? new Date();
    const { dto, transactions, debts, lookbackMonths } = params;

    // 1. Collecter tous les farTransactionId liés à des remboursements de dettes pour éviter tout double comptage
    const linkedDebtTxIds = new Set<string>();
    let remainingDebtTotal = 0;
    let estimatedMonthlyDebtLoad = 0;

    for (const debt of debts) {
      if (debt.deletedAt !== null || debt.status === 'CANCELLED') continue;
      if (debt.type !== 'BORROWED') continue;

      let paid = 0;
      for (const p of debt.payments) {
        if (p.deletedAt !== null) continue;
        paid += Number(p.amount);
        if (p.farTransactionId) {
          linkedDebtTxIds.add(p.farTransactionId);
        }
      }

      const remaining = Math.max(0, Number(debt.totalAmount) - paid);
      if (remaining > 0) {
        remainingDebtTotal += remaining;
        const monthsUntilDue = debt.dueDate
          ? Math.max(
              1,
              Math.ceil(
                (debt.dueDate.getTime() - asOfDate.getTime()) /
                  (30.4375 * 86_400_000),
              ),
            )
          : 12;
        estimatedMonthlyDebtLoad += Math.ceil(remaining / monthsUntilDue);
      }
    }

    // 2. Agréger revenus & dépenses ordinaires par mois (en excluant TRANSFER & linkedDebtTxIds)
    const monthlyIncomeMap = new Map<string, number>();
    const monthlyExpenseMap = new Map<string, number>();
    let excludedTransferVolume = 0;
    let excludedLinkedDebtTxCount = 0;

    for (const tx of transactions) {
      if (tx.deletedAt !== null) continue;
      if (tx.status && tx.status.toUpperCase() !== 'COMPLETED') continue;

      const amount = Number(tx.amount);
      if (!Number.isFinite(amount) || amount <= 0) continue;

      if (tx.type === 'TRANSFER') {
        excludedTransferVolume += amount;
        continue;
      }

      const d = new Date(tx.transactionDate);
      const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;

      if (tx.type === 'INCOME') {
        monthlyIncomeMap.set(
          monthKey,
          (monthlyIncomeMap.get(monthKey) ?? 0) + amount,
        );
      } else if (tx.type === 'EXPENSE') {
        if (linkedDebtTxIds.has(tx.id)) {
          excludedLinkedDebtTxCount++;
          continue; // Déjà pris en compte dans estimatedMonthlyDebtLoad
        }
        monthlyExpenseMap.set(
          monthKey,
          (monthlyExpenseMap.get(monthKey) ?? 0) + amount,
        );
      }
    }

    const activeMonthKeys = Array.from(
      new Set([...monthlyIncomeMap.keys(), ...monthlyExpenseMap.keys()]),
    ).sort();
    const observedMonths = Math.max(1, activeMonthKeys.length);

    const incomeSeries = activeMonthKeys.map(
      (k) => monthlyIncomeMap.get(k) ?? 0,
    );
    const expenseSeries = activeMonthKeys.map(
      (k) => monthlyExpenseMap.get(k) ?? 0,
    );

    const monthlyIncomeMean = Math.round(this.mean(incomeSeries));
    const monthlyIncomeMedian = Math.round(this.median(incomeSeries));
    const incomeStdDev = this.stdDev(incomeSeries, monthlyIncomeMean);
    const incomeVolatilityCv =
      monthlyIncomeMean > 0
        ? Number((incomeStdDev / monthlyIncomeMean).toFixed(2))
        : 0;

    // Revenus jugés irréguliers si CV > 0.25 sur au moins 2 mois observés
    const isIncomeIrregular = observedMonths >= 2 && incomeVolatilityCv > 0.25;

    // Base prudente : médiane si revenus irréguliers (et <= moyenne), sinon moyenne
    const baselineMonthlyIncome = isIncomeIrregular
      ? Math.min(monthlyIncomeMean, monthlyIncomeMedian)
      : monthlyIncomeMean;

    const monthlyOrdinaryExpense = Math.round(this.mean(expenseSeries));

    const monthlySavingsCapacity = Math.max(
      0,
      baselineMonthlyIncome - monthlyOrdinaryExpense - estimatedMonthlyDebtLoad,
    );

    // 3. Évaluer la faisabilité de la cible
    const start = new Date(dto.startDate);
    const target = new Date(dto.targetDate);
    const durationMs = Math.max(86_400_000, target.getTime() - start.getTime());
    const monthsRemaining = Math.max(
      1,
      Math.ceil(durationMs / (30.4375 * 86_400_000)),
    );
    const requiredMonthlyEffort = Math.ceil(dto.targetValue / monthsRemaining);

    let feasibility: CopilotAnalysisResult['feasibility'];
    if (monthlySavingsCapacity <= 0) {
      feasibility = 'UNREALISTIC';
    } else if (requiredMonthlyEffort <= monthlySavingsCapacity * 0.65) {
      feasibility = 'COMFORTABLE';
    } else if (requiredMonthlyEffort <= monthlySavingsCapacity) {
      feasibility = 'REALISTIC';
    } else if (requiredMonthlyEffort <= monthlySavingsCapacity * 1.35) {
      feasibility = 'STRETCHED';
    } else {
      feasibility = 'UNREALISTIC';
    }

    const recommendedMonthlyAmount =
      monthlySavingsCapacity > 0
        ? Math.min(requiredMonthlyEffort, Math.round(monthlySavingsCapacity * 0.85))
        : requiredMonthlyEffort;

    const suggestedMonthsToReach =
      recommendedMonthlyAmount > 0 && monthlySavingsCapacity > 0
        ? Math.ceil(dto.targetValue / recommendedMonthlyAmount)
        : null;

    // 4. Construire les alertes & recommandations concrètes
    const warnings: string[] = [];
    const recommendations: string[] = [];

    if (activeMonthKeys.length === 0) {
      warnings.push(
        'Historique financier insuffisant : enregistrez vos revenus et dépenses pour affiner les projections du Copilote.',
      );
    }

    if (isIncomeIrregular) {
      warnings.push(
        `Revenus irréguliers détectés (volatilité ${Math.round(incomeVolatilityCv * 100)}%) : le calcul s'appuie prudemment sur votre médiane mensuelle (${monthlyIncomeMedian}) plutôt que la moyenne (${monthlyIncomeMean}).`,
      );
      recommendations.push(
        'Mettez en place une règle d\'épargne en pourcentage (ex. 15% à 20% de chaque encaissement) plutôt qu\'un montant fixe.',
      );
    }

    if (remainingDebtTotal > 0) {
      recommendations.push(
        `Charge de dettes intégrée (${estimatedMonthlyDebtLoad}/mois estimés sur ${remainingDebtTotal} restants) sans double comptage avec vos dépenses.`,
      );
    }

    if (feasibility === 'COMFORTABLE' || feasibility === 'REALISTIC') {
      recommendations.push(
        `Objectif réaliste : un effort de ${requiredMonthlyEffort}/mois reste compatible avec votre capacité disponible (${monthlySavingsCapacity}/mois).`,
      );
    } else if (monthlySavingsCapacity > 0) {
      const gap = requiredMonthlyEffort - monthlySavingsCapacity;
      recommendations.push(
        `Écart de ${gap}/mois par rapport à votre capacité actuelle. Vous pouvez soit allonger l'horizon à ${suggestedMonthsToReach} mois (${recommendedMonthlyAmount}/mois), soit réduire vos dépenses courantes.`,
      );
    } else {
      recommendations.push(
        'Votre capacité d\'épargne nette est actuellement nulle : commencez par stabiliser vos budgets mensuels ou réduire vos dettes prioritaires.',
      );
    }

    return {
      lookbackMonths,
      monthlyIncomeMean,
      monthlyIncomeMedian,
      incomeVolatilityCv,
      isIncomeIrregular,
      baselineMonthlyIncome,
      monthlyOrdinaryExpense,
      excludedTransferVolume: Math.round(excludedTransferVolume),
      excludedLinkedDebtTxCount,
      remainingDebtTotal: Math.round(remainingDebtTotal),
      estimatedMonthlyDebtLoad: Math.round(estimatedMonthlyDebtLoad),
      monthlySavingsCapacity: Math.round(monthlySavingsCapacity),
      targetValue: Math.round(dto.targetValue),
      monthsRemaining,
      requiredMonthlyEffort,
      feasibility,
      recommendedMonthlyAmount,
      suggestedMonthsToReach,
      warnings,
      recommendations,
    };
  }

  private mean(values: number[]): number {
    if (values.length === 0) return 0;
    return values.reduce((a, b) => a + b, 0) / values.length;
  }

  private median(values: number[]): number {
    if (values.length === 0) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 0
      ? (sorted[mid - 1] + sorted[mid]) / 2
      : sorted[mid];
  }

  private stdDev(values: number[], avg: number): number {
    if (values.length < 2) return 0;
    const variance =
      values.reduce((acc, v) => acc + Math.pow(v - avg, 2), 0) / values.length;
    return Math.sqrt(variance);
  }
}
