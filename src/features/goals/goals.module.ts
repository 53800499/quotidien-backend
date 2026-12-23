import { Module } from '@nestjs/common';
import { PrismaModule } from '../../prisma/prisma.module';
import { GoalsController } from './goals.controller';
import { GoalsService } from './services/goals.service';
import { GoalProgressEngineService } from './services/goal-progress-engine.service';
import { GoalCopilotService } from './services/goal-copilot.service';
import { FinanceGoalAdapter } from './adapters/finance-goal.adapter';
import { DebtGoalAdapter } from './adapters/debt-goal.adapter';
import { ProjectGoalAdapter } from './adapters/project-goal.adapter';
import { HabitGoalAdapter } from './adapters/habit-goal.adapter';

@Module({
  imports: [PrismaModule],
  controllers: [GoalsController],
  providers: [
    FinanceGoalAdapter,
    DebtGoalAdapter,
    ProjectGoalAdapter,
    HabitGoalAdapter,
    GoalProgressEngineService,
    GoalCopilotService,
    GoalsService,
  ],
  exports: [
    GoalsService,
    GoalProgressEngineService,
    GoalCopilotService,
  ],
})
export class GoalsModule {}
