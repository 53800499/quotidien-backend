import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomUUID } from 'crypto';
import { PrismaService } from '../../../../prisma/prisma.service';
import { DocumentParserService } from './document-parser.service';
import { ScheduleAnalyzerService } from './schedule-analyzer.service';
import { CommitScheduleImportDto } from '../dto/schedule-import.dto';

@Injectable()
export class ScheduleIntegratorService {
  private readonly logger = new Logger(ScheduleIntegratorService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly parser: DocumentParserService,
    private readonly analyzer: ScheduleAnalyzerService,
  ) {}

  /**
   * Étape 1 : Réception, parsing, analyse (doublons/conflits/suggestions financières)
   * et création d'une session d'import en statut PREVIEW.
   */
  async analyzeAndCreatePreview(
    userId: string,
    file: Express.Multer.File,
    referenceDateIso?: string,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('Aucun fichier fourni.');
    }

    const fileType = this.parser.detectFileType(
      file.originalname,
      file.mimetype,
    );
    const fileHash = createHash('sha256').update(file.buffer).digest('hex');

    const parsed = await this.parser.parseDocument(
      file.buffer,
      file.originalname,
      fileType,
    );

    const analysis = await this.analyzer.analyze(
      userId,
      parsed.items,
      referenceDateIso,
    );

    const importRecord = await this.prisma.scheduleImport.create({
      data: {
        userId,
        fileName: file.originalname,
        fileType,
        fileSize: file.size,
        fileHash,
        parserEngine: parsed.engine,
        status: 'PREVIEW',
        extractedItems: analysis.items as any,
        financialSuggestions: analysis.financialSuggestions as any,
      },
    });

    return {
      importId: importRecord.id,
      fileName: importRecord.fileName,
      fileType: importRecord.fileType,
      parserEngine: importRecord.parserEngine,
      summary: analysis.summary,
      items: analysis.items,
      financialSuggestions: analysis.financialSuggestions,
    };
  }

  /**
   * Étape 2 : Validation & intégration atomique dans l'agenda + émission SyncOperation
   * pour propagation instantanée vers tous les appareils (mobile & Windows).
   */
  async commitImport(
    userId: string,
    importId: string,
    dto: CommitScheduleImportDto,
  ) {
    const record = await this.prisma.scheduleImport.findFirst({
      where: { id: importId, userId },
    });

    if (!record) {
      throw new NotFoundException('Session d\'importation introuvable.');
    }

    if (record.status === 'COMMITTED') {
      throw new BadRequestException(
        'Cette importation a déjà été validée et intégrée.',
      );
    }

    if (!dto.events || dto.events.length === 0) {
      throw new BadRequestException(
        'Veuillez sélectionner au moins un événement à intégrer.',
      );
    }

    // Toujours utiliser un device virtuel dédié afin que SyncService.pull() ne filtre pas
    // ces événements lors de la synchronisation sur l'appareil qui vient d'importer !
    const deviceId = 'schedule_importer';

    const createdEvents = await this.prisma.$transaction(async (tx) => {
      // S'assurer que le device virtuel existe pour la table sync_operations
      await tx.device.upsert({
        where: { id: deviceId },
        create: { id: deviceId, userId, deviceName: 'Schedule Importer' },
        update: { userId, lastSyncAt: new Date() },
      });

      const created: any[] = [];

      for (const ev of dto.events) {
        const eventId = randomUUID();
        const startAt = new Date(ev.startAt);
        const endAt = new Date(ev.endAt);

        const saved = await tx.calendarEvent.create({
          data: {
            id: eventId,
            userId,
            importId: record.id,
            title: ev.title.trim(),
            description: ev.description?.trim() || null,
            location: ev.location?.trim() || null,
            startAt,
            endAt: endAt > startAt ? endAt : new Date(startAt.getTime() + 3600000),
            isAllDay: Boolean(ev.isAllDay),
            category: ev.category?.trim() || 'WORK',
            color: ev.color?.trim() || '0xFF6366F1',
            reminderMinutesBefore: ev.reminderMinutesBefore ?? 15,
            recurrenceFrequency: ev.recurrenceFrequency || 'NONE',
            recurrenceEndDate: ev.recurrenceEndDate
              ? new Date(ev.recurrenceEndDate)
              : null,
            deviceId,
          },
        });

        await tx.syncOperation.create({
          data: {
            userId,
            deviceId,
            idempotencyKey: `import_${record.id}_${eventId}`,
            entity: 'CALENDAR_EVENT',
            entityId: eventId,
            operation: 'CREATE',
            payload: {
              id: saved.id,
              user_id: userId,
              title: saved.title,
              description: saved.description,
              location: saved.location,
              start_at: saved.startAt.toISOString(),
              end_at: saved.endAt.toISOString(),
              is_all_day: saved.isAllDay ? 1 : 0,
              category: saved.category,
              color: saved.color,
              reminder_minutes_before: saved.reminderMinutesBefore,
              recurrence_frequency: saved.recurrenceFrequency,
              recurrence_end_date: saved.recurrenceEndDate?.toISOString() ?? null,
              version: saved.version,
              created_at: saved.createdAt.toISOString(),
              updated_at: saved.updatedAt.toISOString(),
            },
            clientTimestamp: new Date(),
            status: 'PROCESSED',
          },
        });

        created.push(saved);
      }

      await tx.scheduleImport.update({
        where: { id: record.id },
        data: {
          status: 'COMMITTED',
          importedCount: created.length,
        },
      });

      return created;
    });

    this.logger.log(
      `✅ Import #${record.id} (${record.fileName}) validé : ${createdEvents.length} événement(s) intégrés pour ${userId}`,
    );

    return {
      importId: record.id,
      status: 'COMMITTED',
      importedCount: createdEvents.length,
      message: `${createdEvents.length} événement(s) intégré(s) dans votre agenda.`,
      events: createdEvents.map((saved) => ({
        id: saved.id,
        user_id: userId,
        title: saved.title,
        description: saved.description,
        location: saved.location,
        start_at: saved.startAt.toISOString(),
        end_at: saved.endAt.toISOString(),
        is_all_day: saved.isAllDay ? 1 : 0,
        category: saved.category,
        color: saved.color,
        reminder_minutes_before: saved.reminderMinutesBefore,
        recurrence_frequency: saved.recurrenceFrequency,
        recurrence_end_date: saved.recurrenceEndDate?.toISOString() ?? null,
        version: saved.version,
        created_at: saved.createdAt.toISOString(),
        updated_at: saved.updatedAt.toISOString(),
        deleted_at: null,
      })),
    };
  }

  /**
   * Étape 3 : Annulation complète (Rollback / Undo) d'une importation
   */
  async rollbackImport(userId: string, importId: string) {
    const record = await this.prisma.scheduleImport.findFirst({
      where: { id: importId, userId },
      include: { events: { where: { deletedAt: null } } },
    });

    if (!record) {
      throw new NotFoundException('Importation introuvable.');
    }

    if (record.status === 'ROLLED_BACK') {
      return {
        importId: record.id,
        status: 'ROLLED_BACK',
        removedCount: 0,
        message: 'Cette importation a déjà été annulée.',
      };
    }

    const now = new Date();
    const deviceId = 'schedule_importer';

    await this.prisma.$transaction(async (tx) => {
      await tx.device.upsert({
        where: { id: deviceId },
        create: { id: deviceId, userId, deviceName: 'Schedule Importer' },
        update: { userId, lastSyncAt: now },
      });

      for (const ev of record.events) {
        await tx.calendarEvent.update({
          where: { id: ev.id },
          data: { deletedAt: now, version: { increment: 1 } },
        });

        await tx.syncOperation.create({
          data: {
            userId,
            deviceId,
            idempotencyKey: `rollback_${record.id}_${ev.id}_${now.getTime()}`,
            entity: 'CALENDAR_EVENT',
            entityId: ev.id,
            operation: 'DELETE',
            payload: { id: ev.id, deleted_at: now.toISOString() },
            clientTimestamp: now,
            status: 'PROCESSED',
          },
        });
      }

      await tx.scheduleImport.update({
        where: { id: record.id },
        data: {
          status: 'ROLLED_BACK',
          rolledBackAt: now,
        },
      });
    });

    return {
      importId: record.id,
      status: 'ROLLED_BACK',
      removedCount: record.events.length,
      removedEventIds: record.events.map((e) => e.id),
      message: `Importation annulée : ${record.events.length} événement(s) retiré(s) de votre agenda.`,
    };
  }

  /**
   * Historique des importations (traçabilité du fichier source + possibilité d'annuler)
   */
  async listImports(userId: string) {
    return this.prisma.scheduleImport.findMany({
      where: { userId },
      orderBy: { createdAt: 'desc' },
      take: 20,
      select: {
        id: true,
        fileName: true,
        fileType: true,
        fileSize: true,
        parserEngine: true,
        status: true,
        importedCount: true,
        createdAt: true,
        rolledBackAt: true,
      },
    });
  }

  /**
   * Supprime une entrée spécifique de l'historique des importations
   * (conserve les événements déjà intégrés à l'agenda en détachant simplement importId).
   */
  async deleteImportHistoryItem(userId: string, importId: string) {
    const record = await this.prisma.scheduleImport.findFirst({
      where: { id: importId, userId },
    });
    if (!record) {
      throw new NotFoundException('Entrée d\'historique introuvable.');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.calendarEvent.updateMany({
        where: { importId: record.id, userId },
        data: { importId: null },
      });
      await tx.scheduleImport.delete({
        where: { id: record.id },
      });
    });

    return {
      deletedId: record.id,
      message: 'Entrée supprimée de l\'historique des importations.',
    };
  }

  /**
   * Vide tout l'historique des importations de l'utilisateur
   * (conserve les événements déjà intégrés à l'agenda).
   */
  async clearImportHistory(userId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.calendarEvent.updateMany({
        where: { userId, importId: { not: null } },
        data: { importId: null },
      });
      return tx.scheduleImport.deleteMany({
        where: { userId },
      });
    });

    return {
      deletedCount: result.count,
      message: `${result.count} entrée(s) supprimée(s) de l'historique.`,
    };
  }
}
