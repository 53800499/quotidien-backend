import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { SubscriptionController } from './subscription.controller';
import { AdminSubscriptionController } from './admin-subscription.controller';
import { SubscriptionService } from './subscription.service';
import { AdminSubscriptionService } from './services/admin-subscription.service';
import { FedaPayService } from './services/fedapay.service';
import { EntitlementGuard } from './guards/entitlement.guard';
import { SuperAdminGuard } from '../auth/guards/super-admin.guard';

@Module({
  imports: [PrismaModule],
  controllers: [SubscriptionController, AdminSubscriptionController],
  providers: [
    SubscriptionService,
    AdminSubscriptionService,
    FedaPayService,
    EntitlementGuard,
    SuperAdminGuard,
  ],
  exports: [SubscriptionService, AdminSubscriptionService, EntitlementGuard, FedaPayService],
})
export class SubscriptionModule {}
