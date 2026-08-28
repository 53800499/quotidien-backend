import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsNumber, IsOptional, IsString } from 'class-validator';
import { AccountType, CategoryType, TransactionType } from '@prisma/client';

export class CreateAccountDto {
  @ApiProperty({ description: 'ID unique du compte (UUID)', example: 'acc_12345' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ description: 'Nom du compte', example: 'Portefeuille Espèces' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ enum: AccountType, default: AccountType.CHECKING })
  @IsEnum(AccountType)
  type: AccountType;

  @ApiPropertyOptional({ example: 'XOF', default: 'XOF' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiPropertyOptional({ description: 'Solde initial en unités entières', example: 50000, default: 0 })
  @IsOptional()
  @IsNumber()
  initialBalance?: number;
}

export class CreateCategoryDto {
  @ApiProperty({ description: 'ID unique de la catégorie', example: 'cat_12345' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ description: 'Libellé de la catégorie', example: 'Alimentation & Restaurants' })
  @IsString()
  @IsNotEmpty()
  name: string;

  @ApiProperty({ enum: CategoryType, default: CategoryType.EXPENSE })
  @IsEnum(CategoryType)
  type: CategoryType;

  @ApiPropertyOptional({ description: 'ID de la catégorie parente' })
  @IsOptional()
  @IsString()
  parentId?: string;

  @ApiPropertyOptional({ example: 'fastfood_outlined' })
  @IsOptional()
  @IsString()
  icon?: string;

  @ApiPropertyOptional({ example: '0xFFFF5252' })
  @IsOptional()
  @IsString()
  color?: string;
}

export class CreateTransactionDto {
  @ApiProperty({ description: 'ID unique de la transaction (UUID)', example: 'tx_12345' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ description: 'ID du compte source', example: 'acc_12345' })
  @IsString()
  @IsNotEmpty()
  accountId: string;

  @ApiPropertyOptional({ description: 'ID du compte destination (si transfert)' })
  @IsOptional()
  @IsString()
  destinationAccountId?: string;

  @ApiPropertyOptional({ description: 'ID de la catégorie' })
  @IsOptional()
  @IsString()
  categoryId?: string;

  @ApiProperty({ enum: TransactionType })
  @IsEnum(TransactionType)
  type: TransactionType;

  @ApiProperty({ description: 'Montant en unités entières (ex: 2500 pour 2 500 FCFA)', example: 2500 })
  @IsNumber()
  amount: number;

  @ApiPropertyOptional({ example: 'XOF', default: 'XOF' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiProperty({ description: 'Date de la transaction ISO8601', example: '2026-08-28T12:00:00.000Z' })
  @IsString()
  @IsNotEmpty()
  transactionDate: string;

  @ApiPropertyOptional({ description: 'Description', example: 'Déjeuner au restaurant' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Note libre' })
  @IsOptional()
  @IsString()
  note?: string;
}

export class CreateBudgetDto {
  @ApiProperty({ example: 'bud_12345' })
  @IsString()
  @IsNotEmpty()
  id: string;

  @ApiProperty({ example: 'cat_food' })
  @IsString()
  @IsNotEmpty()
  categoryId: string;

  @ApiProperty({ example: 100000 })
  @IsNumber()
  amount: number;

  @ApiPropertyOptional({ example: 'XOF', default: 'XOF' })
  @IsOptional()
  @IsString()
  currency?: string;

  @ApiProperty({ example: '2026-08-01T00:00:00.000Z' })
  @IsString()
  startDate: string;

  @ApiProperty({ example: '2026-08-31T23:59:59.000Z' })
  @IsString()
  endDate: string;

  @ApiPropertyOptional({ example: 80, default: 80 })
  @IsOptional()
  @IsNumber()
  alertThreshold?: number;
}
