import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateBackupMetadataDto } from './dto/backup.dto';

@Injectable()
export class BackupsService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Enregistrer les métadonnées d'une sauvegarde chiffrée
   */
  async registerBackupMetadata(userId: string, dto: CreateBackupMetadataDto) {
    return this.prisma.backupMetadata.create({
      data: {
        userId,
        deviceId: dto.deviceId,
        fileName: dto.fileName,
        fileSize: dto.fileSize,
        checksumSha: dto.checksumSha,
        schemaVersion: dto.schemaVersion ?? 4,
        summary: dto.summary ?? {},
      },
    });
  }

  /**
   * Lister l'historique des sauvegardes de l'utilisateur
   */
  async getUserBackups(userId: string) {
    return this.prisma.backupMetadata.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Obtenir les détails d'une sauvegarde par ID
   */
  async getBackupDetails(userId: string, backupId: string) {
    const backup = await this.prisma.backupMetadata.findFirst({
      where: { id: backupId, userId },
    });

    if (!backup) {
      throw new NotFoundException('Sauvegarde introuvable');
    }

    return backup;
  }
}
