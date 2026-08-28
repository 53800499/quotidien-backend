import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreateAccountDto, CreateCategoryDto, CreateTransactionDto, CreateBudgetDto } from './dto/far.dto';

@Injectable()
export class FarService {
  constructor(private readonly prisma: PrismaService) {}

  // --------------------------------------------------------
  // ACCOUNTS
  // --------------------------------------------------------
  async getAccounts(userId: string) {
    const accounts = await this.prisma.account.findMany({
      where: { userId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });

    return accounts.map((acc) => ({
      ...acc,
      initialBalance: acc.initialBalance.toString(),
    }));
  }

  async createAccount(userId: string, dto: CreateAccountDto) {
    const acc = await this.prisma.account.create({
      data: {
        id: dto.id,
        userId,
        name: dto.name,
        type: dto.type,
        currency: dto.currency ?? 'XOF',
        initialBalance: BigInt(dto.initialBalance ?? 0),
      },
    });

    return {
      ...acc,
      initialBalance: acc.initialBalance.toString(),
    };
  }

  // --------------------------------------------------------
  // CATEGORIES
  // --------------------------------------------------------
  async getCategories(userId: string) {
    return this.prisma.category.findMany({
      where: {
        OR: [{ userId }, { isSystem: true }],
        deletedAt: null,
      },
      orderBy: { name: 'asc' },
    });
  }

  async createCategory(userId: string, dto: CreateCategoryDto) {
    return this.prisma.category.create({
      data: {
        id: dto.id,
        userId,
        name: dto.name,
        type: dto.type,
        parentId: dto.parentId,
        icon: dto.icon,
        color: dto.color,
      },
    });
  }

  // --------------------------------------------------------
  // TRANSACTIONS (LEDGER AUDITABLE)
  // --------------------------------------------------------
  async getTransactions(userId: string, page = 1, limit = 50) {
    const skip = (page - 1) * limit;

    const [total, transactions] = await Promise.all([
      this.prisma.transaction.count({
        where: { userId, deletedAt: null },
      }),
      this.prisma.transaction.findMany({
        where: { userId, deletedAt: null },
        include: {
          account: { select: { id: true, name: true } },
          destinationAccount: { select: { id: true, name: true } },
          category: { select: { id: true, name: true, icon: true, color: true } },
        },
        orderBy: { transactionDate: 'desc' },
        skip,
        take: limit,
      }),
    ]);

    return {
      total,
      page,
      limit,
      data: transactions.map((tx) => ({
        ...tx,
        amount: tx.amount.toString(),
      })),
    };
  }

  async createTransaction(userId: string, dto: CreateTransactionDto) {
    const tx = await this.prisma.transaction.create({
      data: {
        id: dto.id,
        userId,
        accountId: dto.accountId,
        destinationAccountId: dto.destinationAccountId,
        categoryId: dto.categoryId,
        type: dto.type,
        amount: BigInt(dto.amount),
        currency: dto.currency ?? 'XOF',
        transactionDate: new Date(dto.transactionDate),
        description: dto.description,
        note: dto.note,
      },
    });

    return {
      ...tx,
      amount: tx.amount.toString(),
    };
  }

  // --------------------------------------------------------
  // BUDGETS
  // --------------------------------------------------------
  async getBudgets(userId: string) {
    const budgets = await this.prisma.budget.findMany({
      where: { userId, deletedAt: null },
      include: {
        category: true,
      },
      orderBy: { startDate: 'desc' },
    });

    return budgets.map((b) => ({
      ...b,
      amount: b.amount.toString(),
    }));
  }

  async createBudget(userId: string, dto: CreateBudgetDto) {
    const budget = await this.prisma.budget.create({
      data: {
        id: dto.id,
        userId,
        categoryId: dto.categoryId,
        amount: BigInt(dto.amount),
        currency: dto.currency ?? 'XOF',
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
        alertThreshold: dto.alertThreshold ?? 80,
      },
    });

    return {
      ...budget,
      amount: budget.amount.toString(),
    };
  }

  // --------------------------------------------------------
  // FINANCIAL SUMMARY (LEDGER DERIVED BALANCE)
  // --------------------------------------------------------
  async getFinancialSummary(userId: string) {
    const accounts = await this.prisma.account.findMany({
      where: { userId, deletedAt: null },
    });

    const transactions = await this.prisma.transaction.findMany({
      where: { userId, deletedAt: null },
    });

    let totalExpense = BigInt(0);
    let totalIncome = BigInt(0);

    for (const t of transactions) {
      if (t.type === 'EXPENSE') totalExpense += t.amount;
      if (t.type === 'INCOME') totalIncome += t.amount;
    }

    const netSavings = totalIncome - totalExpense;

    return {
      accountsCount: accounts.length,
      transactionsCount: transactions.length,
      totalIncome: totalIncome.toString(),
      totalExpense: totalExpense.toString(),
      netSavings: netSavings.toString(),
      currency: accounts[0]?.currency ?? 'XOF',
    };
  }
}
