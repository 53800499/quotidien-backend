import {
  Controller,
  Get,
  Post,
  Body,
  Param,
  UseGuards,
  HttpCode,
  HttpStatus,
  Headers,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { SubscriptionService } from './subscription.service';
import {
  CheckoutSubscriptionDto,
  SubscriptionMeResponseDto,
  SubscriptionPlanResponseDto,
  CheckoutResponseDto,
} from './dto/subscription.dto';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { CurrentUser } from '../auth/decorators/current-user.decorator';

@ApiTags('Subscription & Entitlements')
@Controller('subscriptions')
export class SubscriptionController {
  constructor(private readonly subscriptionService: SubscriptionService) {}

  @Get('plans')
  @ApiOperation({ summary: 'Liste des forfaits et fonctionnalités disponibles' })
  @ApiResponse({ status: 200, description: 'Liste des formules', type: [SubscriptionPlanResponseDto] })
  async getPlans(): Promise<SubscriptionPlanResponseDto[]> {
    return this.subscriptionService.getAvailablePlans();
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @ApiOperation({ summary: 'Récupérer l\'état de souscription et les droits effectifs de l\'utilisateur' })
  @ApiResponse({ status: 200, description: 'Abonnement actif', type: SubscriptionMeResponseDto })
  async getMySubscription(@CurrentUser('id') userId: string): Promise<SubscriptionMeResponseDto> {
    return this.subscriptionService.getOrCreateUserSubscription(userId);
  }

  @Post('checkout')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Initier un paiement FedaPay pour souscrire un forfait' })
  @ApiResponse({ status: 200, description: 'URL et ID de session FedaPay', type: CheckoutResponseDto })
  async checkout(
    @CurrentUser('id') userId: string,
    @Body() dto: CheckoutSubscriptionDto,
  ): Promise<CheckoutResponseDto> {
    return this.subscriptionService.createCheckoutSession(userId, dto);
  }

  @Post('verify/:transactionId')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Vérifier l\'état d\'une transaction FedaPay et activer l\'abonnement' })
  @ApiResponse({ status: 200, description: 'Abonnement mis à jour', type: SubscriptionMeResponseDto })
  async verifyPayment(
    @CurrentUser('id') userId: string,
    @Param('transactionId') transactionId: string,
  ): Promise<SubscriptionMeResponseDto> {
    return this.subscriptionService.verifyAndActivatePayment(userId, transactionId);
  }

  @Post('cancel')
  @UseGuards(JwtAuthGuard)
  @ApiBearerAuth('JWT-auth')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Programmer la résiliation à l\'échéance de l\'abonnement' })
  @ApiResponse({ status: 200, description: 'Résiliation programmée', type: SubscriptionMeResponseDto })
  async cancelSubscription(@CurrentUser('id') userId: string): Promise<SubscriptionMeResponseDto> {
    return this.subscriptionService.cancelSubscription(userId);
  }

  @Post('webhooks/fedapay')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Réception des webhooks asynchrones de FedaPay' })
  async handleFedaPayWebhook(
    @Body() body: any,
    @Headers('x-fedapay-signature') signature?: string,
  ): Promise<{ received: boolean }> {
    const event = body.event || body.name;
    const entity = body.entity || body.data;
    await this.subscriptionService.handleFedaPayWebhook(event, entity);
    return { received: true };
  }
}
