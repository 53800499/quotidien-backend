import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { AdminSubscriptionService } from './services/admin-subscription.service';
import {
  AdminListSubscriptionsQueryDto,
  GrantSubscriptionDto,
  RevokeSubscriptionDto,
} from './dto/admin-subscription.dto';

@ApiTags('Admin - Subscriptions')
@ApiBearerAuth('JWT-auth')
@UseGuards(JwtAuthGuard, SuperAdminGuard)
@Controller('admin/subscriptions')
export class AdminSubscriptionController {
  constructor(private readonly adminSubscriptionService: AdminSubscriptionService) {}

  @Get('stats')
  @ApiOperation({ summary: 'KPIs globaux des abonnements et revenus (Super Admin)' })
  @ApiResponse({ status: 200, description: 'Statistiques globales' })
  async getStats() {
    return this.adminSubscriptionService.getStats();
  }

  @Get()
  @ApiOperation({ summary: 'Lister les utilisateurs et leurs abonnements avec filtres (Super Admin)' })
  @ApiResponse({ status: 200, description: 'Liste paginée des utilisateurs et abonnements' })
  async listSubscriptions(@Query() query: AdminListSubscriptionsQueryDto) {
    return this.adminSubscriptionService.listUsersWithSubscriptions(query);
  }

  @Post('grant')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Octroyer manuellement un abonnement à un utilisateur (Super Admin)' })
  @ApiResponse({ status: 200, description: 'Abonnement octroyé avec succès' })
  async grantSubscription(
    @CurrentUser() adminUser: any,
    @Body() dto: GrantSubscriptionDto,
  ) {
    return this.adminSubscriptionService.grantSubscription(adminUser, dto);
  }

  @Post(':userId/revoke')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Révoquer l\'abonnement d\'un utilisateur et le repasser en Gratuit (Super Admin)' })
  @ApiResponse({ status: 200, description: 'Abonnement révoqué avec succès' })
  async revokeSubscription(
    @CurrentUser() adminUser: any,
    @Param('userId') userId: string,
    @Body() dto: RevokeSubscriptionDto,
  ) {
    return this.adminSubscriptionService.revokeSubscription(adminUser, userId, dto);
  }
}
