import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { AgendaController } from './agenda.controller';
import { AgendaService } from './agenda.service';
import { ScheduleImportController } from './import/schedule-import.controller';
import { DocumentParserService } from './import/services/document-parser.service';
import { ScheduleAnalyzerService } from './import/services/schedule-analyzer.service';
import { ScheduleIntegratorService } from './import/services/schedule-integrator.service';

@Module({
  imports: [PrismaModule],
  controllers: [AgendaController, ScheduleImportController],
  providers: [
    AgendaService,
    DocumentParserService,
    ScheduleAnalyzerService,
    ScheduleIntegratorService,
  ],
  exports: [AgendaService, ScheduleIntegratorService],
})
export class AgendaModule {}
