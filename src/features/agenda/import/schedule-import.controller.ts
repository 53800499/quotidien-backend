import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { RateLimit } from '../../../common/guards/rate-limit.guard';
import { ScheduleIntegratorService } from './services/schedule-integrator.service';
import { CommitScheduleImportDto } from './dto/schedule-import.dto';

@ApiTags('Agenda - Smart Schedule Importer')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('agenda/import')
export class ScheduleImportController {
  constructor(private readonly integrator: ScheduleIntegratorService) {}

  @Post('analyze')
  @RateLimit(10, 60)
  @HttpCode(HttpStatus.OK)
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Analyser un document (PDF, Excel, CSV) et prévisualiser les événements + conflits + suggestions financières',
  })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 }, // 10 Mo max
    }),
  )
  async analyzeDocument(
    @CurrentUser('id') userId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('referenceDate') referenceDate?: string,
  ) {
    return this.integrator.analyzeAndCreatePreview(userId, file, referenceDate);
  }

  @Post(':importId/commit')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Valider et intégrer les événements sélectionnés/modifiés dans l\'agenda',
  })
  async commitImport(
    @CurrentUser('id') userId: string,
    @Param('importId') importId: string,
    @Body() dto: CommitScheduleImportDto,
  ) {
    return this.integrator.commitImport(userId, importId, dto);
  }

  @Post(':importId/rollback')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Annuler une importation (supprime proprement tous les événements issus de ce fichier)',
  })
  async rollbackImport(
    @CurrentUser('id') userId: string,
    @Param('importId') importId: string,
  ) {
    return this.integrator.rollbackImport(userId, importId);
  }

  @Get('history')
  @ApiOperation({
    summary: 'Historique des documents importés (traçabilité & annulation)',
  })
  async listImports(@CurrentUser('id') userId: string) {
    return this.integrator.listImports(userId);
  }

  @Delete('history')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Vider tout l\'historique des importations (conserve les événements)',
  })
  async clearHistory(@CurrentUser('id') userId: string) {
    return this.integrator.clearImportHistory(userId);
  }

  @Delete(':importId')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Supprimer une entrée de l\'historique des importations',
  })
  async deleteHistoryItem(
    @CurrentUser('id') userId: string,
    @Param('importId') importId: string,
  ) {
    return this.integrator.deleteImportHistoryItem(userId, importId);
  }
}
