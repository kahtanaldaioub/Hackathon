import { getModelToken } from '@nestjs/mongoose';
import { Test, TestingModule } from '@nestjs/testing';
import { Types } from 'mongoose';
import { vi } from 'vitest';
import { AuditLog } from '../database/schemas/audit-log.schema.js';
import { AuditService } from './audit.service.js';

describe('AuditService', () => {
  let service: AuditService;
  const auditLogsModel = { create: vi.fn() };
  const entry = {
    adminId: new Types.ObjectId(),
    adminEmail: 'admin@example.com',
    action: 'request.cancel',
    targetType: 'request',
    targetId: new Types.ObjectId(),
    reason: 'Driver unresponsive',
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuditService,
        { provide: getModelToken(AuditLog.name), useValue: auditLogsModel },
      ],
    }).compile();

    service = module.get<AuditService>(AuditService);
  });

  it('creates an audit document without a session', async () => {
    await service.record(entry);
    expect(auditLogsModel.create).toHaveBeenCalledWith(
      [expect.objectContaining({ action: 'request.cancel' })],
      {},
    );
  });

  it('passes the session through so the entry joins the transaction', async () => {
    const session = {} as never;
    await service.record(entry, session);
    expect(auditLogsModel.create).toHaveBeenCalledWith(
      [expect.objectContaining({ adminEmail: 'admin@example.com' })],
      { session },
    );
  });

  it('accepts string ids and converts them to ObjectIds', async () => {
    await service.record({ ...entry, adminId: entry.adminId.toString() });
    const [docs] = auditLogsModel.create.mock.calls[0];
    expect(docs[0].adminId).toBeInstanceOf(Types.ObjectId);
  });
});
