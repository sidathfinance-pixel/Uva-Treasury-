import { Router } from 'express';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  documentAttachments,
  financialYears,
  fr66TransferItems,
  fr66Transfers,
  institutions,
  voteAdjustments,
  voteAllocations,
} from '../db/schema.ts';
import {
  computeVoteBalances,
  fromCents,
  toCents,
  validateFr66Items,
  type Fr66LineInput,
} from '../lib/financial.ts';
import {
  logAccessDenied,
  requireAuth,
  requirePermission,
  resolveScopedInstitutionId,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createNotification, recordAuditLog } from '../services/audit.ts';

const router = Router();

async function verifyDocumentOwnership(
  docId: number | null,
  institutionId: number,
): Promise<{ ok: boolean; error?: string }> {
  if (docId === null) return { ok: true };
  const rows = await db
    .select({
      id: documentAttachments.id,
      institutionId: documentAttachments.institutionId,
    })
    .from(documentAttachments)
    .where(eq(documentAttachments.id, docId))
    .limit(1);

  if (rows.length === 0) {
    return { ok: false, error: 'Attached FR 66 document was not found.' };
  }
  if (rows[0].institutionId !== null && rows[0].institutionId !== institutionId) {
    return { ok: false, error: 'Attached document does not belong to the requesting institution.' };
  }
  return { ok: true };
}

router.get('/fr66-transfers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const scope = resolveScopedInstitutionId(user, req.query['institutionId'] as string | undefined);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const fyFilter = req.query['financialYearId'] ? Number(req.query['financialYearId']) : null;
    const statusFilter =
      typeof req.query['status'] === 'string' && req.query['status'] !== 'all'
        ? req.query['status']
        : null;

    const conditions = [];
    if (scope.institutionId !== null) {
      conditions.push(eq(fr66Transfers.institutionId, scope.institutionId));
    }
    if (fyFilter) {
      conditions.push(eq(fr66Transfers.financialYearId, fyFilter));
    }
    if (statusFilter) {
      conditions.push(eq(fr66Transfers.status, statusFilter));
    }

    const transfers = await db
      .select({
        id: fr66Transfers.id,
        requestNumber: fr66Transfers.requestNumber,
        institutionId: fr66Transfers.institutionId,
        institutionCode: institutions.institutionCode,
        institutionNameEn: institutions.nameEn,
        institutionNameSi: institutions.nameSi,
        institutionNameTa: institutions.nameTa,
        financialYearId: fr66Transfers.financialYearId,
        yearCode: financialYears.yearCode,
        totalTransferAmount: fr66Transfers.totalTransferAmount,
        transferMode: fr66Transfers.transferMode,
        justification: fr66Transfers.justification,
        status: fr66Transfers.status,
        feasibilityComments: fr66Transfers.feasibilityComments,
        feasibilityCheckedBy: fr66Transfers.feasibilityCheckedBy,
        feasibilityCheckedAt: fr66Transfers.feasibilityCheckedAt,
        fr66DocumentId: fr66Transfers.fr66DocumentId,
        supportingDocumentId: fr66Transfers.supportingDocumentId,
        documentReference: fr66Transfers.documentReference,
        documentsSubmittedAt: fr66Transfers.documentsSubmittedAt,
        finalReviewComments: fr66Transfers.finalReviewComments,
        submittedBy: fr66Transfers.submittedBy,
        approvedBy: fr66Transfers.approvedBy,
        approvedAt: fr66Transfers.approvedAt,
        executedToVotes: fr66Transfers.executedToVotes,
        createdAt: fr66Transfers.createdAt,
        updatedAt: fr66Transfers.updatedAt,
      })
      .from(fr66Transfers)
      .innerJoin(institutions, eq(fr66Transfers.institutionId, institutions.id))
      .innerJoin(financialYears, eq(fr66Transfers.financialYearId, financialYears.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(fr66Transfers.createdAt), desc(fr66Transfers.id));

    const transferIds = transfers.map((t) => t.id);
    const items =
      transferIds.length > 0
        ? await db
            .select({
              id: fr66TransferItems.id,
              fr66TransferId: fr66TransferItems.fr66TransferId,
              direction: fr66TransferItems.direction,
              voteAllocationId: fr66TransferItems.voteAllocationId,
              voteNumber: fr66TransferItems.voteNumber,
              expenditureCode: fr66TransferItems.expenditureCode,
              amount: fr66TransferItems.amount,
              remarks: fr66TransferItems.remarks,
              voteDescriptionEn: voteAllocations.voteDescriptionEn,
              voteDescriptionSi: voteAllocations.voteDescriptionSi,
              voteDescriptionTa: voteAllocations.voteDescriptionTa,
              remainingBalance: voteAllocations.remainingBalance,
              revisedAllocation: voteAllocations.revisedAllocation,
            })
            .from(fr66TransferItems)
            .innerJoin(
              voteAllocations,
              eq(fr66TransferItems.voteAllocationId, voteAllocations.id),
            )
            .where(inArray(fr66TransferItems.fr66TransferId, transferIds))
        : [];

    const docIds = Array.from(
      new Set(
        transfers
          .flatMap((t) => [t.fr66DocumentId, t.supportingDocumentId])
          .filter((id): id is number => typeof id === 'number' && id > 0),
      ),
    );
    const docs =
      docIds.length > 0
        ? await db
            .select({
              id: documentAttachments.id,
              originalFilename: documentAttachments.originalFilename,
            })
            .from(documentAttachments)
            .where(inArray(documentAttachments.id, docIds))
        : [];
    const docNameMap = new Map(docs.map((d) => [d.id, d.originalFilename]));

    res.json({
      transfers: transfers.map((t) => {
        const tItems = items.filter((it) => it.fr66TransferId === t.id);
        return {
          ...t,
          fr66DocumentName: t.fr66DocumentId ? docNameMap.get(t.fr66DocumentId) || null : null,
          supportingDocumentName: t.supportingDocumentId
            ? docNameMap.get(t.supportingDocumentId) || null
            : null,
          fromItems: tItems.filter((it) => it.direction === 'from'),
          toItems: tItems.filter((it) => it.direction === 'to'),
        };
      }),
    });
  } catch (error) {
    console.error('List FR 66 transfers error:', error);
    res.status(500).json({ error: 'Failed to load FR 66 transfer requests.' });
  }
});

router.post('/fr66-transfers', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const b = req.body || {};
    const scope = resolveScopedInstitutionId(user, b['institutionId'] as string | number | undefined);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }
    if (scope.institutionId === null) {
      res.status(400).json({ error: 'Institution ID is required.' });
      return;
    }
    const institutionId = scope.institutionId;

    const financialYearId = Number(b['financialYearId']);
    const justification = String(b['justification'] || '').trim();
    const fromItems = Array.isArray(b['fromItems']) ? (b['fromItems'] as Fr66LineInput[]) : [];
    const toItems = Array.isArray(b['toItems']) ? (b['toItems'] as Fr66LineInput[]) : [];

    if (!financialYearId || !justification) {
      res.status(400).json({ error: 'Financial year and transfer justification are required.' });
      return;
    }

    const validation = validateFr66Items(fromItems, toItems);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const [fy] = await db
      .select()
      .from(financialYears)
      .where(eq(financialYears.id, financialYearId))
      .limit(1);
    if (!fy) {
      res.status(400).json({ error: 'Invalid financial year.' });
      return;
    }

    const allVoteIds = [
      ...validation.normalizedFrom.map((i) => i.voteAllocationId),
      ...validation.normalizedTo.map((i) => i.voteAllocationId),
    ];
    const voteRows = await db
      .select()
      .from(voteAllocations)
      .where(
        and(
          eq(voteAllocations.institutionId, institutionId),
          eq(voteAllocations.financialYearId, financialYearId),
          inArray(voteAllocations.id, allVoteIds),
        ),
      );

    const voteMap = new Map(voteRows.map((v) => [v.id, v]));
    if (voteMap.size !== allVoteIds.length) {
      res.status(400).json({
        error:
          'One or more selected votes do not belong to the chosen institution and financial year.',
      });
      return;
    }

    for (const fromLine of validation.normalizedFrom) {
      const vote = voteMap.get(fromLine.voteAllocationId)!;
      if (fromLine.amountCents > toCents(vote.remainingBalance)) {
        res.status(400).json({
          error: `Insufficient remaining balance on source vote ${vote.voteNumber} (${vote.expenditureCode}). Available: LKR ${vote.remainingBalance}.`,
        });
        return;
      }
    }

    const existingCountRows = await db
      .select({ id: fr66Transfers.id })
      .from(fr66Transfers)
      .orderBy(desc(fr66Transfers.id))
      .limit(1);
    const nextSeq = (existingCountRows[0]?.id ?? 0) + 1;
    const requestNumber = `FR66-${fy.yearCode}-${String(nextSeq).padStart(4, '0')}`;

    const created = await db.transaction(async (tx) => {
      const [header] = await tx
        .insert(fr66Transfers)
        .values({
          requestNumber,
          institutionId,
          financialYearId,
          totalTransferAmount: validation.totalFrom,
          transferMode: validation.transferMode,
          justification,
          status: 'pending_feasibility',
          submittedBy: user.id,
          executedToVotes: false,
        })
        .returning();

      await tx.insert(fr66TransferItems).values([
        ...validation.normalizedFrom.map((line) => {
          const v = voteMap.get(line.voteAllocationId)!;
          return {
            fr66TransferId: header.id,
            direction: 'from',
            voteAllocationId: line.voteAllocationId,
            voteNumber: v.voteNumber,
            expenditureCode: v.expenditureCode,
            amount: line.amount,
            remarks: line.remarks,
          };
        }),
        ...validation.normalizedTo.map((line) => {
          const v = voteMap.get(line.voteAllocationId)!;
          return {
            fr66TransferId: header.id,
            direction: 'to',
            voteAllocationId: line.voteAllocationId,
            voteNumber: v.voteNumber,
            expenditureCode: v.expenditureCode,
            amount: line.amount,
            remarks: line.remarks,
          };
        }),
      ]);

      return header;
    });

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId,
      action: 'FR66_REQUEST_CREATED',
      entityType: 'fr66_transfers',
      entityId: created.id,
      newValues: {
        requestNumber: created.requestNumber,
        transferMode: created.transferMode,
        totalTransferAmount: created.totalTransferAmount,
        fromCount: validation.normalizedFrom.length,
        toCount: validation.normalizedTo.length,
      },
      ipAddress: req.ip || '',
    });

    await createNotification({
      recipientRole: 'financial_officer',
      type: 'fr66_feasibility_pending',
      titleEn: `FR 66 Feasibility Check Requested (${created.requestNumber})`,
      titleSi: `FR 66 මූල්‍ය පරිවර්තන ශක්‍යතා පරීක්ෂාව (${created.requestNumber})`,
      titleTa: `FR 66 நிதி மாற்ற சாத்தியக்கூறு சரிபார்ப்பு (${created.requestNumber})`,
      messageEn: `An FR 66 transfer request totaling LKR ${created.totalTransferAmount} awaits Accounting Officer feasibility clearance.`,
      messageSi: `රු. ${created.totalTransferAmount} ක FR 66 වැය ශීර්ෂ මාරු ඉල්ලීමක් ගණකාධිකාරී නිලධාරී පරීක්ෂාව සඳහා ඉදිරිපත් කර ඇත.`,
      messageTa: `LKR ${created.totalTransferAmount} மொத்தத் தொகை கொண்ட FR 66 வாக்கு மாற்றக் கோரிக்கை கணக்கீட்டு உத்தியோகத்தரின் சரிபார்ப்புக்காகக் காத்திருக்கிறது.`,
      linkModule: 'votes',
    });

    res.status(201).json({ transfer: created });
  } catch (error) {
    console.error('Create FR 66 transfer error:', error);
    res.status(400).json({ error: 'Failed to create FR 66 transfer request.' });
  }
});

router.put('/fr66-transfers/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const user = req.dbUser!;
    const b = req.body || {};

    const rows = await db
      .select()
      .from(fr66Transfers)
      .where(eq(fr66Transfers.id, id))
      .limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'FR 66 transfer request not found.' });
      return;
    }

    const existing = rows[0];
    const scope = resolveScopedInstitutionId(user, existing.institutionId);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    if (
      existing.executedToVotes ||
      !['not_feasible', 'returned_for_correction', 'pending_feasibility'].includes(existing.status)
    ) {
      res.status(400).json({
        error: 'Only pending, not-feasible, or returned FR 66 requests can be modified.',
      });
      return;
    }

    const justification = String(b['justification'] ?? existing.justification).trim();
    const fromItems = Array.isArray(b['fromItems']) ? (b['fromItems'] as Fr66LineInput[]) : [];
    const toItems = Array.isArray(b['toItems']) ? (b['toItems'] as Fr66LineInput[]) : [];

    if (!justification) {
      res.status(400).json({ error: 'Transfer justification is required.' });
      return;
    }

    const validation = validateFr66Items(fromItems, toItems);
    if (!validation.valid) {
      res.status(400).json({ error: validation.error });
      return;
    }

    const allVoteIds = [
      ...validation.normalizedFrom.map((i) => i.voteAllocationId),
      ...validation.normalizedTo.map((i) => i.voteAllocationId),
    ];
    const voteRows = await db
      .select()
      .from(voteAllocations)
      .where(
        and(
          eq(voteAllocations.institutionId, existing.institutionId),
          eq(voteAllocations.financialYearId, existing.financialYearId),
          inArray(voteAllocations.id, allVoteIds),
        ),
      );

    const voteMap = new Map(voteRows.map((v) => [v.id, v]));
    if (voteMap.size !== allVoteIds.length) {
      res.status(400).json({
        error: 'Selected votes must belong to the same institution and financial year.',
      });
      return;
    }

    for (const fromLine of validation.normalizedFrom) {
      const vote = voteMap.get(fromLine.voteAllocationId)!;
      if (fromLine.amountCents > toCents(vote.remainingBalance)) {
        res.status(400).json({
          error: `Insufficient remaining balance on source vote ${vote.voteNumber} (${vote.expenditureCode}). Available: LKR ${vote.remainingBalance}.`,
        });
        return;
      }
    }

    const updated = await db.transaction(async (tx) => {
      await tx.delete(fr66TransferItems).where(eq(fr66TransferItems.fr66TransferId, id));
      await tx.insert(fr66TransferItems).values([
        ...validation.normalizedFrom.map((line) => {
          const v = voteMap.get(line.voteAllocationId)!;
          return {
            fr66TransferId: id,
            direction: 'from',
            voteAllocationId: line.voteAllocationId,
            voteNumber: v.voteNumber,
            expenditureCode: v.expenditureCode,
            amount: line.amount,
            remarks: line.remarks,
          };
        }),
        ...validation.normalizedTo.map((line) => {
          const v = voteMap.get(line.voteAllocationId)!;
          return {
            fr66TransferId: id,
            direction: 'to',
            voteAllocationId: line.voteAllocationId,
            voteNumber: v.voteNumber,
            expenditureCode: v.expenditureCode,
            amount: line.amount,
            remarks: line.remarks,
          };
        }),
      ]);

      const [saved] = await tx
        .update(fr66Transfers)
        .set({
          totalTransferAmount: validation.totalFrom,
          transferMode: validation.transferMode,
          justification,
          status: 'pending_feasibility',
          fr66DocumentId: null,
          supportingDocumentId: null,
          documentReference: '',
          documentsSubmittedAt: null,
          updatedAt: new Date(),
        })
        .where(eq(fr66Transfers.id, id))
        .returning();

      return saved;
    });

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: existing.institutionId,
      action: 'FR66_REQUEST_MODIFIED',
      entityType: 'fr66_transfers',
      entityId: id,
      previousValues: {
        status: existing.status,
        totalTransferAmount: existing.totalTransferAmount,
      },
      newValues: {
        status: 'pending_feasibility',
        totalTransferAmount: updated.totalTransferAmount,
        transferMode: updated.transferMode,
      },
      ipAddress: req.ip || '',
    });

    await createNotification({
      recipientRole: 'financial_officer',
      type: 'fr66_resubmitted',
      titleEn: `FR 66 Request Modified & Resubmitted (${existing.requestNumber})`,
      titleSi: `FR 66 ඉල්ලීම සංශෝධනය කර නැවත ඉදිරිපත් කරන ලදී (${existing.requestNumber})`,
      titleTa: `FR 66 கோரிக்கை திருத்தப்பட்டு மீண்டும் சமர்ப்பிக்கப்பட்டது (${existing.requestNumber})`,
      messageEn: `Revised FR 66 transfer request for LKR ${updated.totalTransferAmount} is ready for Accounting Officer feasibility review.`,
      messageSi: `සංශෝධිත රු. ${updated.totalTransferAmount} ක FR 66 ඉල්ලීම නැවත ශක්‍යතා පරීක්ෂාව සඳහා ඉදිරිපත් කර ඇත.`,
      messageTa: `திருத்தப்பட்ட LKR ${updated.totalTransferAmount} FR 66 கோரிக்கை சாத்தியக்கூறு சரிபார்ப்புக்கு தயாராக உள்ளது.`,
      linkModule: 'votes',
    });

    res.json({ transfer: updated });
  } catch (error) {
    console.error('Update FR 66 transfer error:', error);
    res.status(400).json({ error: 'Failed to update FR 66 transfer request.' });
  }
});

router.post(
  '/fr66-transfers/:id/feasibility',
  requireAuth,
  requirePermission('monitor_vote_expenditure'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const user = req.dbUser!;
      const b = req.body || {};
      const decision = String(b['decision'] || '');
      const feasibilityComments = String(b['feasibilityComments'] || '').trim();

      if (!['feasible', 'not_feasible'].includes(decision)) {
        res.status(400).json({ error: 'Decision must be "feasible" or "not_feasible".' });
        return;
      }

      const rows = await db
        .select()
        .from(fr66Transfers)
        .where(eq(fr66Transfers.id, id))
        .limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'FR 66 transfer request not found.' });
        return;
      }
      const existing = rows[0];

      if (existing.status !== 'pending_feasibility') {
        res.status(400).json({
          error: 'Feasibility check can only be recorded when status is Pending Officer Check.',
        });
        return;
      }

      if (decision === 'not_feasible' && !feasibilityComments) {
        res.status(400).json({
          error: 'Please enter officer remarks explaining why the transfer cannot be done.',
        });
        return;
      }

      // When clearing as feasible, double-check source balances right now
      if (decision === 'feasible') {
        const items = await db
          .select()
          .from(fr66TransferItems)
          .where(
            and(
              eq(fr66TransferItems.fr66TransferId, id),
              eq(fr66TransferItems.direction, 'from'),
            ),
          );
        const voteRows = await db
          .select()
          .from(voteAllocations)
          .where(inArray(voteAllocations.id, items.map((i) => i.voteAllocationId)));
        const voteMap = new Map(voteRows.map((v) => [v.id, v]));
        for (const item of items) {
          const vote = voteMap.get(item.voteAllocationId);
          if (!vote || toCents(item.amount) > toCents(vote.remainingBalance)) {
            res.status(400).json({
              error: `Source vote ${item.voteNumber} no longer has sufficient remaining balance for LKR ${item.amount}.`,
            });
            return;
          }
        }
      }

      const [updated] = await db
        .update(fr66Transfers)
        .set({
          status: decision,
          feasibilityComments,
          feasibilityCheckedBy: user.id,
          feasibilityCheckedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(fr66Transfers.id, id))
        .returning();

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId: existing.institutionId,
        action: decision === 'feasible' ? 'FR66_MARKED_FEASIBLE' : 'FR66_MARKED_NOT_FEASIBLE',
        entityType: 'fr66_transfers',
        entityId: id,
        previousValues: { status: existing.status },
        newValues: { status: decision, feasibilityComments },
        ipAddress: req.ip || '',
      });

      await createNotification({
        recipientInstitutionId: existing.institutionId,
        type: 'fr66_feasibility_result',
        titleEn:
          decision === 'feasible'
            ? `FR 66 Cleared — Submit Standard FR 66 Documents (${existing.requestNumber})`
            : `FR 66 Cannot Be Done — Modification Required (${existing.requestNumber})`,
        titleSi:
          decision === 'feasible'
            ? `FR 66 කළ හැක — සම්මත FR 66 ලේඛන ඉදිරිපත් කරන්න (${existing.requestNumber})`
            : `FR 66 සිදු කළ නොහැක — සංශෝධනය අවශ්‍යයි (${existing.requestNumber})`,
        titleTa:
          decision === 'feasible'
            ? `FR 66 செய்யக்கூடியது — நியம FR 66 ஆவணங்களைச் சமர்ப்பிக்கவும் (${existing.requestNumber})`
            : `FR 66 செய்ய முடியாது — திருத்தம் தேவை (${existing.requestNumber})`,
        messageEn:
          decision === 'feasible'
            ? 'Accounting Officer confirmed the FR 66 transfer can proceed. Please upload the signed standard FR 66 documents for final approval.'
            : `Accounting Officer advised this FR 66 transfer cannot be done: ${feasibilityComments}. Please revise and resubmit.`,
        messageSi:
          decision === 'feasible'
            ? 'ගණකාධිකාරී නිලධාරී විසින් මෙම FR 66 මාරු කිරීම සිදු කළ හැකි බව තහවුරු කර ඇත. අවසන් අනුමැතිය සඳහා අත්සන් කළ සම්මත FR 66 ලේඛන උඩුගත කරන්න.'
            : `මෙම FR 66 මාරු කිරීම සිදු කළ නොහැකි බව දන්වා ඇත: ${feasibilityComments}. කරුණාකර සංශෝධනය කර නැවත ඉදිරිපත් කරන්න.`,
        messageTa:
          decision === 'feasible'
            ? 'இந்த FR 66 மாற்றத்தைச் செய்ய முடியும் என கணக்கீட்டு உத்தியோகத்தர் உறுதிப்படுத்தியுள்ளார். இறுதி அனுமதிக்கு கையொப்பமிடப்பட்ட FR 66 ஆவணங்களைப் பதிவேற்றவும்.'
            : `இந்த FR 66 மாற்றத்தைச் செய்ய முடியாது என தெரிவிக்கப்பட்டுள்ளது: ${feasibilityComments}. திருத்தி மீண்டும் சமர்ப்பிக்கவும்.`,
        linkModule: 'votes',
      });

      res.json({ transfer: updated });
    } catch (error) {
      console.error('FR 66 feasibility decision error:', error);
      res.status(500).json({ error: 'Failed to record FR 66 feasibility decision.' });
    }
  },
);

router.post('/fr66-transfers/:id/submit-documents', requireAuth, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params['id']);
    const user = req.dbUser!;
    const b = req.body || {};

    const rows = await db
      .select()
      .from(fr66Transfers)
      .where(eq(fr66Transfers.id, id))
      .limit(1);
    if (rows.length === 0) {
      res.status(404).json({ error: 'FR 66 transfer request not found.' });
      return;
    }

    const existing = rows[0];
    const scope = resolveScopedInstitutionId(user, existing.institutionId);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    if (
      existing.executedToVotes ||
      !['feasible', 'returned_for_correction'].includes(existing.status)
    ) {
      res.status(400).json({
        error:
          'Standard FR 66 documents can only be submitted after Accounting Officer feasibility clearance (or when returned for correction).',
      });
      return;
    }

    const fr66DocumentId = b['fr66DocumentId'] ? Number(b['fr66DocumentId']) : null;
    const supportingDocumentId = b['supportingDocumentId']
      ? Number(b['supportingDocumentId'])
      : null;
    const documentReference = String(b['documentReference'] || '').trim();

    if (!fr66DocumentId || !Number.isInteger(fr66DocumentId)) {
      res.status(400).json({ error: 'Signed standard FR 66 document upload is required.' });
      return;
    }

    const docCheck = await verifyDocumentOwnership(fr66DocumentId, existing.institutionId);
    if (!docCheck.ok) {
      res.status(403).json({ error: docCheck.error });
      return;
    }
    const supCheck = await verifyDocumentOwnership(supportingDocumentId, existing.institutionId);
    if (!supCheck.ok) {
      res.status(403).json({ error: supCheck.error });
      return;
    }

    const [updated] = await db
      .update(fr66Transfers)
      .set({
        fr66DocumentId,
        supportingDocumentId,
        documentReference,
        documentsSubmittedAt: new Date(),
        status: 'documents_submitted',
        updatedAt: new Date(),
      })
      .where(eq(fr66Transfers.id, id))
      .returning();

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: existing.institutionId,
      action: 'FR66_DOCUMENTS_SUBMITTED',
      entityType: 'fr66_transfers',
      entityId: id,
      newValues: { fr66DocumentId, supportingDocumentId, documentReference },
      ipAddress: req.ip || '',
    });

    await createNotification({
      recipientRole: 'financial_officer',
      type: 'fr66_approval_pending',
      titleEn: `Standard FR 66 Documents Submitted (${existing.requestNumber})`,
      titleSi: `සම්මත FR 66 ලේඛන ඉදිරිපත් කරන ලදී (${existing.requestNumber})`,
      titleTa: `நியம FR 66 ஆவணங்கள் சமர்ப்பிக்கப்பட்டன (${existing.requestNumber})`,
      messageEn: `Signed FR 66 virement documents (${documentReference || existing.requestNumber}) are ready for final approval and vote execution.`,
      messageSi: `අත්සන් කළ සම්මත FR 66 ලේඛන (${documentReference || existing.requestNumber}) අවසන් අනුමැතිය සඳහා ඉදිරිපත් කර ඇත.`,
      messageTa: `கையொப்பமிடப்பட்ட FR 66 ஆவணங்கள் (${documentReference || existing.requestNumber}) இறுதி அனுமதிக்காகச் சமர்ப்பிக்கப்பட்டுள்ளன.`,
      linkModule: 'votes',
    });

    res.json({ transfer: updated });
  } catch (error) {
    console.error('Submit FR 66 documents error:', error);
    res.status(400).json({ error: 'Failed to submit standard FR 66 documents.' });
  }
});

router.post(
  '/fr66-transfers/:id/review',
  requireAuth,
  requirePermission('monitor_vote_expenditure'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const user = req.dbUser!;
      const b = req.body || {};
      const decision = String(b['decision'] || '');
      const finalReviewComments = String(b['finalReviewComments'] || '').trim();

      if (!['approved', 'returned_for_correction', 'rejected'].includes(decision)) {
        res.status(400).json({ error: 'Invalid final review decision.' });
        return;
      }

      if (decision !== 'approved' && !finalReviewComments) {
        res.status(400).json({
          error: 'Review comments are required when returning or rejecting an FR 66 request.',
        });
        return;
      }

      const result = await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(fr66Transfers)
          .where(eq(fr66Transfers.id, id))
          .limit(1);

        if (rows.length === 0) {
          throw new Error('FR 66 transfer request not found.');
        }

        const existing = rows[0];
        if (existing.executedToVotes) {
          throw new Error('This FR 66 transfer has already been executed against vote allocations.');
        }
        if (existing.status !== 'documents_submitted') {
          throw new Error(
            'Final approval requires standard FR 66 documents to be submitted first.',
          );
        }

        if (decision !== 'approved') {
          const [saved] = await tx
            .update(fr66Transfers)
            .set({
              status: decision,
              finalReviewComments,
              updatedAt: new Date(),
            })
            .where(eq(fr66Transfers.id, id))
            .returning();
          return { saved, existing, adjustedVotesCount: 0 };
        }

        const items = await tx
          .select()
          .from(fr66TransferItems)
          .where(eq(fr66TransferItems.fr66TransferId, id));

        if (items.length < 2) {
          throw new Error('FR 66 transfer line items are incomplete.');
        }

        const fromLines = items.filter((it) => it.direction === 'from');
        const toLines = items.filter((it) => it.direction === 'to');

        const voteRows = await tx
          .select()
          .from(voteAllocations)
          .where(inArray(voteAllocations.id, items.map((i) => i.voteAllocationId)));
        const voteMap = new Map(voteRows.map((v) => [v.id, v]));

        // Verify all source balances atomically inside the transaction before writing adjustments
        for (const fromLine of fromLines) {
          const vote = voteMap.get(fromLine.voteAllocationId);
          if (!vote) {
            throw new Error(`Source vote allocation #${fromLine.voteAllocationId} not found.`);
          }
          if (toCents(fromLine.amount) > toCents(vote.remainingBalance)) {
            throw new Error(
              `Insufficient remaining balance on source vote ${vote.voteNumber} (${vote.expenditureCode}). Available: LKR ${vote.remainingBalance}.`,
            );
          }
        }

        const refLabel = existing.documentReference
          ? `${existing.requestNumber} / ${existing.documentReference}`
          : existing.requestNumber;

        for (const line of fromLines) {
          const vote = voteMap.get(line.voteAllocationId)!;
          const deltaCents = -toCents(line.amount);
          const newAdditional = fromCents(toCents(vote.additionalAllocation) + deltaCents);
          const calc = computeVoteBalances({
            originalAllocation: vote.originalAllocation,
            additionalAllocation: newAdditional,
            expenditureRecorded: vote.expenditureRecorded,
          });
          if (toCents(calc.remainingBalance) < 0) {
            throw new Error(
              `Transfer would reduce vote ${vote.voteNumber} below recorded expenditure.`,
            );
          }

          await tx.insert(voteAdjustments).values({
            voteAllocationId: vote.id,
            adjustmentType: 'virement_out',
            amount: line.amount,
            reason: `FR 66 Virement Out (${existing.requestNumber}): ${existing.justification}`,
            referenceNumber: refLabel,
            adjustedBy: user.id,
          });

          await tx
            .update(voteAllocations)
            .set({
              additionalAllocation: newAdditional,
              revisedAllocation: calc.revisedAllocation,
              remainingBalance: calc.remainingBalance,
              updatedAt: new Date(),
            })
            .where(eq(voteAllocations.id, vote.id));
        }

        for (const line of toLines) {
          const vote = voteMap.get(line.voteAllocationId)!;
          const deltaCents = toCents(line.amount);
          const newAdditional = fromCents(toCents(vote.additionalAllocation) + deltaCents);
          const calc = computeVoteBalances({
            originalAllocation: vote.originalAllocation,
            additionalAllocation: newAdditional,
            expenditureRecorded: vote.expenditureRecorded,
          });

          await tx.insert(voteAdjustments).values({
            voteAllocationId: vote.id,
            adjustmentType: 'virement_in',
            amount: line.amount,
            reason: `FR 66 Virement In (${existing.requestNumber}): ${existing.justification}`,
            referenceNumber: refLabel,
            adjustedBy: user.id,
          });

          await tx
            .update(voteAllocations)
            .set({
              additionalAllocation: newAdditional,
              revisedAllocation: calc.revisedAllocation,
              remainingBalance: calc.remainingBalance,
              updatedAt: new Date(),
            })
            .where(eq(voteAllocations.id, vote.id));
        }

        const [saved] = await tx
          .update(fr66Transfers)
          .set({
            status: 'approved',
            executedToVotes: true,
            approvedBy: user.id,
            approvedAt: new Date(),
            finalReviewComments,
            updatedAt: new Date(),
          })
          .where(eq(fr66Transfers.id, id))
          .returning();

        return { saved, existing, adjustedVotesCount: items.length };
      });

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId: result.existing.institutionId,
        action:
          decision === 'approved'
            ? 'FR66_TRANSFER_APPROVED'
            : decision === 'returned_for_correction'
            ? 'FR66_TRANSFER_RETURNED'
            : 'FR66_TRANSFER_REJECTED',
        entityType: 'fr66_transfers',
        entityId: id,
        previousValues: { status: result.existing.status },
        newValues: {
          status: result.saved.status,
          executedToVotes: result.saved.executedToVotes,
          adjustedVotesCount: result.adjustedVotesCount,
          finalReviewComments,
        },
        ipAddress: req.ip || '',
      });

      await createNotification({
        recipientInstitutionId: result.existing.institutionId,
        type: 'fr66_final_decision',
        titleEn:
          decision === 'approved'
            ? `FR 66 Transfer Approved & Executed (${result.existing.requestNumber})`
            : `FR 66 Transfer ${decision === 'rejected' ? 'Rejected' : 'Returned'} (${result.existing.requestNumber})`,
        titleSi:
          decision === 'approved'
            ? `FR 66 මාරු කිරීම අනුමත කර වැය ශීර්ෂ යාවත්කාලීන කරන ලදී (${result.existing.requestNumber})`
            : `FR 66 මාරු ඉල්ලීම ${decision === 'rejected' ? 'ප්‍රතික්ෂේපිතයි' : 'නිවැරදි කිරීමට ආපසු එවා ඇත'} (${result.existing.requestNumber})`,
        titleTa:
          decision === 'approved'
            ? `FR 66 மாற்றம் அங்கீகரிக்கப்பட்டு வாக்குகள் புதுப்பிக்கப்பட்டன (${result.existing.requestNumber})`
            : `FR 66 மாற்றக் கோரிக்கை ${decision === 'rejected' ? 'நிராகரிக்கப்பட்டது' : 'திருத்தத்திற்கு திருப்பி அனுப்பப்பட்டது'} (${result.existing.requestNumber})`,
        messageEn:
          decision === 'approved'
            ? `LKR ${result.existing.totalTransferAmount} has been vired across the approved votes.`
            : finalReviewComments,
        messageSi:
          decision === 'approved'
            ? `රු. ${result.existing.totalTransferAmount} ක ප්‍රතිපාදන අනුමත වැය ශීර්ෂ අතර සාර්ථකව මාරු කරන ලදී.`
            : finalReviewComments,
        messageTa:
          decision === 'approved'
            ? `அங்கீகரிக்கப்பட்ட வாக்குகளுக்கு இடையே LKR ${result.existing.totalTransferAmount} வெற்றிகரமாக மாற்றப்பட்டுள்ளது.`
            : finalReviewComments,
        linkModule: 'votes',
      });

      res.json({ transfer: result.saved });
    } catch (error) {
      console.error('Final FR 66 review error:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to finalize FR 66 review.',
      });
    }
  },
);

export default router;
