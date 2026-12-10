import { Injectable, ConflictException, UnauthorizedException, NotFoundException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import { UserRole } from '@prisma/client';
import { PrismaService } from '../../prisma/prisma.service';
import { RegisterDto, LoginDto, RefreshTokenDto, AuthResponseDto } from './dto/auth.dto';
import { isSuperAdminEmail } from './constants/super-admin.constant';

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * Inscription d'un nouvel utilisateur
   */
  async register(dto: RegisterDto): Promise<AuthResponseDto> {
    if (!dto.email && !dto.phone) {
      throw new ConflictException('Veuillez fournir un email ou un numéro de téléphone');
    }

    if (dto.email) {
      const existingEmail = await this.prisma.user.findUnique({
        where: { email: dto.email.toLowerCase().trim() },
      });
      if (existingEmail) {
        throw new ConflictException('Cette adresse email est déjà associée à un compte');
      }
    }

    if (dto.phone) {
      const existingPhone = await this.prisma.user.findUnique({
        where: { phone: dto.phone.trim() },
      });
      if (existingPhone) {
        throw new ConflictException('Ce numéro de téléphone est déjà associé à un compte');
      }
    }

    const salt = await bcrypt.genSalt(10);
    const passwordHash = await bcrypt.hash(dto.password, salt);

    const normalizedEmail = dto.email?.toLowerCase().trim();
    const role = isSuperAdminEmail(normalizedEmail) ? UserRole.SUPER_ADMIN : UserRole.USER;

    const user = await this.prisma.user.create({
      data: {
        id: dto.id ?? undefined,
        name: dto.name.trim(),
        email: normalizedEmail,
        phone: dto.phone?.trim(),
        role,
        passwordHash,
        defaultCurrency: dto.defaultCurrency ?? 'XOF',
        timezone: dto.timezone ?? 'Africa/Porto-Novo',
      },
    });

    return this.generateTokensAndSession(user);
  }

  /**
   * Connexion utilisateur
   */
  async login(dto: LoginDto): Promise<AuthResponseDto> {
    if (!dto.email && !dto.phone) {
      throw new UnauthorizedException('Identifiants de connexion manquants');
    }

    const orConditions: Array<{ email?: string; phone?: string }> = [];
    if (dto.email) {
      orConditions.push({ email: dto.email.toLowerCase().trim() });
    }
    if (dto.phone) {
      orConditions.push({ phone: dto.phone.trim() });
    }

    const user = await this.prisma.user.findFirst({
      where: {
        OR: orConditions.length > 0 ? orConditions : undefined,
        deletedAt: null,
      },
    });

    if (!user || !user.passwordHash) {
      throw new UnauthorizedException('Identifiants incorrects');
    }

    const isMatch = await bcrypt.compare(dto.password, user.passwordHash);
    if (!isMatch) {
      throw new UnauthorizedException('Identifiants incorrects');
    }

    // Promotion automatique du Super Admin désigné si nécessaire
    let resolvedUser = user;
    if (isSuperAdminEmail(user.email) && user.role !== UserRole.SUPER_ADMIN) {
      resolvedUser = await this.prisma.user.update({
        where: { id: user.id },
        data: { role: UserRole.SUPER_ADMIN },
      });
    }

    // Si deviceId fourni, mettre à jour le timestamp
    if (dto.deviceId) {
      await this.prisma.device.upsert({
        where: { id: dto.deviceId },
        create: {
          id: dto.deviceId,
          userId: resolvedUser.id,
          lastSyncAt: new Date(),
        },
        update: {
          userId: resolvedUser.id,
          lastSyncAt: new Date(),
        },
      });
    }

    return this.generateTokensAndSession(resolvedUser);
  }

  /**
   * Rafraîchissement d'un token expiré via Refresh Token
   */
  async refresh(dto: RefreshTokenDto): Promise<{ accessToken: string; refreshToken: string }> {
    const session = await this.prisma.session.findUnique({
      where: { refreshToken: dto.refreshToken },
      include: { user: true },
    });

    if (!session || session.isRevoked || session.expiresAt < new Date()) {
      throw new UnauthorizedException('Session expirée ou révoquée. Veuillez vous reconnecter.');
    }

    // Révoquer l'ancienne session (rotation des tokens)
    await this.prisma.session.update({
      where: { id: session.id },
      data: { isRevoked: true },
    });

    // Générer de nouveaux tokens
    const tokens = await this.generateTokensAndSession(session.user);
    return {
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
    };
  }

  /**
   * Déconnexion et révocation de session
   */
  async logout(refreshToken: string): Promise<void> {
    await this.prisma.session.updateMany({
      where: { refreshToken },
      data: { isRevoked: true },
    });
  }

  /**
   * Génération de la paire Access/Refresh Token et enregistrement en DB
   */
  private async generateTokensAndSession(user: any): Promise<AuthResponseDto> {
    const resolvedRole = isSuperAdminEmail(user.email)
      ? UserRole.SUPER_ADMIN
      : (user.role ?? UserRole.USER);

    const payload = {
      sub: user.id,
      email: user.email,
      phone: user.phone,
      role: resolvedRole,
    };

    const accessToken = this.jwtService.sign(payload, {
      secret: this.configService.get<string>('JWT_SECRET') ?? 'dev-secret-key-monquotidien-jwt-2026',
      expiresIn: (this.configService.get<string>('JWT_EXPIRES_IN') ?? '7d') as any,
    });

    const refreshToken = this.jwtService.sign(payload, {
      secret: this.configService.get<string>('JWT_REFRESH_SECRET') ?? 'dev-refresh-secret-key-monquotidien-jwt-2026',
      expiresIn: (this.configService.get<string>('JWT_REFRESH_EXPIRES_IN') ?? '30d') as any,
    });

    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + 30);

    await this.prisma.session.create({
      data: {
        userId: user.id,
        refreshToken,
        expiresAt,
      },
    });

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        name: user.name,
        email: user.email,
        phone: user.phone,
        role: resolvedRole,
        defaultCurrency: user.defaultCurrency,
        timezone: user.timezone,
        createdAt: user.createdAt,
      },
    };
  }
}
