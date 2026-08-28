import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { RegisterDeviceDto } from './dto/device.dto';

@Injectable()
export class DevicesService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Enregistrer ou mettre à jour un terminal pour un utilisateur
   */
  async registerDevice(userId: string, dto: RegisterDeviceDto) {
    return this.prisma.device.upsert({
      where: { id: dto.deviceId },
      create: {
        id: dto.deviceId,
        userId,
        deviceName: dto.deviceName,
        deviceType: dto.deviceType,
        appVersion: dto.appVersion,
        pushToken: dto.pushToken,
        lastSyncAt: new Date(),
      },
      update: {
        userId,
        deviceName: dto.deviceName ?? undefined,
        deviceType: dto.deviceType ?? undefined,
        appVersion: dto.appVersion ?? undefined,
        pushToken: dto.pushToken ?? undefined,
        lastSyncAt: new Date(),
      },
    });
  }

  /**
   * Liste des appareils associés à l'utilisateur
   */
  async getUserDevices(userId: string) {
    return this.prisma.device.findMany({
      where: { userId },
      orderBy: { lastSyncAt: 'desc' },
    });
  }

  /**
   * Mise à jour du token push
   */
  async updatePushToken(userId: string, deviceId: string, pushToken: string) {
    return this.prisma.device.updateMany({
      where: { id: deviceId, userId },
      data: { pushToken, updatedAt: new Date() },
    });
  }
}
