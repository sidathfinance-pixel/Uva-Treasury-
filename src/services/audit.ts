import { db } from '../db/index.ts';
import { auditLogs, notifications } from '../db/schema.ts';

export async function recordAuditLog(params: {
  userId?: number | null;
  userEmail?: string;
  institutionId?: number | null;
  action: string;
  entityType: string;
  entityId?: string | number;
  previousValues?: unknown;
  newValues?: unknown;
  ipAddress?: string;
}): Promise<void> {
  await db.insert(auditLogs).values({
    userId: params.userId ?? null,
    userEmail: params.userEmail ?? '',
    institutionId: params.institutionId ?? null,
    action: params.action,
    entityType: params.entityType,
    entityId: params.entityId !== undefined ? String(params.entityId) : '',
    previousValues: params.previousValues ?? null,
    newValues: params.newValues ?? null,
    ipAddress: params.ipAddress ?? '',
  });
}

export async function createNotification(params: {
  recipientUserId?: number | null;
  recipientInstitutionId?: number | null;
  recipientRole?: string | null;
  type: string;
  titleEn: string;
  titleSi: string;
  titleTa?: string;
  messageEn: string;
  messageSi: string;
  messageTa?: string;
  linkModule?: string;
}): Promise<void> {
  await db.insert(notifications).values({
    recipientUserId: params.recipientUserId ?? null,
    recipientInstitutionId: params.recipientInstitutionId ?? null,
    recipientRole: params.recipientRole ?? null,
    type: params.type,
    titleEn: params.titleEn,
    titleSi: params.titleSi,
    titleTa: params.titleTa ?? params.titleEn,
    messageEn: params.messageEn,
    messageSi: params.messageSi,
    messageTa: params.messageTa ?? params.messageEn,
    linkModule: params.linkModule ?? '',
    isRead: false,
    emailStatus: 'not_configured',
  });
}
