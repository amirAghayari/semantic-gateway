import { Injectable } from "@nestjs/common";
import { MembershipRole } from "@prisma/client";
import { PrismaService } from "../../infrastructure/prisma/prisma.service.js";
import type { IUserRepository } from "../interfaces/user.repository.interface.js";

@Injectable()
export class PrismaUserRepository implements IUserRepository {
  constructor(private readonly prisma: PrismaService) {}

  register(data: {
    email: string;
    passwordHash: string;
    workspaceName: string;
    tokenHash: string;
    expiresAt: Date;
  }) {
    return this.prisma.$transaction(async (tx) => {
      const user = await tx.user.create({
        data: { email: data.email, passwordHash: data.passwordHash },
        select: { id: true, email: true },
      });
      const tenant = await tx.tenant.create({
        data: { name: data.workspaceName },
        select: { id: true, name: true },
      });
      await tx.tenantMembership.create({
        data: {
          userId: user.id,
          tenantId: tenant.id,
          role: MembershipRole.OWNER,
        },
      });
      await tx.emailVerificationToken.create({
        data: {
          userId: user.id,
          tokenHash: data.tokenHash,
          expiresAt: data.expiresAt,
        },
      });
      return { user, tenant };
    });
  }

  findByEmailForVerification(email: string) {
    return this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        emailVerifiedAt: true,
        memberships: {
          select: { tenant: { select: { name: true } } },
          take: 1,
        },
      },
    });
  }

  findCredentials(email: string) {
    return this.prisma.user.findUnique({
      where: { email },
      select: { id: true, passwordHash: true, emailVerifiedAt: true },
    });
  }

  findCurrentUser(id: string) {
    return this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        email: true,
        emailVerifiedAt: true,
        createdAt: true,
        memberships: {
          select: { role: true, tenant: { select: { id: true, name: true } } },
          orderBy: { createdAt: "asc" },
        },
      },
    });
  }

  findResetTarget(email: string) {
    return this.prisma.user.findUnique({
      where: { email },
      select: { id: true, emailVerifiedAt: true },
    });
  }
}
