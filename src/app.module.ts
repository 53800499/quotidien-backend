import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaModule } from './prisma/prisma.module';
import { HealthModule } from './health/health.module';
import { AuthModule } from './features/auth/auth.module';
import { DevicesModule } from './features/devices/devices.module';
import { SyncModule } from './features/sync/sync.module';
import { FarModule } from './features/far/far.module';
import { DebtModule } from './features/debt/debt.module';
import { TaskModule } from './features/task/task.module';
import { BackupsModule } from './features/backups/backups.module';
import { SubscriptionModule } from './features/subscription/subscription.module';
import { AgendaModule } from './features/agenda/agenda.module';
import { GoalsModule } from './features/goals/goals.module';
import { RateLimitGuard } from './common/guards/rate-limit.guard';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
    }),
    PrismaModule,
    HealthModule,
    AuthModule,
    DevicesModule,
    SyncModule,
    FarModule,
    DebtModule,
    TaskModule,
    BackupsModule,
    SubscriptionModule,
    AgendaModule,
    GoalsModule,
  ],
  controllers: [AppController],
  providers: [
    AppService,
    {
      provide: APP_GUARD,
      useClass: RateLimitGuard,
    },
  ],
})
export class AppModule {}
