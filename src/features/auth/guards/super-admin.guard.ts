import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { UserRole } from '@prisma/client';
import { isSuperAdminEmail } from '../constants/super-admin.constant';

@Injectable()
export class SuperAdminGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();
    const user = request.user;

    if (!user) {
      throw new ForbiddenException('Accès refusé : authentification requise');
    }

    const isSuperAdmin =
      user.role === UserRole.SUPER_ADMIN || isSuperAdminEmail(user.email);

    if (!isSuperAdmin) {
      throw new ForbiddenException('Accès réservé au Super Administrateur');
    }

    return true;
  }
}
