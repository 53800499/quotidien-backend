import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { GoalCategory, GoalStatus } from '@prisma/client';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { GoalsService } from './services/goals.service';
import {
  CreateGoalDto,
  CreateMilestoneDto,
  RecordGoalProgressDto,
  SimulateCopilotDto,
  UpdateGoalDto,
  UpdateMilestoneDto,
} from './dto/goals.dto';

@ApiTags('Goals & Copilot')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard)
@Controller('goals')
export class GoalsController {
  constructor(private readonly goalsService: GoalsService) {}

  @Get()
  @ApiOperation({
    summary: 'Lister les objectifs avec leur progression recalculée en direct',
  })
  async listGoals(
    @CurrentUser('id') userId: string,
    @Query('status') status?: GoalStatus,
    @Query('category') category?: GoalCategory,
    @Query('includeArchived') includeArchived?: string,
  ) {
    return this.goalsService.listGoals(userId, {
      status,
      category,
      includeArchived: includeArchived === 'true',
    });
  }

  @Post('copilot/simulate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Simuler la faisabilité d\'un objectif via le Copilote (capacité d\'épargne réelle)',
  })
  async simulateCopilot(
    @CurrentUser('id') userId: string,
    @Body() dto: SimulateCopilotDto,
  ) {
    return this.goalsService.simulateCopilot(userId, dto);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Détail d\'un objectif, jalons, évaluation et historique immuable',
  })
  async getGoal(
    @CurrentUser('id') userId: string,
    @Param('id') goalId: string,
  ) {
    return this.goalsService.getGoalDetail(userId, goalId);
  }

  @Post()
  @ApiOperation({ summary: 'Créer un objectif annuel ou périodique' })
  async createGoal(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateGoalDto,
  ) {
    return this.goalsService.createGoal(userId, dto);
  }

  @Patch(':id')
  @ApiOperation({
    summary:
      'Mettre à jour un objectif (les changements de cible sont tracés dans l\'historique)',
  })
  async updateGoal(
    @CurrentUser('id') userId: string,
    @Param('id') goalId: string,
    @Body() dto: UpdateGoalDto,
  ) {
    return this.goalsService.updateGoal(userId, goalId, dto);
  }

  @Post(':id/archive')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Archiver un objectif sans suppression définitive',
  })
  async archiveGoal(
    @CurrentUser('id') userId: string,
    @Param('id') goalId: string,
  ) {
    return this.goalsService.archiveGoal(userId, goalId);
  }

  @Post(':id/milestones')
  @ApiOperation({ summary: 'Ajouter un jalon à un objectif projet' })
  async addMilestone(
    @CurrentUser('id') userId: string,
    @Param('id') goalId: string,
    @Body() dto: CreateMilestoneDto,
  ) {
    return this.goalsService.addMilestone(userId, goalId, dto);
  }

  @Patch(':id/milestones/:milestoneId')
  @ApiOperation({ summary: 'Modifier ou valider un jalon d\'objectif' })
  async updateMilestone(
    @CurrentUser('id') userId: string,
    @Param('id') goalId: string,
    @Param('milestoneId') milestoneId: string,
    @Body() dto: UpdateMilestoneDto,
  ) {
    return this.goalsService.updateMilestone(userId, goalId, milestoneId, dto);
  }

  @Post(':id/progress')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary:
      'Enregistrer un check-in ou une occurrence d\'habitude (idempotent, anti-triche sur objectifs vérifiés)',
  })
  async recordProgress(
    @CurrentUser('id') userId: string,
    @Param('id') goalId: string,
    @Body() dto: RecordGoalProgressDto,
  ) {
    return this.goalsService.recordProgressLog(userId, goalId, dto);
  }

  @Post(':id/recalculate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Recalculer la progression depuis les sources et capturer un snapshot idempotent',
  })
  async recalculateGoal(
    @CurrentUser('id') userId: string,
    @Param('id') goalId: string,
  ) {
    return this.goalsService.recalculateGoal(userId, goalId);
  }
}
