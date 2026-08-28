import { Module } from '@nestjs/common';
import { SyncService } from './sync.service';
import { SyncController } from './sync.controller';
import { LedgerSyncService } from './services/ledger-sync.service';
import { ConflictResolverService } from './services/conflict-resolver.service';

@Module({
  controllers: [SyncController],
  providers: [SyncService, LedgerSyncService, ConflictResolverService],
  exports: [SyncService, LedgerSyncService],
})
export class SyncModule {}
