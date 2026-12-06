/**
 * Audit logging for security-relevant events.
 */
import type { SkillDockPrisma } from "@skilldock/database";

export interface AuditInput {
  userId?: string | null;
  action: string;
  resource?: string;
  detail?: Record<string, unknown>;
  ip?: string;
}

export async function writeAudit(
  prisma: SkillDockPrisma,
  input: AuditInput,
): Promise<void> {
  const data: {
    userId?: string;
    action: string;
    resource?: string;
    detail?: object;
    ip?: string;
  } = { action: input.action };
  if (input.userId) data.userId = input.userId;
  if (input.resource !== undefined) data.resource = input.resource;
  if (input.detail !== undefined) data.detail = input.detail;
  if (input.ip !== undefined) data.ip = input.ip;
  await prisma.auditLog.create({ data }).catch(() => undefined);
}
