import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { Goal, GoalMilestone, Task } from '@prisma/client';
import { AdapterProgressResult } from '../dto/goals.dto';

export type ProjectMilestoneInput = Pick<
  GoalMilestone,
  'id' | 'weight' | 'isCompleted' | 'linkedTaskId' | 'deletedAt'
>;

export type ProjectTaskInput = Pick<
  Task,
  'id' | 'listId' | 'status' | 'deletedAt'
>;

/**
 * Adaptateur Projet déterministe & anti-doublon.
 * - Calcule la progression depuis les jalons validés (`goal_milestones`, pondérés par `weight`).
 * - Si `linkedTaskListId` est configuré, inclut aussi les tâches du dossier lié,
 *   en EXCLUANT strictement toute tâche déjà référencée par un jalon (`linkedTaskId`) afin d'éviter tout double comptage.
 */
@Injectable()
export class ProjectGoalAdapter {
  evaluate(
    goal: Goal,
    milestones: ProjectMilestoneInput[],
    tasks: ProjectTaskInput[],
  ): AdapterProgressResult {
    const activeMilestones = milestones.filter((m) => m.deletedAt === null);
    const linkedTaskIds = new Set<string>(
      activeMilestones
        .map((m) => m.linkedTaskId)
        .filter((id): id is string => Boolean(id)),
    );

    const unlinkedTasks = goal.linkedTaskListId
      ? tasks.filter(
          (t) =>
            t.deletedAt === null &&
            t.listId === goal.linkedTaskListId &&
            t.status !== 'CANCELLED' &&
            !linkedTaskIds.has(t.id),
        )
      : [];

    let totalWeight = 0;
    let completedWeight = 0;
    const fingerprintTokens: string[] = [];

    for (const m of activeMilestones) {
      const w = Math.max(1, m.weight);
      totalWeight += w;
      if (m.isCompleted) {
        completedWeight += w;
        fingerprintTokens.push(`m:${m.id}:${w}`);
      }
    }

    for (const t of unlinkedTasks) {
      totalWeight += 1;
      if (t.status === 'COMPLETED') {
        completedWeight += 1;
        fingerprintTokens.push(`t:${t.id}:1`);
      }
    }

    const effectiveTarget =
      totalWeight > 0 ? totalWeight : Math.max(1, Number(goal.targetValue));

    const sourceFingerprint = createHash('sha256')
      .update(fingerprintTokens.sort().join('|'))
      .digest('hex')
      .slice(0, 24);

    return {
      currentValue: completedWeight,
      effectiveTargetValue: effectiveTarget,
      isVerified: true,
      contributingCount: fingerprintTokens.length,
      sourceFingerprint,
      details: {
        milestonesTotal: activeMilestones.length,
        milestonesCompleted: activeMilestones.filter((m) => m.isCompleted).length,
        unlinkedTasksTotal: unlinkedTasks.length,
        unlinkedTasksCompleted: unlinkedTasks.filter(
          (t) => t.status === 'COMPLETED',
        ).length,
        deduplicatedLinkedTasksCount: linkedTaskIds.size,
      },
    };
  }
}
