import {
  ConflictResolverService,
  EntitySyncCategory,
} from './conflict-resolver.service';

describe('ConflictResolverService (Sync Engine)', () => {
  const service = new ConflictResolverService();

  it('classe strictement les écritures financières en FINANCIAL_LEDGER_EVENT', () => {
    for (const entity of ['transaction', 'debt_payment', 'payment', 'transfer', 'TRANSACTION']) {
      expect(service.getEntityCategory(entity)).toBe(
        EntitySyncCategory.FINANCIAL_LEDGER_EVENT,
      );
    }
  });

  it('classe goal_progress_log en GOAL_PROGRESS_EVENT et JAMAIS dans le grand livre financier', () => {
    expect(service.getEntityCategory('goal_progress_log')).toBe(
      EntitySyncCategory.GOAL_PROGRESS_EVENT,
    );
    expect(service.getEntityCategory('GOAL_PROGRESS_LOG')).not.toBe(
      EntitySyncCategory.FINANCIAL_LEDGER_EVENT,
    );
  });

  it('classe les métadonnées modifiables (goal, milestone, task, event, category) en MUTABLE_METADATA', () => {
    for (const entity of [
      'goal',
      'goal_milestone',
      'task',
      'calendar_event',
      'category',
      'account',
      'debt',
    ]) {
      expect(service.getEntityCategory(entity)).toBe(
        EntitySyncCategory.MUTABLE_METADATA,
      );
    }
  });

  it('resolveLWW privilégie toujours la version strictement supérieure', () => {
    const older = new Date('2026-01-01T10:00:00Z');
    const newer = new Date('2026-01-02T10:00:00Z');

    expect(service.resolveLWW(older, newer, 3, 2).isIncomingWinner).toBe(true);
    expect(service.resolveLWW(newer, older, 1, 2).isIncomingWinner).toBe(false);
  });

  it('resolveLWW départage à version égale via le timestamp updatedAt', () => {
    const t1 = new Date('2026-05-01T10:00:00Z');
    const t2 = new Date('2026-05-01T12:00:00Z');

    expect(service.resolveLWW(t2, t1, 2, 2).isIncomingWinner).toBe(true);
    expect(service.resolveLWW(t1, t1, 2, 2).isIncomingWinner).toBe(true);
    expect(service.resolveLWW(t1, t2, 2, 2).isIncomingWinner).toBe(false);
  });
});
