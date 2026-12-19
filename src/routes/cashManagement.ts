import { Router } from 'express';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  cashReleases,
  cashRequirementItems,
  cashRequirements,
  documentAttachments,
  financialYears,
  institutions,
  users,
} from '../db/schema.ts';
import { addMoney, compareMoney, fromCents, toCents } from '../lib/financial.ts';
import {
  logAccessDenied,
  requireAuth,
  requirePermission,
  resolveScopedInstitutionId,
  type AuthRequest,
} from '../middleware/auth.ts';
import { createNotification, recordAuditLog } from '../services/audit.ts';

const router = Router();

router.get('/', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const scope = resolveScopedInstitutionId(user, req.query['institutionId'] as string | undefined);
    if (!scope.allowed) {
      await logAccessDenied(req, scope.error);
      res.status(403).json({ error: scope.error });
      return;
    }

    const financialYearId = req.query['financialYearId'] ? Number(req.query['financialYearId']) : null;
    const month = req.query['month'] ? Number(req.query['month']) : null;
    const status = typeof req.query['status'] === 'string' ? req.query['status'] : '';

    const conditions = [];
    if (scope.institutionId !== null) {
      conditions.push(eq(cashRequirements.institutionId, scope.institutionId));
    }
    if (financialYearId) conditions.push(eq(cashRequirements.financialYearId, financialYearId));
    if (month && month >= 1 && month <= 12) conditions.push(eq(cashRequirements.month, month));
    if (status && status !== 'all') conditions.push(eq(cashRequirements.status, status));

    const reqRows = await db
      .select({
        id: cashRequirements.id,
        institutionId: cashRequirements.institutionId,
        institutionCode: institutions.institutionCode,
        institutionNameEn: institutions.nameEn,
        institutionNameSi: institutions.nameSi,
        institutionNameTa: institutions.nameTa,
        financialYearId: cashRequirements.financialYearId,
        yearCode: financialYears.yearCode,
        month: cashRequirements.month,
        totalRequested: cashRequirements.totalRequested,
        totalApproved: cashRequirements.totalApproved,
        totalReleased: cashRequirements.totalReleased,
        status: cashRequirements.status,
        remarks: cashRequirements.remarks,
        documentId: cashRequirements.documentId,
        documentFilename: documentAttachments.originalFilename,
        submittedAt: cashRequirements.submittedAt,
        reviewedAt: cashRequirements.reviewedAt,
        reviewComments: cashRequirements.reviewComments,
      })
      .from(cashRequirements)
      .innerJoin(institutions, eq(cashRequirements.institutionId, institutions.id))
      .innerJoin(financialYears, eq(cashRequirements.financialYearId, financialYears.id))
      .leftJoin(documentAttachments, eq(cashRequirements.documentId, documentAttachments.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(cashRequirements.submittedAt));

    const reqIds = reqRows.map((r) => r.id);
    const [items, releases] =
      reqIds.length > 0
        ? await Promise.all([
            db
              .select()
              .from(cashRequirementItems)
              .where(inArray(cashRequirementItems.cashRequirementId, reqIds)),
            db
              .select({
                id: cashReleases.id,
                cashRequirementId: cashReleases.cashRequirementId,
                cashRequirementItemId: cashReleases.cashRequirementItemId,
                releasedAmount: cashReleases.releasedAmount,
                releaseDate: cashReleases.releaseDate,
                referenceNumber: cashReleases.referenceNumber,
                remarks: cashReleases.remarks,
                officerName: users.fullName,
                officerEmail: users.email,
                createdAt: cashReleases.createdAt,
              })
              .from(cashReleases)
              .leftJoin(users, eq(cashReleases.officerId, users.id))
              .where(inArray(cashReleases.cashRequirementId, reqIds))
              .orderBy(desc(cashReleases.createdAt)),
          ])
        : [[], []];

    const enriched = reqRows.map((r) => ({
      ...r,
      items: items.filter((i) => i.cashRequirementId === r.id),
      releases: releases.filter((rel) => rel.cashRequirementId === r.id),
    }));

    res.json({ cashRequirements: enriched });
  } catch (error) {
    console.error('List cash requirements error:', error);
    res.status(500).json({ error: 'Failed to load cash requirements.' });
  }
});

router.post('/', requireAuth, async (req: AuthRequest, res) => {
  try {
    const user = req.dbUser!;
    const b = req.body || {};
    const scope = resolveScopedInstitutionId(user, b['institutionId']);
    if (!scope.allowed || !scope.institutionId) {
      await logAccessDenied(req, !scope.allowed ? scope.error : 'Institution ID required');
      res.status(403).json({ error: !scope.allowed ? scope.error : 'Institution ID required' });
      return;
    }

    const financialYearId = Number(b['financialYearId']);
    const month = Number(b['month']);
    const rawItems = Array.isArray(b['items']) ? b['items'] : [];

    if (!financialYearId || !month || month < 1 || month > 12 || rawItems.length === 0) {
      res.status(400).json({
        error: 'Financial year, month, and at least one expenditure vote item are required.',
      });
      return;
    }

    const normalizedItems = rawItems.map((item: Record<string, unknown>) => {
      const requestedAmount = fromCents(toCents(item['requestedAmount'] as string | number));
      if (toCents(requestedAmount) <= 0) {
        throw new Error('Each requested item amount must be greater than zero.');
      }
      return {
        voteNumber: String(item['voteNumber'] || '').trim(),
        expenditureCode: String(item['expenditureCode'] || '').trim(),
        expenditureDescriptionEn: String(item['expenditureDescriptionEn'] || '').trim(),
        expenditureDescriptionSi: String(item['expenditureDescriptionSi'] || '').trim(),
        expenditureDescriptionTa: String(item['expenditureDescriptionTa'] || item['expenditureDescriptionEn'] || '').trim(),
        requestedAmount,
        reason: String(item['reason'] || '').trim(),
      };
    });

    const totalRequested = addMoney(...normalizedItems.map((i: { requestedAmount: string }) => i.requestedAmount));

    const created = await db.transaction(async (tx) => {
      const [cr] = await tx
        .insert(cashRequirements)
        .values({
          institutionId: scope.institutionId!,
          financialYearId,
          month,
          totalRequested,
          totalApproved: '0.00', // Always separate from requested
          totalReleased: '0.00', // Never auto-assume approved = released
          status: 'submitted',
          remarks: String(b['remarks'] || ''),
          documentId: b['documentId'] ? Number(b['documentId']) : null,
          submittedBy: user.id,
          submittedAt: new Date(),
        })
        .returning();

      await tx.insert(cashRequirementItems).values(
        normalizedItems.map((item: {
          voteNumber: string;
          expenditureCode: string;
          expenditureDescriptionEn: string;
          expenditureDescriptionSi: string;
          expenditureDescriptionTa: string;
          requestedAmount: string;
          reason: string;
        }) => ({
          cashRequirementId: cr.id,
          ...item,
          approvedAmount: '0.00',
          releasedAmount: '0.00',
          itemStatus: 'pending',
        })),
      );

      return cr;
    });

    await recordAuditLog({
      userId: user.id,
      userEmail: user.email,
      institutionId: scope.institutionId,
      action: 'CASH_REQ_SUBMITTED',
      entityType: 'cash_requirements',
      entityId: created.id,
      newValues: { month, totalRequested, itemCount: normalizedItems.length },
      ipAddress: req.ip || '',
    });

    await createNotification({
      recipientRole: 'financial_officer',
      type: 'new_submission',
      titleEn: 'New Monthly Cash Requirement Submitted',
      titleSi: 'නව මාසික මුදල් අවශ්‍යතා ඉල්ලීමක් ඉදිරිපත් කර ඇත',
      titleTa: 'புதிய மாதாந்த நிதித் தேவை விண்ணப்பம் சமர்ப்பிக்கப்பட்டது',
      messageEn: `Cash requirement of LKR ${totalRequested} submitted for month ${month}.`,
      messageSi: `${month} මාසය සඳහා රු. ${totalRequested} ක මුදල් අවශ්‍යතාවයක් ඉදිරිපත් කර ඇත.`,
      messageTa: `${month} ஆம் மாதத்திற்காக ரூ. ${totalRequested} நிதித் தேவை சமர்ப்பிக்கப்பட்டது.`,
      linkModule: 'cash-requirements',
    });

    res.status(201).json({ cashRequirement: created });
  } catch (error) {
    console.error('Create cash requirement error:', error);
    res.status(400).json({
      error: error instanceof Error ? error.message : 'Failed to submit cash requirement.',
    });
  }
});

router.post(
  '/:id/review',
  requireAuth,
  requirePermission('review_cash_requirements'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const user = req.dbUser!;
      const b = req.body || {};
      const decision = String(b['status'] || '');
      const reviewComments = String(b['reviewComments'] || '').trim();
      const itemDecisions = Array.isArray(b['items']) ? b['items'] : [];

      if (
        !['under_review', 'approved', 'partially_approved', 'rejected', 'returned_for_correction'].includes(
          decision,
        )
      ) {
        res.status(400).json({ error: 'Invalid review decision.' });
        return;
      }

      const existingRows = await db
        .select()
        .from(cashRequirements)
        .where(eq(cashRequirements.id, id))
        .limit(1);

      if (existingRows.length === 0) {
        res.status(404).json({ error: 'Cash requirement not found.' });
        return;
      }

      const prev = existingRows[0];
      const currentItems = await db
        .select()
        .from(cashRequirementItems)
        .where(eq(cashRequirementItems.cashRequirementId, id));

      const updated = await db.transaction(async (tx) => {
        let totalApprovedCents = 0;

        for (const item of currentItems) {
          const override = itemDecisions.find((d: Record<string, unknown>) => Number(d['id']) === item.id);
          let approvedAmt = item.approvedAmount;
          let itemStatus = item.itemStatus;

          if (decision === 'rejected' || decision === 'returned_for_correction') {
            approvedAmt = '0.00';
            itemStatus = decision === 'rejected' ? 'rejected' : 'pending';
          } else if (override && override['approvedAmount'] !== undefined) {
            const appCents = toCents(override['approvedAmount'] as string | number);
            if (appCents < 0) throw new Error('Approved amount cannot be negative.');
            approvedAmt = fromCents(appCents);
            itemStatus = appCents > 0 ? 'approved' : 'rejected';
          } else if (decision === 'approved') {
            approvedAmt = item.requestedAmount;
            itemStatus = 'approved';
          }

          totalApprovedCents += toCents(approvedAmt);

          await tx
            .update(cashRequirementItems)
            .set({ approvedAmount: approvedAmt, itemStatus })
            .where(eq(cashRequirementItems.id, item.id));
        }

        const totalApproved = fromCents(totalApprovedCents);
        const [cr] = await tx
          .update(cashRequirements)
          .set({
            totalApproved,
            status: decision,
            reviewComments,
            reviewedBy: user.id,
            reviewedAt: new Date(),
            updatedAt: new Date(),
          })
          .where(eq(cashRequirements.id, id))
          .returning();

        return cr;
      });

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId: prev.institutionId,
        action: `CASH_REQ_${decision.toUpperCase()}`,
        entityType: 'cash_requirements',
        entityId: id,
        previousValues: { status: prev.status, totalApproved: prev.totalApproved },
        newValues: { status: updated.status, totalApproved: updated.totalApproved, reviewComments },
        ipAddress: req.ip || '',
      });

      await createNotification({
        recipientInstitutionId: prev.institutionId,
        type: decision === 'returned_for_correction' ? 'submission_returned' : 'submission_approved',
        titleEn: `Cash Requirement ${decision.replace(/_/g, ' ')}`,
        titleSi: 'මුදල් අවශ්‍යතා තීරණය යාවත්කාලීන කරන ලදී',
        titleTa: 'நிதித் தேவை முடிவு புதுப்பிக்கப்பட்டது',
        messageEn:
          reviewComments ||
          `Approved Amount: LKR ${updated.totalApproved} (Pending separate fund release).`,
        messageSi:
          reviewComments || `අනුමත මුදල: රු. ${updated.totalApproved} (මුදල් නිදහස් කිරීම සඳහා නියමිතය).`,
        messageTa:
          reviewComments || `அங்கீகரிக்கப்பட்ட தொகை: ரூ. ${updated.totalApproved} (நிதி விடுவிப்புக்கு நிலுவையில் உள்ளது).`,
        linkModule: 'cash-requirements',
      });

      res.json({ cashRequirement: updated });
    } catch (error) {
      console.error('Review cash requirement error:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to review cash requirement.',
      });
    }
  },
);

router.post(
  '/:id/release',
  requireAuth,
  requirePermission('record_cash_release'),
  async (req: AuthRequest, res) => {
    try {
      const id = Number(req.params['id']);
      const user = req.dbUser!;
      const b = req.body || {};

      const releaseAmountStr = fromCents(toCents(b['releasedAmount']));
      const releaseDate = String(b['releaseDate'] || new Date().toISOString().slice(0, 10));
      const referenceNumber = String(b['referenceNumber'] || '').trim();
      const remarks = String(b['remarks'] || '').trim();
      const itemId = b['cashRequirementItemId'] ? Number(b['cashRequirementItemId']) : null;

      if (toCents(releaseAmountStr) <= 0 || !referenceNumber) {
        res.status(400).json({
          error: 'Release amount (> 0) and official voucher/reference number are required.',
        });
        return;
      }

      const result = await db.transaction(async (tx) => {
        const rows = await tx
          .select()
          .from(cashRequirements)
          .where(eq(cashRequirements.id, id))
          .limit(1);

        if (rows.length === 0) {
          throw new Error('Cash requirement not found.');
        }

        const cr = rows[0];
        if (!['approved', 'partially_approved'].includes(cr.status)) {
          throw new Error('Funds can only be released for approved or partially approved requests.');
        }

        const newTotalReleased = addMoney(cr.totalReleased, releaseAmountStr);
        if (compareMoney(newTotalReleased, cr.totalApproved) > 0) {
          throw new Error(
            `Release exceeds approved limit. Remaining releasable balance: LKR ${fromCents(
              toCents(cr.totalApproved) - toCents(cr.totalReleased),
            )}`,
          );
        }

        if (itemId) {
          const itemRows = await tx
            .select()
            .from(cashRequirementItems)
            .where(
              and(
                eq(cashRequirementItems.id, itemId),
                eq(cashRequirementItems.cashRequirementId, id),
              ),
            )
            .limit(1);

          if (itemRows.length === 0) {
            throw new Error('Invalid cash requirement item.');
          }
          const item = itemRows[0];
          const newItemReleased = addMoney(item.releasedAmount, releaseAmountStr);
          if (compareMoney(newItemReleased, item.approvedAmount) > 0) {
            throw new Error('Release exceeds approved amount for the selected vote item.');
          }

          await tx
            .update(cashRequirementItems)
            .set({ releasedAmount: newItemReleased })
            .where(eq(cashRequirementItems.id, itemId));
        }

        const [release] = await tx
          .insert(cashReleases)
          .values({
            cashRequirementId: id,
            cashRequirementItemId: itemId,
            institutionId: cr.institutionId,
            financialYearId: cr.financialYearId,
            month: cr.month,
            releasedAmount: releaseAmountStr,
            releaseDate,
            referenceNumber,
            officerId: user.id,
            remarks,
          })
          .returning();

        const [updatedCr] = await tx
          .update(cashRequirements)
          .set({
            totalReleased: newTotalReleased,
            updatedAt: new Date(),
          })
          .where(eq(cashRequirements.id, id))
          .returning();

        return { release, updatedCr, prevReleased: cr.totalReleased };
      });

      await recordAuditLog({
        userId: user.id,
        userEmail: user.email,
        institutionId: result.updatedCr.institutionId,
        action: 'CASH_RELEASE_RECORDED',
        entityType: 'cash_releases',
        entityId: result.release.id,
        previousValues: { totalReleased: result.prevReleased },
        newValues: {
          releasedAmount: releaseAmountStr,
          totalReleased: result.updatedCr.totalReleased,
          referenceNumber,
          releaseDate,
        },
        ipAddress: req.ip || '',
      });

      await createNotification({
        recipientInstitutionId: result.updatedCr.institutionId,
        type: 'cash_released',
        titleEn: 'Cash Release Recorded',
        titleSi: 'මුදල් නිදහස් කිරීම සටහන් කරන ලදී',
        titleTa: 'நிதி விடுவிப்பு பதிவு செய்யப்பட்டது',
        messageEn: `LKR ${releaseAmountStr} released on ${releaseDate} (Ref: ${referenceNumber}).`,
        messageSi: `${releaseDate} දින රු. ${releaseAmountStr} ක් නිදහස් කරන ලදී (යොමු අංකය: ${referenceNumber}).`,
        messageTa: `${releaseDate} அன்று ரூ. ${releaseAmountStr} விடுவிக்கப்பட்டது (குறிப்பு: ${referenceNumber}).`,
        linkModule: 'cash-requirements',
      });

      res.status(201).json({
        release: result.release,
        cashRequirement: result.updatedCr,
      });
    } catch (error) {
      console.error('Record cash release error:', error);
      res.status(400).json({
        error: error instanceof Error ? error.message : 'Failed to record cash release.',
      });
    }
  },
);

export default router;
