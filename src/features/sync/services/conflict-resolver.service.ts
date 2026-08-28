import { Injectable } from '@nestjs/common';

export enum EntitySyncCategory {
  FINANCIAL_LEDGER_EVENT,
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

  /**
   * Catégorise l'entité pour appliquer la bonne stratégie de synchronisation
   */
  getEntityCategory(entity: string): EntitySyncCategory {
    if (this.financialEntities.has(entity.toLowerCase())) {
      return EntitySyncCategory.FINANCIAL_LEDGER_EVENT;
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
