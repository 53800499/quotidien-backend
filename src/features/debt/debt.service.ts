import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { CreatePersonDto, CreateDebtDto, CreateDebtPaymentDto } from './dto/debt.dto';

@Injectable()
export class DebtService {
  constructor(private readonly prisma: PrismaService) {}

  // --------------------------------------------------------
  // PERSONS / CONTACTS
  // --------------------------------------------------------
  async getPersons(userId: string) {
    return this.prisma.person.findMany({
      where: { userId, deletedAt: null },
      orderBy: { name: 'asc' },
    });
  }

  async createPerson(userId: string, dto: CreatePersonDto) {
    return this.prisma.person.create({
      data: {
        id: dto.id,
        userId,
        name: dto.name,
        phone: dto.phone,
        email: dto.email,
        avatarColor: dto.avatarColor,
        notes: dto.notes,
      },
    });
  }

  // --------------------------------------------------------
  // DEBTS & LOANS
  // --------------------------------------------------------
  async getDebts(userId: string) {
    const debts = await this.prisma.debt.findMany({
      where: { userId, deletedAt: null },
      include: {
        person: true,
        payments: {
          where: { deletedAt: null },
          orderBy: { paymentDate: 'desc' },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return debts.map((d) => {
      const totalPaid = d.payments.reduce((acc, p) => acc + p.amount, BigInt(0));
      const remainingAmount = d.totalAmount - totalPaid;

      return {
        ...d,
        totalAmount: d.totalAmount.toString(),
        totalPaid: totalPaid.toString(),
        remainingAmount: remainingAmount.toString(),
        payments: d.payments.map((p) => ({
          ...p,
          amount: p.amount.toString(),
        })),
      };
    });
  }

  async createDebt(userId: string, dto: CreateDebtDto) {
    const debt = await this.prisma.debt.create({
      data: {
        id: dto.id,
        userId,
        personId: dto.personId,
        type: dto.type,
        totalAmount: BigInt(dto.totalAmount),
        currency: dto.currency ?? 'XOF',
        dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
        description: dto.description,
      },
    });

    return {
      ...debt,
      totalAmount: debt.totalAmount.toString(),
    };
  }

  // --------------------------------------------------------
  // DEBT PAYMENTS (LEDGER APPEND-ONLY)
  // --------------------------------------------------------
  async createPayment(userId: string, dto: CreateDebtPaymentDto) {
    const debt = await this.prisma.debt.findFirst({
      where: { id: dto.debtId, userId, deletedAt: null },
    });

    if (!debt) {
      throw new NotFoundException('Dette introuvable');
    }

    const payment = await this.prisma.debtPayment.create({
      data: {
        id: dto.id,
        debtId: dto.debtId,
        amount: BigInt(dto.amount),
        currency: dto.currency ?? 'XOF',
        paymentDate: new Date(dto.paymentDate),
        note: dto.note,
        farTransactionId: dto.farTransactionId,
        farAccountId: dto.farAccountId,
      },
    });

    return {
      ...payment,
      amount: payment.amount.toString(),
    };
  }

  // --------------------------------------------------------
  // DEBT SUMMARY & BALANCE NET
  // --------------------------------------------------------
  async getDebtSummary(userId: string) {
    const debts = await this.prisma.debt.findMany({
      where: { userId, deletedAt: null },
      include: {
        payments: { where: { deletedAt: null } },
      },
    });

    let totalLent = BigInt(0);
    let totalLentPaid = BigInt(0);
    let totalBorrowed = BigInt(0);
    let totalBorrowedPaid = BigInt(0);

    for (const d of debts) {
      const paid = d.payments.reduce((acc, p) => acc + p.amount, BigInt(0));
      if (d.type === 'LENT') {
        totalLent += d.totalAmount;
        totalLentPaid += paid;
      } else {
        totalBorrowed += d.totalAmount;
        totalBorrowedPaid += paid;
      }
    }

    const netReceivable = totalLent - totalLentPaid; // Ce qu'on me doit
    const netPayable = totalBorrowed - totalBorrowedPaid; // Ce que je dois

    return {
      totalLent: totalLent.toString(),
      totalLentRemaining: netReceivable.toString(),
      totalBorrowed: totalBorrowed.toString(),
      totalBorrowedRemaining: netPayable.toString(),
      netBalance: (netReceivable - netPayable).toString(),
      debtsCount: debts.length,
    };
  }
}
