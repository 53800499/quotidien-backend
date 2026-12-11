import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsArray,
  IsBoolean,
  IsDateString,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateCalendarEventDto {
  @ApiPropertyOptional({ description: 'UUID généré côté client (offline-first)' })
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty({ description: 'Titre de l\'événement', example: 'Rendez-vous client' })
  @IsString()
  @IsNotEmpty({ message: 'Le titre est obligatoire' })
  title: string;

  @ApiPropertyOptional({ description: 'Description ou notes' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Lieu de l\'événement', example: 'Bureau Cotonou' })
  @IsOptional()
  @IsString()
  location?: string;

  @ApiProperty({ description: 'Date/heure de début (ISO 8601)' })
  @IsDateString()
  startAt: string;

  @ApiProperty({ description: 'Date/heure de fin (ISO 8601)' })
  @IsDateString()
  endAt: string;

  @ApiPropertyOptional({ description: 'Événement sur toute la journée', default: false })
  @IsOptional()
  @IsBoolean()
  isAllDay?: boolean = false;

  @ApiPropertyOptional({
    description: 'ID ou code de catégorie (ex: MEETING, WORK, PERSONAL ou UUID personnalisé)',
    default: 'PERSONAL',
  })
  @IsOptional()
  @IsString()
  category?: string = 'PERSONAL';

  @ApiPropertyOptional({ description: 'Couleur hex (format Flutter 0xFF...)', default: '0xFF6366F1' })
  @IsOptional()
  @IsString()
  color?: string = '0xFF6366F1';

  @ApiPropertyOptional({ description: 'Minutes avant le début pour le rappel local', example: 15 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  reminderMinutesBefore?: number | null;

  @ApiPropertyOptional({
    description: 'Fréquence de récurrence (NONE, DAILY, WEEKLY, MONTHLY, YEARLY)',
    default: 'NONE',
  })
  @IsOptional()
  @IsString()
  recurrenceFrequency?: string = 'NONE';

  @ApiPropertyOptional({ description: 'Date de fin de récurrence (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  recurrenceEndDate?: string | null;

  @ApiPropertyOptional({ description: 'ID du terminal émetteur' })
  @IsOptional()
  @IsString()
  deviceId?: string;
}

export class UpdateCalendarEventDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  location?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  startAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  endAt?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isAllDay?: boolean;

  @ApiPropertyOptional({ description: 'ID ou code de catégorie' })
  @IsOptional()
  @IsString()
  category?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  color?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  reminderMinutesBefore?: number | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  recurrenceFrequency?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  recurrenceEndDate?: string | null;
}

export class QueryCalendarEventsDto {
  @ApiPropertyOptional({ description: 'Date de début de fenêtre (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  from?: string;

  @ApiPropertyOptional({ description: 'Date de fin de fenêtre (ISO 8601)' })
  @IsOptional()
  @IsDateString()
  to?: string;

  @ApiPropertyOptional({ description: 'ID ou code de catégorie' })
  @IsOptional()
  @IsString()
  category?: string;
}

export class EventCategorySyncItemDto {
  @IsString()
  @IsNotEmpty()
  id: string;

  @IsString()
  @IsNotEmpty()
  name: string;

  @IsOptional()
  @IsString()
  icon?: string;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @IsOptional()
  @IsString()
  updatedAt?: string;
}

export class ReconcileEventCategoriesDto {
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => EventCategorySyncItemDto)
  categories?: EventCategorySyncItemDto[];
}
