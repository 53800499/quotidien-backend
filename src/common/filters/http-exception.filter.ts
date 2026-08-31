import {
  ExceptionFilter,
  Catch,
  ArgumentsHost,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost) {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    let status = HttpStatus.INTERNAL_SERVER_ERROR;
    let message: string | string[] = 'Une erreur interne est survenue sur le serveur';
    let error = 'Internal Server Error';

    if (exception instanceof HttpException) {
      status = exception.getStatus();
      const res = exception.getResponse();

      if (typeof res === 'string') {
        message = res;
        error = exception.name;
      } else if (typeof res === 'object' && res !== null) {
        const body = res as Record<string, any>;
        message = body.message ?? exception.message;
        error = body.error ?? exception.name;
      }
    } else if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      this.logger.error(`Prisma Client Known Error [${exception.code}]: ${exception.message}`, exception.stack);
      error = `Prisma Error (${exception.code})`;

      switch (exception.code) {
        case 'P2002': {
          status = HttpStatus.CONFLICT;
          const target = (exception.meta?.target as string[])?.join(', ') ?? 'champ';
          message = `Un enregistrement avec ce ${target} existe déjà.`;
          break;
        }
        case 'P2025': {
          status = HttpStatus.NOT_FOUND;
          message = 'La ressource demandée est introuvable.';
          break;
        }
        case 'P2003': {
          status = HttpStatus.BAD_REQUEST;
          message = 'Contrainte de clé étrangère non respectée.';
          break;
        }
        case 'P2021':
        case 'P2022': {
          status = HttpStatus.INTERNAL_SERVER_ERROR;
          message = "La structure des tables de la base de données n'est pas initialisée. Veuillez exécuter 'npx prisma db push'.";
          break;
        }
        case 'P1001':
        case 'P1002':
        case 'P1003':
        case 'P1008':
        case 'P1017': {
          status = HttpStatus.SERVICE_UNAVAILABLE;
          message = 'Impossible de joindre le serveur de base de données. Vérifiez la connexion ou le statut Supabase.';
          break;
        }
        default: {
          status = HttpStatus.INTERNAL_SERVER_ERROR;
          message = `Erreur de base de données (${exception.code}).`;
          break;
        }
      }
    } else if (exception instanceof Prisma.PrismaClientValidationError) {
      this.logger.error(`Prisma Validation Error: ${exception.message}`, exception.stack);
      status = HttpStatus.BAD_REQUEST;
      error = 'Bad Request';
      message = 'Données de requête invalides pour la base de données.';
    } else if (exception instanceof Prisma.PrismaClientInitializationError) {
      this.logger.error(`Prisma Initialization Error: ${exception.message}`, exception.stack);
      status = HttpStatus.SERVICE_UNAVAILABLE;
      error = 'Database Connection Error';
      message = 'Impossible de se connecter à la base de données (vérifiez les variables DATABASE_URL / DIRECT_URL).';
    } else if (exception instanceof Error) {
      this.logger.error(`Unhandled Exception: ${exception.message}`, exception.stack);
      message = exception.message || 'Erreur interne du serveur';
    }

    const displayMessage = Array.isArray(message) ? message.join(', ') : message;

    response.status(status).json({
      success: false,
      statusCode: status,
      error,
      message: displayMessage,
      timestamp: new Date().toISOString(),
      path: request.url,
    });
  }
}
