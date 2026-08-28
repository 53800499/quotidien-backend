import { Controller, Get, Post, Body, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { DebtService } from './debt.service';
import { CreatePersonDto, CreateDebtDto, CreateDebtPaymentDto } from './dto/debt.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('DEBT Module (Dettes & Créances)')
@Controller('debt')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class DebtController {
  constructor(private readonly debtService: DebtService) {}

  // PERSONS
  @Get('persons')
  @ApiOperation({ summary: 'Lister tous les contacts / débiteurs / créanciers' })
  async getPersons(@CurrentUser('id') userId: string) {
    return this.debtService.getPersons(userId);
  }

  @Post('persons')
  @ApiOperation({ summary: 'Créer un contact' })
  async createPerson(
    @CurrentUser('id') userId: string,
    @Body() dto: CreatePersonDto,
  ) {
    return this.debtService.createPerson(userId, dto);
  }

  // DEBTS
  @Get('items')
  @ApiOperation({ summary: 'Lister toutes les dettes et créances actives avec leurs paiements' })
  async getDebts(@CurrentUser('id') userId: string) {
    return this.debtService.getDebts(userId);
  }

  @Post('items')
  @ApiOperation({ summary: 'Créer une dette ou une créance' })
  async createDebt(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateDebtDto,
  ) {
    return this.debtService.createDebt(userId, dto);
  }

  // PAYMENTS
  @Post('payments')
  @ApiOperation({ summary: 'Enregistrer une tranche de remboursement (Ledger)' })
  async createPayment(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateDebtPaymentDto,
  ) {
    return this.debtService.createPayment(userId, dto);
  }

  // SUMMARY
  @Get('summary')
  @ApiOperation({ summary: 'Obtenir la balance nette (créances vs dettes)' })
  async getSummary(@CurrentUser('id') userId: string) {
    return this.debtService.getDebtSummary(userId);
  }
}
