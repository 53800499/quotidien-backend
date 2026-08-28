import { Test, TestingModule } from '@nestjs/testing';
import { SyncService } from './sync.service';
import { PrismaService } from '../../prisma/prisma.service';
import { LedgerSyncService } from './services/ledger-sync.service';
import { ConflictResolverService, EntitySyncCategory } from './services/conflict-resolver.service';

describe('SyncService (Offline-First Engine)', () => {
  let syncService: SyncService;
  let prismaService: any;
  let ledgerSyncService: any;
  let conflictResolver: ConflictResolverService;

  beforeEach(async () => {
    prismaService = {
      device: {
        upsert: jest.fn().mockResolvedValue({ id: 'dev_1' }),
        updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      },
      syncOperation: {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
      },
      $transaction: jest.fn().call((cb: any) => cb(prismaService)),
    };

    ledgerSyncService = {
      applyFinancialEvent: jest.fn().mockResolvedValue({ success: true }),
    };

    conflictResolver = new ConflictResolverService();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        SyncService,
        { provide: PrismaService, useValue: prismaService },
        { provide: LedgerSyncService, useValue: ledgerSyncService },
        { provide: ConflictResolverService, useValue: conflictResolver },
      ],
    }).compile();

    syncService = module.get<SyncService>(SyncService);
  });

  it('should be defined', () => {
    expect(syncService).toBeDefined();
  });

  it('should categorize transactions as FINANCIAL_LEDGER_EVENT', () => {
    expect(conflictResolver.getEntityCategory('transaction')).toBe(
      EntitySyncCategory.FINANCIAL_LEDGER_EVENT,
    );
    expect(conflictResolver.getEntityCategory('debt_payment')).toBe(
      EntitySyncCategory.FINANCIAL_LEDGER_EVENT,
    );
  });

  it('should categorize categories and tasks as MUTABLE_METADATA', () => {
    expect(conflictResolver.getEntityCategory('category')).toBe(
      EntitySyncCategory.MUTABLE_METADATA,
    );
    expect(conflictResolver.getEntityCategory('task')).toBe(
      EntitySyncCategory.MUTABLE_METADATA,
    );
  });

  it('should deduplicate operations if idempotencyKey already exists', async () => {
    prismaService.syncOperation.findUnique.mockResolvedValue({
      id: 'op_1',
      serverSeq: BigInt(42),
    });

    const result = await syncService.processPush('user_123', {
      deviceId: 'dev_1',
      operations: [
        {
          operationId: 'op_local_1',
          entity: 'transaction',
          entityId: 'tx_1',
          operation: 'CREATE',
          idempotencyKey: 'dup_key_1',
          data: { amount: 5000 },
        },
      ],
    });

    expect(result.processed.length).toBe(1);
    expect(result.processed[0].message).toContain('already processed');
    expect(ledgerSyncService.applyFinancialEvent).not.toHaveBeenCalled();
  });
});
