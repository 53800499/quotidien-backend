import { Injectable, Logger, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export interface FedaPayCustomer {
  firstname?: string;
  lastname?: string;
  email?: string;
  phoneNumber?: string;
}

export interface CreateFedaPayTransactionParams {
  amount: number;
  description: string;
  customer?: FedaPayCustomer;
  customMetadata?: Record<string, any>;
  callbackUrl?: string;
}

export interface FedaPayTransactionResult {
  transactionId: string;
  paymentUrl: string;
  status: string;
}

@Injectable()
export class FedaPayService {
  private readonly logger = new Logger(FedaPayService.name);
  private readonly secretKey: string;
  private readonly baseUrl: string;
  private readonly isConfigured: boolean;

  constructor(private readonly configService: ConfigService) {
    this.secretKey = this.configService.get<string>('FEDAPAY_SECRET_KEY') || '';
    const env = this.configService.get<string>('FEDAPAY_ENVIRONMENT') || 'sandbox';
    this.baseUrl = env === 'live' ? 'https://api.fedapay.com/v1' : 'https://sandbox-api.fedapay.com/v1';

    // Clé valide si présente et non vide
    this.isConfigured = !!this.secretKey && !this.secretKey.includes('your_fedapay_secret_key');

    if (!this.isConfigured) {
      this.logger.warn('FedaPay API secret key non configurée ou placeholder détecté. Mode émulation Sandbox activé.');
    }
  }

  /**
   * Crée une transaction sur FedaPay et génère l'URL de paiement sécurisée
   */
  async createTransaction(params: CreateFedaPayTransactionParams): Promise<FedaPayTransactionResult> {
    if (!this.isConfigured) {
      // Émulation en environnement de développement local si pas de clé FedaPay
      const mockId = `fedapay_mock_${Date.now()}`;
      this.logger.log(`[FedaPay Mock] Transaction simulée #${mockId} de ${params.amount} XOF`);
      return {
        transactionId: mockId,
        paymentUrl: `https://checkout.fedapay.com/mock-pay?tx=${mockId}&amount=${params.amount}`,
        status: 'PENDING',
      };
    }

    try {
      const payload: any = {
        description: params.description,
        amount: params.amount,
        currency: { iso: 'XOF' },
        callback_url: params.callbackUrl,
        custom_metadata: params.customMetadata,
      };

      if (params.customer) {
        payload.customer = {
          firstname: params.customer.firstname || 'Client',
          lastname: params.customer.lastname || 'Quotidien',
          email: params.customer.email,
          phone_number: params.customer.phoneNumber ? { number: params.customer.phoneNumber, country: 'BJ' } : undefined,
        };
      }

      // 1. Création de la transaction
      const createRes = await fetch(`${this.baseUrl}/transactions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      if (!createRes.ok) {
        const errorBody = await createRes.text();
        this.logger.error(`Erreur création transaction FedaPay : ${errorBody}`);
        throw new BadRequestException(`FedaPay transaction error: ${createRes.statusText}`);
      }

      const createData: any = await createRes.json();
      const transaction = createData['v1/transaction'] || createData.transaction || createData;
      const txId = transaction.id?.toString();

      // 2. Génération du token de paiement
      const tokenRes = await fetch(`${this.baseUrl}/transactions/${txId}/token`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          'Content-Type': 'application/json',
        },
      });

      if (!tokenRes.ok) {
        const tokenErr = await tokenRes.text();
        this.logger.error(`Erreur génération token FedaPay : ${tokenErr}`);
        throw new BadRequestException('Impossible de générer le lien de paiement FedaPay');
      }

      const tokenData: any = await tokenRes.json();
      const paymentUrl = tokenData.url || `https://checkout.fedapay.com/${tokenData.token}`;

      return {
        transactionId: txId,
        paymentUrl,
        status: 'PENDING',
      };
    } catch (error: any) {
      this.logger.error(`Exception FedaPay createTransaction: ${error.message}`);
      throw error;
    }
  }

  /**
   * Vérifie l'état d'une transaction FedaPay
   */
  async verifyTransaction(transactionId: string): Promise<{ status: string; amount?: number; metadata?: any }> {
    if (!this.isConfigured || transactionId.startsWith('fedapay_mock_')) {
      // Pour les tests locaux : si mock, on valide comme 'approved'
      return {
        status: 'approved',
        amount: 1000,
      };
    }

    try {
      const res = await fetch(`${this.baseUrl}/transactions/${transactionId}`, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${this.secretKey}`,
          'Content-Type': 'application/json',
        },
      });

      if (!res.ok) {
        throw new BadRequestException(`Impossible de vérifier la transaction FedaPay #${transactionId}`);
      }

      const data: any = await res.json();
      const transaction = data['v1/transaction'] || data.transaction || data;

      return {
        status: transaction.status, // 'approved', 'declined', 'canceled', 'pending'
        amount: transaction.amount,
        metadata: transaction.custom_metadata,
      };
    } catch (err: any) {
      this.logger.error(`Exception FedaPay verifyTransaction: ${err.message}`);
      throw err;
    }
  }
}
