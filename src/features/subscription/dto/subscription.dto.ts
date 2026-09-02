import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class CheckoutSubscriptionDto {
  @ApiProperty({ description: 'Code du plan à souscrire', example: 'PREMIUM_MONTHLY' })
  @IsString()
  @IsNotEmpty()
  planCode: string;

  @ApiPropertyOptional({ description: 'Fournisseur de paiement', default: 'FEDAPAY' })
  @IsString()
  @IsOptional()
  provider?: string = 'FEDAPAY';

  @ApiPropertyOptional({ description: 'Numéro de téléphone pour Mobile Money (ex: 22997000000)' })
  @IsString()
  @IsOptional()
  phoneNumber?: string;

  @ApiPropertyOptional({ description: 'URL de redirection après paiement' })
  @IsString()
  @IsOptional()
  callbackUrl?: string;
}

export class SubscriptionPlanResponseDto {
  @ApiProperty({ example: 'uuid-plan' })
  id: string;

  @ApiProperty({ example: 'PREMIUM_MONTHLY' })
  code: string;

  @ApiProperty({ example: 'Premium Mensuel' })
  name: string;

  @ApiProperty({ example: 'Accès illimité à toutes les fonctionnalités' })
  description?: string;

  @ApiProperty({ example: '1500' })
  price: string;

  @ApiProperty({ example: 'XOF' })
  currency: string;

  @ApiProperty({ example: 1 })
  duration: number;

  @ApiProperty({ example: 'MONTH' })
  durationUnit: string;

  @ApiProperty({ example: true })
  isActive: boolean;

  @ApiProperty({
    example: {
      TASKS_UNLIMITED: true,
      FAR_ACCOUNTS_LIMIT: null,
      DEBTS_ACTIVE_LIMIT: null,
      ADVANCED_REPORTS: true,
      CLOUD_BACKUP: true,
      EXPORT_DATA: true,
    },
  })
  entitlements: Record<string, any>;
}

export class SubscriptionMeResponseDto {
  @ApiProperty({ example: 'uuid-sub' })
  id: string;

  @ApiProperty({ example: 'uuid-user' })
  userId: string;

  @ApiProperty({ example: 'ACTIVE', enum: ['ACTIVE', 'PAST_DUE', 'EXPIRED', 'CANCELLED'] })
  status: string;

  @ApiProperty({ type: SubscriptionPlanResponseDto })
  plan: SubscriptionPlanResponseDto;

  @ApiProperty({ example: '2026-09-02T12:00:00.000Z' })
  currentPeriodStart: Date;

  @ApiPropertyOptional({ example: '2026-10-02T12:00:00.000Z' })
  currentPeriodEnd?: Date | null;

  @ApiProperty({ example: false })
  cancelAtPeriodEnd: boolean;

  @ApiProperty({ example: '2026-09-02T12:00:00.000Z' })
  lastVerifiedAt: Date;

  @ApiProperty({
    description: 'Droits et quotas effectifs applicables au compte',
    example: {
      TASKS_UNLIMITED: true,
      REMINDERS: true,
      RECURRENCES: true,
      FAR_ACCOUNTS_LIMIT: null,
      DEBTS_ACTIVE_LIMIT: null,
      ADVANCED_REPORTS: true,
      CLOUD_SYNC: true,
      MAX_DEVICES: 5,
      CLOUD_BACKUP: true,
      EXPORT_DATA: true,
      AI_ASSISTANT: true,
    },
  })
  entitlements: Record<string, any>;
}

export class CheckoutResponseDto {
  @ApiProperty({ example: 'https://checkout.fedapay.com/pay/token...' })
  paymentUrl: string;

  @ApiProperty({ example: 'fedapay_tx_12345' })
  transactionId: string;

  @ApiProperty({ example: 'PENDING' })
  status: string;
}
