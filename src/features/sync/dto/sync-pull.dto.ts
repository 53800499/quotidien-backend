import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString } from 'class-validator';

export class SyncPullQueryDto {
  @ApiPropertyOptional({ description: 'Curseur séquentiel (serverSeq)', example: '100' })
  @IsOptional()
  @IsString()
  cursor?: string;

  @ApiPropertyOptional({ description: 'Identifiant de l\'appareil demandeur pour Echo Cancellation', example: 'dev_pixel7_uuid' })
  @IsOptional()
  @IsString()
  deviceId?: string;

  @ApiPropertyOptional({ description: 'Taille maximale du lot de changements', example: '50', default: '50' })
  @IsOptional()
  @IsString()
  limit?: string;
}

export class SyncChangeItemDto {
  @ApiProperty()
  serverSeq: string;

  @ApiProperty()
  entity: string;

  @ApiProperty()
  entityId: string;

  @ApiProperty()
  operation: string;

  @ApiProperty()
  data: Record<string, any>;

  @ApiProperty()
  serverTimestamp: Date;
}

export class SyncPullResponseDto {
  @ApiProperty({ type: [SyncChangeItemDto] })
  changes: SyncChangeItemDto[];

  @ApiPropertyOptional({ description: 'Prochain curseur séquentiel' })
  nextCursor?: string;

  @ApiProperty()
  hasMore: boolean;
}
