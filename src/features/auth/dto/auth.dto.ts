import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsOptional, IsString, MinLength } from 'class-validator';

export class RegisterDto {
  @ApiPropertyOptional({ description: 'ID client local (UUID)', example: '550e8400-e29b-41d4-a716-446655440000' })
  @IsOptional()
  @IsString()
  id?: string;

  @ApiProperty({ description: 'Nom complet de l\'utilisateur', example: 'Alexandre Kouassi' })
  @IsString()
  @IsNotEmpty({ message: 'Le nom est obligatoire' })
  name: string;

  @ApiPropertyOptional({ description: 'Adresse email', example: 'alex@quotidien.app' })
  @IsOptional()
  @IsEmail({}, { message: 'Format d\'email invalide' })
  email?: string;

  @ApiPropertyOptional({ description: 'Numéro de téléphone', example: '+22997000000' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiProperty({ description: 'Mot de passe (minimum 6 caractères)', example: 'MotDePasseSecret123!' })
  @IsString()
  @MinLength(6, { message: 'Le mot de passe doit contenir au moins 6 caractères' })
  password: string;

  @ApiPropertyOptional({ description: 'Devise par défaut', example: 'XOF', default: 'XOF' })
  @IsOptional()
  @IsString()
  defaultCurrency?: string;

  @ApiPropertyOptional({ description: 'Fuseau horaire', example: 'Africa/Porto-Novo', default: 'Africa/Porto-Novo' })
  @IsOptional()
  @IsString()
  timezone?: string;
}

export class LoginDto {
  @ApiPropertyOptional({ description: 'Email de connexion', example: 'alex@quotidien.app' })
  @IsOptional()
  @IsEmail({}, { message: 'Format d\'email invalide' })
  email?: string;

  @ApiPropertyOptional({ description: 'Numéro de téléphone de connexion', example: '+22997000000' })
  @IsOptional()
  @IsString()
  phone?: string;

  @ApiProperty({ description: 'Mot de passe', example: 'MotDePasseSecret123!' })
  @IsString()
  @IsNotEmpty({ message: 'Le mot de passe est obligatoire' })
  password: string;

  @ApiPropertyOptional({ description: 'ID du terminal émetteur', example: 'dev_pixel7_uuid' })
  @IsOptional()
  @IsString()
  deviceId?: string;
}

export class RefreshTokenDto {
  @ApiProperty({ description: 'Refresh token reçu lors du login', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' })
  @IsString()
  @IsNotEmpty({ message: 'Le refresh token est requis' })
  refreshToken: string;
}

export class UserProfileResponseDto {
  @ApiProperty({ example: '550e8400-e29b-41d4-a716-446655440000' })
  id: string;

  @ApiProperty({ example: 'Alexandre Kouassi' })
  name: string;

  @ApiPropertyOptional({ example: 'alex@quotidien.app' })
  email?: string;

  @ApiPropertyOptional({ example: '+22997000000' })
  phone?: string;

  @ApiProperty({ example: 'USER', enum: ['USER', 'SUPER_ADMIN'] })
  role: string;

  @ApiProperty({ example: 'XOF' })
  defaultCurrency: string;

  @ApiProperty({ example: 'Africa/Porto-Novo' })
  timezone: string;

  @ApiProperty({ example: '2026-08-28T14:30:00.000Z' })
  createdAt: Date;
}

export class AuthResponseDto {
  @ApiProperty({ description: 'Access token JWT (courte durée)' })
  accessToken: string;

  @ApiProperty({ description: 'Refresh token JWT (longue durée)' })
  refreshToken: string;

  @ApiProperty({ description: 'Profil de l\'utilisateur connecté', type: UserProfileResponseDto })
  user: UserProfileResponseDto;
}
