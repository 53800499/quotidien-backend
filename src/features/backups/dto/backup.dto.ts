import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsNumber, IsObject, IsOptional, IsString } from 'class-validator';

export class CreateBackupMetadataDto {
  @ApiProperty({ description: 'Nom du fichier archive .quotidien', example: 'monquotidien_backup_20260828.quotidien' })
  @IsString()
  @IsNotEmpty()
  fileName: string;

  @ApiProperty({ description: 'Taille du fichier en octets', example: 45120 })
  @IsNumber()
  fileSize: number;

  @ApiProperty({ description: 'Empreinte de contrôle SHA-256 de l\'archive chiffrée', example: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855' })
  @IsString()
  @IsNotEmpty()
  checksumSha: string;

  @ApiPropertyOptional({ description: 'Version du schéma exporté', example: 4, default: 4 })
  @IsOptional()
  @IsNumber()
  schemaVersion?: number;

  @ApiPropertyOptional({ description: 'ID de l\'appareil ayant généré la sauvegarde' })
  @IsOptional()
  @IsString()
  deviceId?: string;

  @ApiPropertyOptional({ description: 'Résumé des entités contenues dans l\'archive' })
  @IsOptional()
  @IsObject()
  summary?: Record<string, any>;
}
