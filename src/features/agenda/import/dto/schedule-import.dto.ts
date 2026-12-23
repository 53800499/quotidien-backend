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

export class CommitImportedEventItemDto {
  @ApiProperty({ example: 'Machine Learning' })
  @IsString()
  @IsNotEmpty()
  title: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ example: 'Amphi A' })
  @IsOptional()
  @IsString()
  location?: string;

  @ApiProperty({ description: 'ISO 8601 start date/time' })
  @IsDateString()
  startAt: string;

  @ApiProperty({ description: 'ISO 8601 end date/time' })
  @IsDateString()
  endAt: string;

  @ApiPropertyOptional({ default: false })
  @IsOptional()
  @IsBoolean()
  isAllDay?: boolean = false;

  @ApiPropertyOptional({ default: 'WORK' })
  @IsOptional()
  @IsString()
  category?: string = 'WORK';

  @ApiPropertyOptional({ default: '0xFF6366F1' })
  @IsOptional()
  @IsString()
  color?: string = '0xFF6366F1';

  @ApiPropertyOptional({ default: 15 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  reminderMinutesBefore?: number | null;

  @ApiPropertyOptional({ default: 'WEEKLY' })
  @IsOptional()
  @IsString()
  recurrenceFrequency?: string = 'NONE';

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  recurrenceEndDate?: string | null;
}

export class CommitScheduleImportDto {
  @ApiProperty({ type: [CommitImportedEventItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CommitImportedEventItemDto)
  events: CommitImportedEventItemDto[];

  @ApiPropertyOptional({ description: 'ID du terminal émetteur' })
  @IsOptional()
  @IsString()
  deviceId?: string;
}

export interface RawExtractedScheduleItem {
  title: string;
  description?: string | null;
  location?: string | null;
  dayOfWeek?: string | null; // LUNDI..DIMANCHE
  date?: string | null; // YYYY-MM-DD
  startTime?: string | null; // HH:mm
  endTime?: string | null; // HH:mm
  isAllDay?: boolean;
  category?: string;
  recurrenceFrequency?: 'NONE' | 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY';
  warnings?: string[];
}

export interface AnalyzedScheduleItem {
  tempId: string;
  title: string;
  description: string | null;
  location: string | null;
  dayLabel: string;
  startAt: string;
  endAt: string;
  isAllDay: boolean;
  category: string;
  color: string;
  reminderMinutesBefore: number;
  recurrenceFrequency: string;
  isDuplicate: boolean;
  duplicateOfTitle: string | null;
  hasConflict: boolean;
  conflictWith: string[];
  warnings: string[];
  selectedByDefault: boolean;
}

export interface FinancialSuggestion {
  id: string;
  type: 'TRANSPORT' | 'BUDGET' | 'ACTIVITY';
  title: string;
  description: string;
  estimatedMonthlyXof: number | null;
  relatedEventsCount: number;
  suggestedCategory: string;
}
