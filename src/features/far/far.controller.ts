import { Controller, Get, Post, Body, Query, UseGuards } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { FarService } from './far.service';
import { CreateAccountDto, CreateCategoryDto, CreateTransactionDto, CreateBudgetDto } from './dto/far.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('FAR Module (Finances & Dépenses)')
@Controller('far')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-auth')
export class FarController {
  constructor(private readonly farService: FarService) {}

  // ACCOUNTS
  @Get('accounts')
  @ApiOperation({ summary: 'Lister tous les comptes bancaires / espèces' })
  async getAccounts(@CurrentUser('id') userId: string) {
    return this.farService.getAccounts(userId);
  }

  @Post('accounts')
  @ApiOperation({ summary: 'Créer un compte financier' })
  async createAccount(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateAccountDto,
  ) {
    return this.farService.createAccount(userId, dto);
  }

  // CATEGORIES
  @Get('categories')
  @ApiOperation({ summary: 'Lister les catégories de dépenses et revenus' })
  async getCategories(@CurrentUser('id') userId: string) {
    return this.farService.getCategories(userId);
  }

  @Post('categories')
  @ApiOperation({ summary: 'Créer une catégorie personnalisée' })
  async createCategory(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateCategoryDto,
  ) {
    return this.farService.createCategory(userId, dto);
  }

  // TRANSACTIONS
  @Get('transactions')
  @ApiOperation({ summary: 'Lister les transactions financières paginées' })
  async getTransactions(
    @CurrentUser('id') userId: string,
    @Query('page') page?: string,
    @Query('limit') limit?: string,
  ) {
    return this.farService.getTransactions(
      userId,
      page ? parseInt(page, 10) : 1,
      limit ? parseInt(limit, 10) : 50,
    );
  }

  @Post('transactions')
  @ApiOperation({ summary: 'Créer une transaction financière (Dépense/Revenu/Transfert)' })
  async createTransaction(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateTransactionDto,
  ) {
    return this.farService.createTransaction(userId, dto);
  }

  // BUDGETS
  @Get('budgets')
  @ApiOperation({ summary: 'Lister les budgets actifs' })
  async getBudgets(@CurrentUser('id') userId: string) {
    return this.farService.getBudgets(userId);
  }

  @Post('budgets')
  @ApiOperation({ summary: 'Créer un budget prévisionnel' })
  async createBudget(
    @CurrentUser('id') userId: string,
    @Body() dto: CreateBudgetDto,
  ) {
    return this.farService.createBudget(userId, dto);
  }

  // SUMMARY & ANALYTICS
  @Get('analytics/summary')
  @ApiOperation({ summary: 'Obtenir la synthèse financière et les totaux calculés' })
  async getSummary(@CurrentUser('id') userId: string) {
    return this.farService.getFinancialSummary(userId);
  }
}
