import { Injectable, NotFoundException } from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../prisma/prisma.service';
import {
  CreateCalendarEventDto,
  QueryCalendarEventsDto,
  UpdateCalendarEventDto,
} from './dto/calendar-event.dto';

@Injectable()
export class AgendaService {
  constructor(private readonly prisma: PrismaService) {}

  async listEvents(userId: string, query: QueryCalendarEventsDto) {
    const where: any = {
      userId,
      deletedAt: null,
    };

    if (query.category) {
      where.category = query.category;
    }

    if (query.from || query.to) {
      where.AND = [];
      if (query.from) {
        where.AND.push({ endAt: { gte: new Date(query.from) } });
      }
      if (query.to) {
        where.AND.push({ startAt: { lte: new Date(query.to) } });
      }
    }

    return this.prisma.calendarEvent.findMany({
      where,
      orderBy: { startAt: 'asc' },
    });
  }

  async createEvent(userId: string, dto: CreateCalendarEventDto) {
    const id = dto.id?.trim() || randomUUID();
    return this.prisma.calendarEvent.upsert({
      where: { id },
      create: {
        id,
        userId,
        title: dto.title.trim(),
        description: dto.description?.trim() ?? null,
        location: dto.location?.trim() ?? null,
        startAt: new Date(dto.startAt),
        endAt: new Date(dto.endAt),
        isAllDay: dto.isAllDay ?? false,
        category: dto.category ?? 'PERSONAL',
        color: dto.color ?? '0xFF6366F1',
        reminderMinutesBefore: dto.reminderMinutesBefore ?? null,
        recurrenceFrequency: dto.recurrenceFrequency ?? 'NONE',
        recurrenceEndDate: dto.recurrenceEndDate
          ? new Date(dto.recurrenceEndDate)
          : null,
        deviceId: dto.deviceId ?? null,
      },
      update: {
        title: dto.title.trim(),
        description: dto.description?.trim() ?? null,
        location: dto.location?.trim() ?? null,
        startAt: new Date(dto.startAt),
        endAt: new Date(dto.endAt),
        isAllDay: dto.isAllDay ?? false,
        category: dto.category ?? 'PERSONAL',
        color: dto.color ?? '0xFF6366F1',
        reminderMinutesBefore: dto.reminderMinutesBefore ?? null,
        recurrenceFrequency: dto.recurrenceFrequency ?? 'NONE',
        recurrenceEndDate: dto.recurrenceEndDate
          ? new Date(dto.recurrenceEndDate)
          : null,
        version: { increment: 1 },
        deletedAt: null,
      },
    });
  }

  async updateEvent(userId: string, id: string, dto: UpdateCalendarEventDto) {
    const existing = await this.prisma.calendarEvent.findFirst({
      where: { id, userId, deletedAt: null },
    });

    if (!existing) {
      throw new NotFoundException('Événement d\'agenda introuvable');
    }

    return this.prisma.calendarEvent.update({
      where: { id },
      data: {
        title: dto.title !== undefined ? dto.title.trim() : undefined,
        description: dto.description !== undefined ? dto.description : undefined,
        location: dto.location !== undefined ? dto.location : undefined,
        startAt: dto.startAt ? new Date(dto.startAt) : undefined,
        endAt: dto.endAt ? new Date(dto.endAt) : undefined,
        isAllDay: dto.isAllDay !== undefined ? dto.isAllDay : undefined,
        category: dto.category !== undefined ? dto.category : undefined,
        color: dto.color !== undefined ? dto.color : undefined,
        reminderMinutesBefore:
          dto.reminderMinutesBefore !== undefined
            ? dto.reminderMinutesBefore
            : undefined,
        recurrenceFrequency:
          dto.recurrenceFrequency !== undefined
            ? dto.recurrenceFrequency
            : undefined,
        recurrenceEndDate:
          dto.recurrenceEndDate !== undefined
            ? dto.recurrenceEndDate
              ? new Date(dto.recurrenceEndDate)
              : null
            : undefined,
        version: { increment: 1 },
      },
    });
  }

  async deleteEvent(userId: string, id: string) {
    const existing = await this.prisma.calendarEvent.findFirst({
      where: { id, userId, deletedAt: null },
    });

    if (!existing) {
      throw new NotFoundException('Événement d\'agenda introuvable');
    }

    await this.prisma.calendarEvent.update({
      where: { id },
      data: {
        deletedAt: new Date(),
        version: { increment: 1 },
      },
    });

    return { deleted: true, id };
  }
}
