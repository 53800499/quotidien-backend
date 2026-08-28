import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString } from 'class-validator';
import { DebtType, DebtStatus } from '@prisma/client';

export class CreatePersonDto {
  @ApiProperty({ description: 'ID unique du contact (UUID)', example: 'per_12345' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ description: 'Nom complet du contact', example: 'Moussa Traoré' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiPropertyOptional({ example: '+22997123456' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiPropertyOptional({ example: 'moussa@example.com' })
  @IsOptional()
  @IsString()
  email?: string;

  @ApiPropertyOptional({ example: '0xFF4CAF50' })
  @IsOptional()
  @IsString()
  avatarColor?: string;

  @ApiPropertyOptional({ example: 'Collègue de bureau' })
  @IsOptional()
  @IsString()
  notes?: string;
}

export class CreateDebtDto {
  @ApiProperty({ description: 'ID unique de la dette (UUID)', example: 'debt_12345' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ description: 'ID du contact associé', example: 'per_12345' })
  @IsString()
  @IsNotEmpty()
  personId: string;

  @ApiProperty({ enum: DebtType, description: 'LENT (Créance) ou BORROWED (Dette)' })
  @IsEnum(DebtType)
  type: DebtType;

  @ApiProperty({ description: 'Montant total', example: 100000 })
  @IsNumber()
  totalAmount: number;

  @ApiPropertyOptional({ example: 'XOF', default: 'XOF' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ description: 'Date d\'échéance ISO8601', example: '2026-09-30T00:00:00.000Z' })
  @IsOptional()
  @IsString()
  dueDate?: string;

  @ApiPropertyOptional({ description: 'Description de la dette' })
  @IsOptional()
  @IsString()
  description?: string;
}

export class CreateDebtPaymentDto {
  @ApiProperty({ description: 'ID unique du remboursement (UUID)', example: 'pay_12345' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ description: 'ID de la dette associée', example: 'debt_12345' })
  @IsString()
  @IsNotEmpty()
  debtId: string;

  @ApiProperty({ description: 'Montant remboursé', example: 25000 })
  @IsNumber()
  amount: number;

  @ApiPropertyOptional({ example: 'XOF', default: 'XOF' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiProperty({ description: 'Date du versement ISO8601', example: '2026-08-28T14:00:00.000Z' })
  @IsString()
  @IsNotEmpty()
  paymentDate: string;

  @ApiPropertyOptional({ description: 'Note libre' })
  @IsOptional()
  @IsString()
  note?: string;

  @ApiPropertyOptional({ description: 'ID de la transaction FAR liée' })
  @IsOptional()
  @IsString()
  farTransactionId?: string;

  @ApiPropertyOptional({ description: 'ID du compte financier débité/crédité' })
  @IsOptional()
  @IsString()
  farAccountId?: string;
}
