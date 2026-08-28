import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateTaskListDto, CreateTaskDto, CreateTaskSubtaskDto, CreateTaskReminderDto } from './dto/task.dto';

@Injectable()
export class TaskService {
  constructor(private readonly prisma: PrismaService) {}

  // --------------------------------------------------------
  // TASK LISTS
  // --------------------------------------------------------
  async getTaskLists(userId: string) {
    return this.prisma.taskList.findMany({
      where: { userId, deletedAt: null },
      include: {
        _count: {
          select: {
            tasks: { where: { deletedAt: null, status: 'PENDING' } },
          },
        },
      },
      orderBy: { position: 'asc' },
    });
  }

  async createTaskList(userId: string, dto: CreateTaskListDto) {
    return this.prisma.taskList.create({
      data: {
        id: dto.id,
        userId,
        name: dto.name,
        icon: dto.icon ?? 'folder_outlined',
        color: dto.color ?? '0xFF00D09C',
        position: dto.position ?? 0,
      },
    });
  }

  // --------------------------------------------------------
  // TASKS
  // --------------------------------------------------------
  async getTasks(userId: string, listId?: string, status?: string) {
    return this.prisma.task.findMany({
      where: {
        userId,
        deletedAt: null,
        ...(listId ? { listId } : {}),
        ...(status ? { status: status as any } : {}),
      },
      include: {
        list: true,
        subtasks: { orderBy: { position: 'asc' } },
        reminders: true,
      },
      orderBy: [{ dueDate: 'asc' }, { priority: 'desc' }],
    });
  }

  async createTask(userId: string, dto: CreateTaskDto) {
    return this.prisma.task.create({
      data: {
        id: dto.id,
        userId,
        listId: dto.listId,
        title: dto.title,
        description: dto.description,
        priority: dto.priority,
        status: dto.status,
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        dueTime: dto.dueTime,
        recurrenceRuleId: dto.recurrenceRuleId,
      },
      include: {
        subtasks: true,
        reminders: true,
      },
    });
  }

  async toggleTaskStatus(userId: string, taskId: string, completed: boolean) {
    const task = await this.prisma.task.findFirst({
      where: { id: taskId, userId, deletedAt: null },
    });

    if (!task) {
      throw new NotFoundException('Tâche introuvable');
    }

    return this.prisma.task.update({
      where: { id: taskId },
      data: {
        status: completed ? 'COMPLETED' : 'PENDING',
        completedAt: completed ? new Date() : null,
        updatedAt: new Date(),
        version: { increment: 1 },
      },
    });
  }

  // --------------------------------------------------------
  // SUBTASKS / CHECKLISTS
  // --------------------------------------------------------
  async addSubtask(dto: CreateTaskSubtaskDto) {
    return this.prisma.taskSubtask.create({
      data: {
        id: dto.id,
        taskId: dto.taskId,
        title: dto.title,
        isCompleted: dto.isCompleted ?? false,
        position: dto.position ?? 0,
      },
    });
  }

  async toggleSubtask(subtaskId: string, isCompleted: boolean) {
    return this.prisma.taskSubtask.update({
      where: { id: subtaskId },
      data: { isCompleted, updatedAt: new Date() },
    });
  }

  // --------------------------------------------------------
  // REMINDERS
  // --------------------------------------------------------
  async addReminder(dto: CreateTaskReminderDto) {
    return this.prisma.taskReminder.create({
      data: {
        id: dto.id,
        taskId: dto.taskId,
        reminderAt: new Date(dto.reminderAt),
      },
    });
  }
}
