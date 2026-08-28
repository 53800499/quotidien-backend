import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsArray, IsNotEmpty, IsObject, IsOptional, IsString, ValidateNested } from 'class-validator';
import { Type } from 'class-transformer';

export class SyncOperationItemDto {
  @ApiProperty({ description: 'ID unique de l\'opération généré par le client Flutter', example: '550e8400-e29b-41d4-a716-446655440000' })
  @IsString()
  @IsNotEmpty()
  operationId: string;

  @ApiProperty({ description: 'Nom de l\'entité (transaction, account, category, debt, debt_payment, task, person, etc.)', example: 'transaction' })
  @IsString()
  @IsNotEmpty()
  entity: string;

  @ApiProperty({ description: 'ID de l\'entité cible', example: 'tx_12345' })
  @IsString()
  @IsNotEmpty()
  entityId: string;

  @ApiProperty({ description: 'Type d\'opération (CREATE, UPDATE, DELETE, EVENT)', example: 'CREATE' })
  @IsString()
  @IsNotEmpty()
  operation: string;

  @ApiProperty({ description: 'Clé d\'idempotence unique garantissant zéro duplication', example: 'tx_12345_create_v1' })
  @IsString()
  @IsNotEmpty()
  idempotencyKey: string;

  @ApiProperty({ description: 'Payload JSON des attributs de l\'entité' })
  @IsObject()
  data: Record<string, any>;

  @ApiPropertyOptional({ description: 'Horodatage client de l\'opération', example: '2026-08-28T14:30:00.000Z' })
  @IsOptional()
  @IsString()
  clientTimestamp?: string;
}

export class SyncPushDto {
  @ApiProperty({ description: 'Identifiant unique de l\'appareil émetteur', example: 'dev_pixel7_uuid' })
  @IsString()
  @IsNotEmpty()
  deviceId: string;

  @ApiProperty({ description: 'Lot d\'opérations ordonnées', type: [SyncOperationItemDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => SyncOperationItemDto)
  operations: SyncOperationItemDto[];
}

export class SyncPushResponseItemDto {
  @ApiProperty()
  operationId: string;

  @ApiProperty()
  status: 'PROCESSED' | 'CONFLICT' | 'FAILED';

  @ApiPropertyOptional()
  serverSeq?: string;

  @ApiPropertyOptional()
  message?: string;
}

export class SyncPushResponseDto {
  @ApiProperty({ type: [SyncPushResponseItemDto] })
  processed: SyncPushResponseItemDto[];

  @ApiProperty({ type: [SyncPushResponseItemDto] })
  conflicts: SyncPushResponseItemDto[];

  @ApiProperty({ type: [SyncPushResponseItemDto] })
  failed: SyncPushResponseItemDto[];
}
