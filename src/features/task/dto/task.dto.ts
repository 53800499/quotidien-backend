import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString } from 'class-validator';
import { TaskPriority, TaskStatus } from '@prisma/client';

export class CreateTaskListDto {
  @ApiProperty({ description: 'ID unique de la liste (UUID)', example: 'list_12345' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ description: 'Nom de la liste', example: 'Projets Personnels' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiPropertyOptional({ example: 'work_outline' })
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional({ example: '0xFF00D09C' })
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  position?: number;
}

export class CreateTaskDto {
  @ApiProperty({ description: 'ID unique de la tâche (UUID)', example: 'task_12345' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiPropertyOptional({ description: 'ID de la liste parente' })
  @IsOptional()
  @IsString()
  listId?: string;

  @ApiProperty({ description: 'Titre de la tâche', example: 'Payer la facture d\'électricité' })
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiPropertyOptional({ description: 'Description détaillée' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiProperty({ enum: TaskPriority, default: TaskPriority.MEDIUM })
  @IsEnum(TaskPriority)
  priority: TaskPriority;

  @ApiProperty({ enum: TaskStatus, default: TaskStatus.PENDING })
  @IsEnum(TaskStatus)
  status: TaskStatus;

  @ApiPropertyOptional({ description: 'Date d\'échéance ISO8601', example: '2026-08-30T00:00:00.000Z' })
  @IsOptional()
  @IsString()
  dueDate?: string;

  @ApiPropertyOptional({ description: 'Heure d\'échéance (HH:mm)', example: '18:00' })
  @IsOptional()
  @IsString()
  dueTime?: string;

  @ApiPropertyOptional({ description: 'ID de la règle de récurrence' })
  @IsOptional()
  @IsString()
  recurrenceRuleId?: string;
}

export class CreateTaskSubtaskDto {
  @ApiProperty({ description: 'ID unique de la sous-tâche (UUID)', example: 'sub_12345' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ description: 'ID de la tâche parente', example: 'task_12345' })
  @IsString()
  @IsNotEmpty()
  taskId: string;

  @ApiProperty({ description: 'Libellé de l\'élément de checklist', example: 'Télécharger le PDF' })
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiPropertyOptional({ example: false })
  @IsOptional()
  @IsBoolean()
  isCompleted?: boolean;

  @ApiPropertyOptional({ example: 0 })
  @IsOptional()
  @IsNumber()
  position?: number;
}

export class CreateTaskReminderDto {
  @ApiProperty({ description: 'ID unique du rappel (UUID)', example: 'rem_12345' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ description: 'ID de la tâche associée', example: 'task_12345' })
  @IsString()
  @IsNotEmpty()
  taskId: string;

  @ApiProperty({ description: 'Horodatage du rappel ISO8601', example: '2026-08-30T17:30:00.000Z' })
  @IsString()
  @IsNotEmpty()
  reminderAt: string;
}
