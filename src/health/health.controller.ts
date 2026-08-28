import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiResponse } from '@nestjs/swagger';
import type { Response } from 'express';
import { PrismaService } from '../prisma/prisma.service';

@ApiTags('Health & Monitoring')
@Controller('health')
export class HealthController {
  constructor(private readonly prisma: PrismaService) {}

  @Get()
  @ApiOperation({ summary: 'Vérifier la disponibilité de l\'API' })
  @ApiResponse({ status: 200, description: 'API opérationnelle' })
  getHealth() {
    return {
      status: 'ok',
      timestamp: new Date().toISOString(),
      service: 'MonQuotidien Backend API',
      version: '1.0.0',
    };
  }

  @Get('db')
  @ApiOperation({ summary: 'Vérifier la connectivité avec Supabase PostgreSQL' })
  @ApiResponse({ status: 200, description: 'Base de données connectée' })
  @ApiResponse({ status: 503, description: 'Base de données inaccessible' })
  async getDbHealth(@Res() res: Response) {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return res.status(HttpStatus.OK).json({
        status: 'healthy',
        database: 'Supabase PostgreSQL',
        timestamp: new Date().toISOString(),
      });
    } catch (error) {
      return res.status(HttpStatus.SERVICE_UNAVAILABLE).json({
        status: 'unhealthy',
        database: 'Supabase PostgreSQL',
        error: (error as Error).message,
        timestamp: new Date().toISOString(),
      });
    }
  }
}
