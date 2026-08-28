import { Controller, Post, Body, Get, Patch, Param, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { DevicesService } from './devices.service';
import { RegisterDeviceDto, UpdatePushTokenDto } from './dto/device.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Devices & Echo Cancellation')
@Controller('devices')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class DevicesController {
  constructor(private readonly devicesService: DevicesService) {}

  @Post('register')
  @ApiOperation({ summary: 'Enregistrer ou mettre à jour un terminal mobile' })
  @ApiResponse({ status: 200, description: 'Appareil enregistré avec succès' })
  async registerDevice(
    @CurrentUser('id') userId: string,
    @Body() dto: RegisterDeviceDto,
  ) {
    return this.devicesService.registerDevice(userId, dto);
  }

  @Get()
  @ApiOperation({ summary: 'Lister tous les appareils enregistrés pour l\'utilisateur' })
  async getUserDevices(@CurrentUser('id') userId: string) {
    return this.devicesService.getUserDevices(userId);
  }

  @Patch(':id/push-token')
  @ApiOperation({ summary: 'Mettre à jour le token push d\'un appareil' })
  async updatePushToken(
    @CurrentUser('id') userId: string,
    @Param('id') deviceId: string,
    @Body() dto: UpdatePushTokenDto,
  ) {
    return this.devicesService.updatePushToken(userId, deviceId, dto.pushToken);
  }
}
