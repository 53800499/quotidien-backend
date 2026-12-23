import { Injectable } from '@nestjs/common';
import { createHash } from 'crypto';
import { CalendarEvent, Goal, GoalProgressLog } from '@prisma/client';
import { AdapterProgressResult } from '../dto/goals.dto';

export type HabitLogInput = Pick<
  GoalProgressLog,
  'id' | 'logType' | 'deltaValue' | 'periodKey' | 'sourceEntity' | 'sourceEntityId' | 'loggedAt'
>;

export type HabitEventInput = Pick<
  CalendarEvent,
  'id' | 'category' | 'startAt' | 'deletedAt'
>;

/**
 * Adaptateur Habitudes déterministe & anti-doublon.
 * - Compte les occurrences réalisées (`HABIT_OCCURRENCE`) + événements Agenda réalisés de la catégorie liée.
 * - Déduplication stricte par clé canonique (sourceEntity:sourceEntityId ou date YYYY-MM-DD) :
 *   une même journée/occurrence ne peut jamais être comptée deux fois.
 */
@Injectable()
export class HabitGoalAdapter {
  evaluate(
    goal: Goal,
    logs: HabitLogInput[],
    calendarEvents: HabitEventInput[],
    asOfDate: Date = new Date(),
  ): AdapterProgressResult {
    const seenKeys = new Set<string>();
    let totalOccurrences = 0;

    // 1. Occurrences explicites enregistrées via HABIT_OCCURRENCE
    for (const log of logs) {
      if (log.logType !== 'HABIT_OCCURRENCE') continue;
      const loggedAt = new Date(log.loggedAt);
      if (loggedAt < goal.startDate || loggedAt > goal.targetDate) continue;

      const dayKey = log.periodKey || loggedAt.toISOString().slice(0, 10);
      const dedupKey =
        log.sourceEntity && log.sourceEntityId
          ? `${log.sourceEntity}:${log.sourceEntityId}`
          : `day:${dayKey}`;

      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      const delta = Math.max(1, Number(log.deltaValue) || 1);
      totalOccurrences += delta;
    }

    // 2. Événements Agenda passés correspondant à la catégorie liée (non déjà comptés ce jour)
    if (goal.linkedEventCategoryId) {
      for (const ev of calendarEvents) {
        if (ev.deletedAt !== null) continue;
        if (ev.category !== goal.linkedEventCategoryId) continue;
        const startAt = new Date(ev.startAt);
        if (startAt < goal.startDate || startAt > goal.targetDate) continue;
        if (startAt > asOfDate) continue; // Les événements futurs ne sont pas encore réalisés

        const dayKey = startAt.toISOString().slice(0, 10);
        const eventKey = `EVENT:${ev.id}`;
        const dayDedupKey = `day:${dayKey}`;
        if (seenKeys.has(eventKey) || seenKeys.has(dayDedupKey)) continue;

        seenKeys.add(eventKey);
        seenKeys.add(dayDedupKey);
        totalOccurrences += 1;
      }
    }

    const sourceFingerprint = createHash('sha256')
      .update(Array.from(seenKeys).sort().join('|'))
      .digest('hex')
      .slice(0, 24);

    return {
      currentValue: totalOccurrences,
      effectiveTargetValue: Math.max(1, Number(goal.targetValue)),
      isVerified: Boolean(goal.linkedEventCategoryId) || logs.length > 0,
      contributingCount: seenKeys.size,
      sourceFingerprint,
      details: {
        uniqueOccurrencesCount: seenKeys.size,
        linkedEventCategoryId: goal.linkedEventCategoryId,
      },
    };
  }
}
