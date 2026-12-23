import { Injectable } from '@nestjs/common';

export enum EntitySyncCategory {
  FINANCIAL_LEDGER_EVENT,
  GOAL_PROGRESS_EVENT,
  MUTABLE_METADATA,
}

@Injectable()
export class ConflictResolverService {
  private readonly financialEntities = new Set([
    'transaction',
    'debt_payment',
    'payment',
    'transfer',
  ]);

  private readonly goalEventEntities = new Set([
    'goal_progress_log',
  ]);

  /**
   * Catégorise l'entité pour appliquer la bonne stratégie de synchronisation :
   * - FINANCIAL_LEDGER_EVENT : écritures comptables immuables (LedgerSyncService)
   * - GOAL_PROGRESS_EVENT : check-ins, occurrences d'habitudes, snapshots & révisions de cible (append-only, hors grand livre financier)
   * - MUTABLE_METADATA : entités modifiables en Last-Write-Wins (goal, goal_milestone, tâches, catégories, etc.)
   */
  getEntityCategory(entity: string): EntitySyncCategory {
    const key = entity.toLowerCase();
    if (this.financialEntities.has(key)) {
      return EntitySyncCategory.FINANCIAL_LEDGER_EVENT;
    }
    if (this.goalEventEntities.has(key)) {
      return EntitySyncCategory.GOAL_PROGRESS_EVENT;
    }
    return EntitySyncCategory.MUTABLE_METADATA;
  }

  /**
   * Résolution Last-Write-Wins pour les métadonnées modifiables (Catégories, Tâches, Contacts)
   */
  resolveLWW(
    incomingUpdated: Date,
    existingUpdated: Date,
    incomingVersion: number,
    existingVersion: number,
  ): { isIncomingWinner: boolean } {
    if (incomingVersion > existingVersion) {
      return { isIncomingWinner: true };
    }
    if (incomingVersion < existingVersion) {
      return { isIncomingWinner: false };
    }
    return { isIncomingWinner: incomingUpdated >= existingUpdated };
  }
}
