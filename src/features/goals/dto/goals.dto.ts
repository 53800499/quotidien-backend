import {
  IsBoolean,
  IsDateString,
  IsEnum,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
} from 'class-validator';
import {
  GoalCategory,
  GoalFinanceRule,
  GoalHorizon,
  GoalStatus,
  GoalTrackingMode,
} from '@prisma/client';

export class CreateGoalDto {
  @IsString()
  @MaxLength(160)
  title: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsEnum(GoalCategory)
  category: GoalCategory;

  @IsOptional()
  @IsEnum(GoalTrackingMode)
  trackingMode?: GoalTrackingMode;

  @IsOptional()
  @IsEnum(GoalHorizon)
  horizon?: GoalHorizon;

  @IsOptional()
  @IsEnum(GoalFinanceRule)
  financeRule?: GoalFinanceRule;

  @IsDateString()
  startDate: string;

  @IsDateString()
  targetDate: string;

  @IsNumber()
  @Min(1)
  targetValue: number;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  unit?: string;

  @IsOptional()
  @IsString()
  @MaxLength(10)
  currency?: string;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsString()
  icon?: string;

  @IsOptional()
  @IsString()
  linkedAccountId?: string;

  @IsOptional()
  @IsString()
  linkedCategoryId?: string;

  @IsOptional()
  @IsString()
  linkedDebtId?: string;

  @IsOptional()
  @IsString()
  linkedTaskListId?: string;

  @IsOptional()
  @IsString()
  linkedEventCategoryId?: string;
}

export class UpdateGoalDto {
  @IsOptional()
  @IsString()
  @MaxLength(160)
  title?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsEnum(GoalHorizon)
  horizon?: GoalHorizon;

  @IsOptional()
  @IsEnum(GoalFinanceRule)
  financeRule?: GoalFinanceRule;

  @IsOptional()
  @IsDateString()
  startDate?: string;

  @IsOptional()
  @IsDateString()
  targetDate?: string;

  @IsOptional()
  @IsNumber()
  @Min(1)
  targetValue?: number;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  unit?: string;

  @IsOptional()
  @IsString()
  color?: string;

  @IsOptional()
  @IsString()
  icon?: string;

  @IsOptional()
  @IsEnum(GoalStatus)
  status?: GoalStatus;

  @IsOptional()
  @IsString()
  linkedAccountId?: string | null;

  @IsOptional()
  @IsString()
  linkedCategoryId?: string | null;

  @IsOptional()
  @IsString()
  linkedDebtId?: string | null;

  @IsOptional()
  @IsString()
  linkedTaskListId?: string | null;

  @IsOptional()
  @IsString()
  linkedEventCategoryId?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  changeReason?: string;
}

export class CreateMilestoneDto {
  @IsString()
  @MaxLength(200)
  title: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  weight?: number;

  @IsOptional()
  @IsDateString()
  dueDate?: string;

  @IsOptional()
  @IsString()
  linkedTaskId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;
}

export class UpdateMilestoneDto {
  @IsOptional()
  @IsString()
  @MaxLength(200)
  title?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  weight?: number;

  @IsOptional()
  @IsDateString()
  dueDate?: string | null;

  @IsOptional()
  @IsBoolean()
  isCompleted?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  position?: number;
}

export class RecordGoalProgressDto {
  @IsOptional()
  @IsNumber()
  deltaValue?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsOptional()
  @IsString()
  @MaxLength(32)
  periodKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  idempotencyKey?: string;
}

export class SimulateCopilotDto {
  @IsEnum(GoalCategory)
  category: GoalCategory;

  @IsNumber()
  @Min(1)
  targetValue: number;

  @IsDateString()
  startDate: string;

  @IsDateString()
  targetDate: string;

  @IsOptional()
  @IsEnum(GoalFinanceRule)
  financeRule?: GoalFinanceRule;

  @IsOptional()
  @IsInt()
  @Min(1)
  lookbackMonths?: number;
}

export type GoalPacingStatus =
  | 'COMPLETED'
  | 'AHEAD'
  | 'ON_TRACK'
  | 'BEHIND'
  | 'AT_RISK';

export interface AdapterProgressResult {
  currentValue: number;
  effectiveTargetValue: number;
  isVerified: boolean;
  contributingCount: number;
  sourceFingerprint: string;
  details: Record<string, any>;
}

export interface GoalEvaluationResult {
  goalId: string;
  currentValue: number;
  targetValue: number;
  remainingValue: number;
  percentage: number;
  expectedPercentageAtDate: number;
  pacingStatus: GoalPacingStatus;
  isVerified: boolean;
  trackingBadge: 'VERIFIE' | 'DECLARATIF';
  requiredPerRemainingMonth: number;
  remainingMonths: number;
  contributingCount: number;
  sourceFingerprint: string;
  details: Record<string, any>;
}

export interface CopilotAnalysisResult {
  lookbackMonths: number;
  monthlyIncomeMean: number;
  monthlyIncomeMedian: number;
  incomeVolatilityCv: number;
  isIncomeIrregular: boolean;
  baselineMonthlyIncome: number;
  monthlyOrdinaryExpense: number;
  excludedTransferVolume: number;
  excludedLinkedDebtTxCount: number;
  remainingDebtTotal: number;
  estimatedMonthlyDebtLoad: number;
  monthlySavingsCapacity: number;
  targetValue: number;
  monthsRemaining: number;
  requiredMonthlyEffort: number;
  feasibility: 'COMFORTABLE' | 'REALISTIC' | 'STRETCHED' | 'UNREALISTIC';
  recommendedMonthlyAmount: number;
  suggestedMonthsToReach: number | null;
  warnings: string[];
  recommendations: string[];
}
