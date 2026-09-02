import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { SubscriptionController } from './subscription.controller';
import { SubscriptionService } from './subscription.service';
import { FedaPayService } from './services/fedapay.service';
import { EntitlementGuard } from './guards/entitlement.guard';

@Module({
  imports: [PrismaModule],
  controllers: [SubscriptionController],
  providers: [SubscriptionService, FedaPayService, EntitlementGuard],
  exports: [SubscriptionService, EntitlementGuard, FedaPayService],
})
export class SubscriptionModule {}
