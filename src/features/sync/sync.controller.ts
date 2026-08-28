import { Controller, Post, Get, Body, Query, UseGuards, HttpCode, HttpStatus } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { SyncService } from './sync.service';
import { SyncPushDto, SyncPushResponseDto } from './dto/sync-push.dto';
import { SyncPullQueryDto, SyncPullResponseDto } from './dto/sync-pull.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Sync Engine (Offline-First)')
@Controller('sync')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class SyncController {
  constructor(private readonly syncService: SyncService) {}

  @Post('push')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Ingestion par lot d\'opérations locales Flutter',
    description: 'Traite un lot d\'opérations de manière idempotente avec modèle Ledger immuable pour les données financières.',
  })
  @ApiResponse({ status: 200, description: 'Lot traité', type: SyncPushResponseDto })
  async push(
    @CurrentUser('id') userId: string,
    @Body() dto: SyncPushDto,
  ): Promise<SyncPushResponseDto> {
    return this.syncService.processPush(userId, dto);
  }

  @Get('pull')
  @ApiOperation({
    summary: 'Récupération différentielle des changements distants',
    description: 'Retourne les opérations enregistrées après le curseur séquentiel fourni, en filtrant l\'écho de l\'appareil demandeur.',
  })
  @ApiResponse({ status: 200, description: 'Changements incrémentaux', type: SyncPullResponseDto })
  async pull(
    @CurrentUser('id') userId: string,
    @Query() query: SyncPullQueryDto,
  ): Promise<SyncPullResponseDto> {
    return this.syncService.processPull(userId, query);
  }
}
