import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type ClientSession, type Model, Types } from 'mongoose';
import {
  AuditLog,
  type AuditLogDocument,
} from '../database/schemas/audit-log.schema.js';

export interface AuditEntry {
  adminId: Types.ObjectId | string;
  adminEmail: string;
  action: string;
  targetType: string;
  targetId: Types.ObjectId | string;
  reason: string;
}

/**
 * Writes `AuditLog` documents for admin mutations (contract 5.11). Pass the
 * active `session` so the audit entry commits atomically with the change.
 */
@Injectable()
export class AuditService {
  constructor(
    @InjectModel(AuditLog.name)
    private readonly auditLogs: Model<AuditLog>,
  ) {}

  async record(entry: AuditEntry, session?: ClientSession): Promise<void> {
    const doc: Partial<AuditLogDocument> = {
      adminId: toObjectId(entry.adminId),
      adminEmail: entry.adminEmail,
      action: entry.action,
      targetType: entry.targetType,
      targetId: toObjectId(entry.targetId),
      reason: entry.reason,
    };
    await this.auditLogs.create([doc], session ? { session } : {});
  }
}

function toObjectId(id: Types.ObjectId | string): Types.ObjectId {
  return typeof id === 'string' ? new Types.ObjectId(id) : id;
}
