import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class RegisterDeviceDto {
  @ApiProperty({ description: 'Identifiant unique du terminal mobile (UUID)', example: '550e8400-e29b-41d4-a716-446655440000' })
  @IsString()
  @IsNotEmpty({ message: 'L\'identifiant de l\'appareil est obligatoire' })
  deviceId: string;

  @ApiPropertyOptional({ description: 'Nom convivial de l\'appareil', example: 'Google Pixel 7 Pro' })
  @IsOptional()
  @IsString()
  deviceName?: string;

  @ApiPropertyOptional({ description: 'Système d\'exploitation (android, ios, web)', example: 'android' })
  @IsOptional()
  @IsString()
  deviceType?: string;

  @ApiPropertyOptional({ description: 'Version de l\'application mobile installée', example: '1.0.0' })
  @IsOptional()
  @IsString()
  appVersion?: string;

  @ApiPropertyOptional({ description: 'Token Push pour les notifications distantes (FCM / APNs)' })
  @IsOptional()
  @IsString()
  pushToken?: string;
}

export class UpdatePushTokenDto {
  @ApiProperty({ description: 'Nouveau token push' })
  @IsString()
  @IsNotEmpty()
  pushToken: string;
}
