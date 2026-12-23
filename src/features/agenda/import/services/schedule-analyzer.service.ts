import { Injectable } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../../../prisma/prisma.service';
import {
  AnalyzedScheduleItem,
  FinancialSuggestion,
  RawExtractedScheduleItem,
} from '../dto/schedule-import.dto';

@Injectable()
export class ScheduleAnalyzerService {
  private static readonly DAY_TO_INDEX: Record<string, number> = {
    LUNDI: 1,
    MARDI: 2,
    MERCREDI: 3,
    JEUDI: 4,
    VENDREDI: 5,
    SAMEDI: 6,
    DIMANCHE: 7,
  };

  private static readonly DAY_LABELS: Record<number, string> = {
    1: 'Lundi',
    2: 'Mardi',
    3: 'Mercredi',
    4: 'Jeudi',
    5: 'Vendredi',
    6: 'Samedi',
    7: 'Dimanche',
  };

  private static readonly CATEGORY_COLORS: Record<string, string> = {
    MEETING: '0xFF6366F1',
    WORK: '0xFF3B82F6',
    PERSONAL: '0xFF10B981',
    HEALTH: '0xFFEC4899',
    FINANCE: '0xFFF59E0B',
    OTHER: '0xFF8B5CF6',
  };

  constructor(private readonly prisma: PrismaService) {}

  /**
   * Normalisation déterministe + détection des doublons + détection des conflits
   * + génération de suggestions financières (non destructives).
   */
  async analyze(
    userId: string,
    rawItems: RawExtractedScheduleItem[],
    referenceDateIso?: string,
  ): Promise<{
    items: AnalyzedScheduleItem[];
    summary: {
      totalDetected: number;
      duplicatesCount: number;
      conflictsCount: number;
      warningsCount: number;
    };
    financialSuggestions: FinancialSuggestion[];
  }> {
    const existingEvents = await this.prisma.calendarEvent.findMany({
      where: { userId, deletedAt: null },
      select: {
        id: true,
        title: true,
        startAt: true,
        endAt: true,
        isAllDay: true,
        recurrenceFrequency: true,
      },
    });

    const refDate = referenceDateIso ? new Date(referenceDateIso) : new Date();
    const mondayOfRefWeek = this.getMondayOfWeek(refDate);

    const analyzed: AnalyzedScheduleItem[] = [];
    let duplicatesCount = 0;
    let conflictsCount = 0;
    let warningsCount = 0;

    for (const raw of rawItems) {
      const warnings = [...(raw.warnings ?? [])];

      // 1. Résoudre la date cible
      let baseDate: Date;
      if (raw.date && /^\d{4}-\d{2}-\d{2}$/.test(raw.date)) {
        baseDate = new Date(`${raw.date}T00:00:00`);
      } else if (raw.dayOfWeek) {
        const key = raw.dayOfWeek.trim().toUpperCase();
        const targetWeekday = ScheduleAnalyzerService.DAY_TO_INDEX[key] ?? 1;
        baseDate = new Date(mondayOfRefWeek);
        baseDate.setDate(mondayOfRefWeek.getDate() + (targetWeekday - 1));
      } else {
        baseDate = new Date(
          refDate.getFullYear(),
          refDate.getMonth(),
          refDate.getDate(),
        );
        warnings.push('Date non détectée — positionnée à la date de référence');
      }

      // 2. Résoudre les heures de début et fin
      const isAllDay = Boolean(raw.isAllDay) || (!raw.startTime && !raw.endTime);
      let startAt: Date;
      let endAt: Date;

      if (isAllDay) {
        startAt = new Date(
          baseDate.getFullYear(),
          baseDate.getMonth(),
          baseDate.getDate(),
          0,
          0,
        );
        endAt = new Date(
          baseDate.getFullYear(),
          baseDate.getMonth(),
          baseDate.getDate(),
          23,
          59,
        );
      } else {
        const [sh, sm] = this.parseHHmm(raw.startTime, 8, 0);
        const [eh, em] = this.parseHHmm(raw.endTime, Math.min(23, sh + 1), sm);
        startAt = new Date(
          baseDate.getFullYear(),
          baseDate.getMonth(),
          baseDate.getDate(),
          sh,
          sm,
        );
        endAt = new Date(
          baseDate.getFullYear(),
          baseDate.getMonth(),
          baseDate.getDate(),
          eh,
          em,
        );
        if (endAt <= startAt) {
          endAt = new Date(startAt.getTime() + 60 * 60 * 1000);
          warnings.push('Heure de fin ajustée (+1h)');
        }
      }

      const category = (raw.category || 'WORK').toUpperCase();
      const color =
        ScheduleAnalyzerService.CATEGORY_COLORS[category] ?? '0xFF6366F1';
      const recurrenceFrequency = raw.recurrenceFrequency || 'NONE';

      // 3. Détection déterministe des doublons et conflits avec l'agenda existant
      let isDuplicate = false;
      let duplicateOfTitle: string | null = null;
      const conflictWith: string[] = [];

      const normalizedTitle = raw.title.trim().toLowerCase();

      for (const existing of existingEvents) {
        const sameDayOrRecurrence =
          this.isSameCalendarDay(existing.startAt, startAt) ||
          (existing.recurrenceFrequency === 'WEEKLY' &&
            recurrenceFrequency === 'WEEKLY' &&
            existing.startAt.getDay() === startAt.getDay());

        if (!sameDayOrRecurrence) continue;

        const existingStartMin =
          existing.startAt.getHours() * 60 + existing.startAt.getMinutes();
        const existingEndMin =
          existing.endAt.getHours() * 60 + existing.endAt.getMinutes();
        const candStartMin = startAt.getHours() * 60 + startAt.getMinutes();
        const candEndMin = endAt.getHours() * 60 + endAt.getMinutes();

        const sameTitle =
          existing.title.trim().toLowerCase() === normalizedTitle;
        const sameStart = Math.abs(existingStartMin - candStartMin) <= 15;

        if (sameTitle && sameStart) {
          isDuplicate = true;
          duplicateOfTitle = existing.title;
        } else if (
          !isAllDay &&
          !existing.isAllDay &&
          candStartMin < existingEndMin &&
          existingStartMin < candEndMin
        ) {
          conflictWith.push(
            `${existing.title} (${this.fmtTime(existing.startAt)}–${this.fmtTime(existing.endAt)})`,
          );
        }
      }

      if (isDuplicate) duplicatesCount++;
      if (conflictWith.length > 0) conflictsCount++;
      if (warnings.length > 0) warningsCount++;

      const jsDay = startAt.getDay(); // 0=Sun..6=Sat
      const isoDay = jsDay === 0 ? 7 : jsDay;

      analyzed.push({
        tempId: randomUUID(),
        title: raw.title.trim(),
        description: raw.description?.trim() || null,
        location: raw.location?.trim() || null,
        dayLabel: ScheduleAnalyzerService.DAY_LABELS[isoDay] ?? 'Jour',
        startAt: startAt.toISOString(),
        endAt: endAt.toISOString(),
        isAllDay,
        category,
        color,
        reminderMinutesBefore: 15,
        recurrenceFrequency,
        isDuplicate,
        duplicateOfTitle,
        hasConflict: conflictWith.length > 0,
        conflictWith,
        warnings,
        selectedByDefault: !isDuplicate,
      });
    }

    const financialSuggestions = this.buildFinancialSuggestions(analyzed);

    return {
      items: analyzed,
      summary: {
        totalDetected: analyzed.length,
        duplicatesCount,
        conflictsCount,
        warningsCount,
      },
      financialSuggestions,
    };
  }

  /**
   * Génère des suggestions budgétaires indirectes sans jamais créer de dépense automatiquement.
   */
  private buildFinancialSuggestions(
    items: AnalyzedScheduleItem[],
  ): FinancialSuggestion[] {
    const suggestions: FinancialSuggestion[] = [];

    // 1. Déplacements réguliers (Université / Travail / Formation sur place)
    const commuteDays = new Set<string>();
    let campusOrWorkCount = 0;
    for (const item of items) {
      const combined =
        `${item.title} ${item.location ?? ''} ${item.description ?? ''}`.toLowerCase();
      const isOnline = /(en ligne|zoom|meet|teams|visio|distanciel)/i.test(
        combined,
      );
      const isCommute =
        !isOnline &&
        (item.category === 'WORK' ||
          /(cours|amphi|salle|campus|université|travail|bureau|stage|formation|tp|td)/i.test(
            combined,
          ));
      if (isCommute) {
        campusOrWorkCount++;
        commuteDays.add(item.dayLabel);
      }
    }

    if (commuteDays.size >= 2) {
      const weeklyTrips = commuteDays.size;
      // Estimation prudente indicative (ex: 1 000 FCFA / jour de déplacement x 4 semaines)
      const estMonthly = weeklyTrips * 1000 * 4;
      suggestions.push({
        id: 'sug_transport',
        type: 'TRANSPORT',
        title: `Budget Transport recommandé (${weeklyTrips} j/semaine)`,
        description: `Vous avez ${campusOrWorkCount} activité(s) sur place réparties sur ${weeklyTrips} jours/semaine. Pensez à créer ou ajuster un budget Transport (estimation indicative : ${estMonthly.toLocaleString('fr-FR')} FCFA/mois).`,
        estimatedMonthlyXof: estMonthly,
        relatedEventsCount: campusOrWorkCount,
        suggestedCategory: 'Transport',
      });
    }

    // 2. Activités nécessitant potentiellement un budget (sport, restauration, formation, santé)
    const budgetActivities = items.filter((item) => {
      const txt = `${item.title} ${item.description ?? ''}`.toLowerCase();
      return /(sport|gym|salle de sport|restaurant|sortie|formation|atelier|médecin|clinique|shopping)/i.test(
        txt,
      );
    });

    if (budgetActivities.length > 0) {
      suggestions.push({
        id: 'sug_activities',
        type: 'BUDGET',
        title: `${budgetActivities.length} activité(s) potentiellement budgétées`,
        description: `Activités détectées (${budgetActivities
          .slice(0, 3)
          .map((a) => a.title)
          .join(', ')}). Aucune dépense n'est créée automatiquement : vous pourrez associer un budget manuellement dans Finances.`,
        estimatedMonthlyXof: null,
        relatedEventsCount: budgetActivities.length,
        suggestedCategory: 'Loisirs & Sorties',
      });
    }

    return suggestions;
  }

  private getMondayOfWeek(d: Date): Date {
    const date = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const day = date.getDay(); // 0=Sun..6=Sat
    const diff = day === 0 ? -6 : 1 - day;
    date.setDate(date.getDate() + diff);
    return date;
  }

  private parseHHmm(
    raw: string | null | undefined,
    fallbackH: number,
    fallbackM: number,
  ): [number, number] {
    if (!raw) return [fallbackH, fallbackM];
    const m = raw.match(/(\d{1,2})[:hH](\d{2})?/);
    if (!m) return [fallbackH, fallbackM];
    const h = Math.min(23, Math.max(0, parseInt(m[1], 10)));
    const min = Math.min(59, Math.max(0, parseInt(m[2] ?? '0', 10)));
    return [h, min];
  }

  private isSameCalendarDay(a: Date, b: Date): boolean {
    return (
      a.getFullYear() === b.getFullYear() &&
      a.getMonth() === b.getMonth() &&
      a.getDate() === b.getDate()
    );
  }

  private fmtTime(d: Date): string {
    return `${d.getHours().toString().padStart(2, '0')}:${d.getMinutes().toString().padStart(2, '0')}`;
  }
}
