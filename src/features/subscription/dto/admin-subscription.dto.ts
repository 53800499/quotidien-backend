import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

export class AdminListSubscriptionsQueryDto {
  @ApiPropertyOptional({ description: 'Recherche par nom, email ou téléphone' })
  @IsOptional()
  @IsString()
  search?: string;

  @ApiPropertyOptional({
    description: 'Filtrer par code de plan (ALL, PAID, FREE, PREMIUM_MONTHLY, PREMIUM_YEARLY)',
    default: 'ALL',
  })
  @IsOptional()
  @IsString()
  planCode?: string;

  @ApiPropertyOptional({
    description: 'Filtrer par statut (ALL, ACTIVE, EXPIRED, CANCELLED, PAST_DUE)',
    default: 'ALL',
  })
  @IsOptional()
  @IsString()
  status?: string;

  @ApiPropertyOptional({
    description: 'Afficher uniquement les abonnés payants (true/false)',
    default: 'false',
  })
  @IsOptional()
  @IsString()
  onlySubscribers?: string;

  @ApiPropertyOptional({ description: 'Numéro de page', default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number = 1;

  @ApiPropertyOptional({ description: 'Nombre d\'éléments par page', default: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number = 50;
}

export class GrantSubscriptionDto {
  @ApiPropertyOptional({ description: 'ID de l\'utilisateur cible' })
  @IsOptional()
  @IsString()
  userId?: string;

  @ApiPropertyOptional({ description: 'Email de l\'utilisateur cible (alternative à userId)' })
  @IsOptional()
  @IsEmail({}, { message: 'Adresse email invalide' })
  userEmail?: string;

  @ApiProperty({
    description: 'Code du forfait à octroyer',
    example: 'PREMIUM_MONTHLY',
  })
  @IsString()
  @IsNotEmpty({ message: 'Le code du forfait est requis' })
  planCode: string;

  @ApiPropertyOptional({
    description: 'Durée personnalisée en jours (si omis, utilise la durée par défaut du plan)',
    example: 30,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3650)
  durationDays?: number;

  @ApiPropertyOptional({
    description: 'Montant payé en XOF (0 pour un abonnement offert)',
    example: 1000,
  })
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount?: number;

  @ApiPropertyOptional({
    description: 'Note ou motif de l\'octroi manuel',
    example: 'Paiement Mobile Money vérifié manuellement',
  })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({
    description: 'Enregistrer un paiement MANUAL dans l\'historique',
    default: true,
  })
  @IsOptional()
  @IsBoolean()
  recordPayment?: boolean = true;
}

export class RevokeSubscriptionDto {
  @ApiPropertyOptional({ description: 'Motif de la révocation' })
  @IsOptional()
  @IsString()
  note?: string;
}
