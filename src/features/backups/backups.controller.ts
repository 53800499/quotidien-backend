import { Controller, Get, Post, Body, Param, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { BackupsService } from './backups.service';
import { CreateBackupMetadataDto } from './dto/backup.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Backups Vault (.quotidien Encrypted)')
@Controller('backups')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class BackupsController {
  constructor(private readonly backupsService: BackupsService) {}

  @Post('metadata')
  @ApiOperation({ summary: 'Enregistrer une nouvelle sauvegarde chiffrée avec son empreinte SHA-256' })
  @ApiResponse({ status: 201, description: 'Métadonnées enregistrées' })
  async registerBackup(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateBackupMetadataDto,
  ) {
    return this.backupsService.registerBackupMetadata(userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Lister toutes les sauvegardes disponibles' })
  async getUserBackups(@CurrentUser('id') userId: string) {
    return this.backupsService.getUserBackups(userId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Obtenir les détails et checksum d\'une sauvegarde' })
  async getBackupDetails(
    @CurrentUser('id') userId: string,
    @Param('id') backupId: string,
  ) {
    return this.backupsService.getBackupDetails(userId, backupId);
  }
}
