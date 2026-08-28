import { Controller, Get, Post, Patch, Body, Param, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { TaskService } from './task.service';
import { CreateTaskListDto, CreateTaskDto, CreateTaskSubtaskDto, CreateTaskReminderDto } from './dto/task.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('TASK Module (Tâches & To-Do)')
@Controller('task')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class TaskController {
  constructor(private readonly taskService: TaskService) {}

  // LISTS
  @Get('lists')
  @ApiOperation({ summary: 'Lister les dossiers / listes de tâches' })
  async getTaskLists(@CurrentUser('id') userId: string) {
    return this.taskService.getTaskLists(userId);
  }

  @Post('lists')
  @ApiOperation({ summary: 'Créer une liste de tâches' })
  async createTaskList(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateTaskListDto,
  ) {
    return this.taskService.createTaskList(userId, dto);
  }

  // TASKS
  @Get('items')
  @ApiOperation({ summary: 'Lister les tâches avec filtres' })
  async getTasks(
    @CurrentUser('id') userId: string,
    @Query('listId') listId?: string,
    @Query('status') status?: string,
  ) {
    return this.taskService.getTasks(userId, listId, status);
  }

  @Post('items')
  @ApiOperation({ summary: 'Créer une tâche' })
  async createTask(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateTaskDto,
  ) {
    return this.taskService.createTask(userId, dto);
  }

  @Patch('items/:id/status')
  @ApiOperation({ summary: 'Changer le statut d\'une tâche (Terminée / En cours)' })
  async toggleTaskStatus(
    @CurrentUser('id') userId: string,
    @Param('id') taskId: string,
    @Body('completed') completed: boolean,
  ) {
    return this.taskService.toggleTaskStatus(userId, taskId, completed);
  }

  // SUBTASKS
  @Post('subtasks')
  @ApiOperation({ summary: 'Ajouter un élément de checklist' })
  async addSubtask(@Body() dto: CreateTaskSubtaskDto) {
    return this.taskService.addSubtask(dto);
  }

  @Patch('subtasks/:id')
  @ApiOperation({ summary: 'Cocher / Décocher un élément de checklist' })
  async toggleSubtask(
    @Param('id') subtaskId: string,
    @Body('isCompleted') isCompleted: boolean,
  ) {
    return this.taskService.toggleSubtask(subtaskId, isCompleted);
  }

  // REMINDERS
  @Post('reminders')
  @ApiOperation({ summary: 'Ajouter un rappel programmé sur une tâche' })
  async addReminder(@Body() dto: CreateTaskReminderDto) {
    return this.taskService.addReminder(dto);
  }
}
