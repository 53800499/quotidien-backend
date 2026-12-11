import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AgendaService } from './agenda.service';
import {
  CreateCalendarEventDto,
  QueryCalendarEventsDto,
  ReconcileEventCategoriesDto,
  UpdateCalendarEventDto,
} from './dto/calendar-event.dto';

@ApiTags('Agenda & Calendar')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('agenda')
export class AgendaController {
  constructor(private readonly agendaService: AgendaService) {}

  @Get('events')
  @ApiOperation({ summary: 'Lister les événements d\'agenda de l\'utilisateur' })
  async listEvents(
    @CurrentUser('id') userId: string,
    @Query() query: QueryCalendarEventsDto,
  ) {
    return this.agendaService.listEvents(userId, query);
  }

  @Post('events')
  @ApiOperation({ summary: 'Créer un événement d\'agenda' })
  async createEvent(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateCalendarEventDto,
  ) {
    return this.agendaService.createEvent(userId, dto);
  }

  @Patch('events/:id')
  @ApiOperation({ summary: 'Modifier un événement d\'agenda' })
  async updateEvent(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateCalendarEventDto,
  ) {
    return this.agendaService.updateEvent(userId, id, dto);
  }

  @Delete('events/:id')
  @ApiOperation({ summary: 'Supprimer (soft-delete) un événement d\'agenda' })
  async deleteEvent(
    @CurrentUser('id') userId: string,
    @Param('id') id: string,
  ) {
    return this.agendaService.deleteEvent(userId, id);
  }

  @Get('categories')
  @ApiOperation({ summary: 'Lister les catégories d\'événements de l\'utilisateur' })
  async listCategories(@CurrentUser('id') userId: string) {
    return this.agendaService.listCategories(userId);
  }

  @Post('categories/sync')
  @ApiOperation({ summary: 'Réconcilier les catégories d\'événements entre appareils' })
  async reconcileCategories(
    @CurrentUser('id') userId: string,
    @Body() dto: ReconcileEventCategoriesDto,
  ) {
    return this.agendaService.reconcileCategories(
      userId,
      dto.categories ?? [],
    );
  }
}
