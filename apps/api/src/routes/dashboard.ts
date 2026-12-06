import { Router, type Response } from "express";
import { Prisma } from "@prisma/client";
import { requireAuth } from "../middleware/auth";
import { requireRoles } from "../middleware/roles";
import { prisma } from "../lib/prisma";

const router = Router();

const roles = [
  "CRM_ADMIN",
  "SALES_MANAGER",
  "SALES_REP",
  "MARKETING_USER",
  "SUPPORT_USER",
] as const;

type Auth = {
  userId: string;
  organizationId: string;
  role: string;
};

function authContext(res: Response): Auth {
  return res.locals.auth as Auth;
}

function countByStatus(
  rows: Array<{ status: string; _count: { _all: number } }>
) {
  return Object.fromEntries(
    rows.map((row) => [row.status, row._count._all])
  );
}

router.get(
  "/dashboard",
  requireAuth,
  requireRoles(...roles),
  async (req, res, next) => {
    try {
      const auth = authContext(res);
      const page = Math.max(1, Number(req.query.page) || 1);
      const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 5));
      const skip = (page - 1) * limit;
      const now = new Date();

      const organizationId = auth.organizationId;
      const isRep = auth.role === "SALES_REP";

      const leadWhere: Prisma.LeadWhereInput = {
        organizationId,
        ...(isRep ? { ownerId: auth.userId } : {}),
      };

      const contactWhere: Prisma.ContactWhereInput = {
        organizationId,
        ...(isRep ? { ownerId: auth.userId } : {}),
      };

      const companyWhere: Prisma.CompanyWhereInput = {
        organizationId,
        ...(isRep ? { ownerId: auth.userId } : {}),
      };

      const opportunityWhere: Prisma.OpportunityWhereInput = {
        organizationId,
        ...(isRep
          ? {
              OR: [
                { ownerId: auth.userId },
                { teamMembers: { some: { userId: auth.userId } } },
              ],
            }
          : {}),
      };

      const taskWhere: Prisma.TaskWhereInput = {
        organizationId,
        ...(isRep
          ? {
              OR: [
                { assigneeId: auth.userId },
                { creatorId: auth.userId },
              ],
            }
          : {}),
      };

      const activityWhere: Prisma.ActivityWhereInput = {
        organizationId,
        ...(isRep ? { userId: auth.userId } : {}),
      };

      const [
        leads,
        contacts,
        companies,
        opportunities,
        pipelines,
        tasks,
        overdueTasks,
        leadStatuses,
        opportunityStatuses,
        taskStatuses,
        opportunityValue,
        recentActivities,
        recentActivityTotal,
        recentOpportunities,
      ] = await Promise.all([
        prisma.lead.count({ where: leadWhere }),
        prisma.contact.count({ where: contactWhere }),
        prisma.company.count({ where: companyWhere }),
        prisma.opportunity.count({ where: opportunityWhere }),
        prisma.pipeline.count({ where: { organizationId } }),
        prisma.task.count({ where: taskWhere }),
        prisma.task.count({
          where: {
            ...taskWhere,
            dueDate: { lt: now },
            status: { notIn: ["COMPLETED", "CANCELLED"] },
          },
        }),
        prisma.lead.groupBy({
          by: ["status"],
          where: leadWhere,
          _count: { _all: true },
        }),
        prisma.opportunity.groupBy({
          by: ["status"],
          where: opportunityWhere,
          _count: { _all: true },
        }),
        prisma.task.groupBy({
          by: ["status"],
          where: taskWhere,
          _count: { _all: true },
        }),
        prisma.opportunity.aggregate({
          where: opportunityWhere,
          _sum: { amount: true },
        }),
        prisma.activity.findMany({
          where: activityWhere,
          include: {
            user: {
              select: { id: true, name: true, email: true },
            },
          },
          orderBy: { occurredAt: "desc" },
          take: limit,
          skip,
        }),
        prisma.activity.count({ where: activityWhere }),
        prisma.opportunity.findMany({
          where: opportunityWhere,
          include: {
            owner: {
              select: { id: true, name: true, email: true },
            },
            pipeline: {
              select: { id: true, name: true },
            },
            stage: {
              select: {
                id: true,
                name: true,
                probability: true,
                position: true,
              },
            },
          },
          orderBy: { updatedAt: "desc" },
          take: 5,
        }),
      ]);

      const openOpportunities = opportunityStatuses
        .filter((row) => row.status === "OPEN")
        .reduce((sum, row) => sum + row._count._all, 0);

      const completedTasks = taskStatuses
        .filter((row) => row.status === "COMPLETED")
        .reduce((sum, row) => sum + row._count._all, 0);

      const weightedPipelineValue = recentOpportunities.length
        ? undefined
        : undefined;

      res.json({
        summary: {
          leads,
          contacts,
          companies,
          opportunities,
          openOpportunities,
          pipelines,
          tasks,
          overdueTasks,
          completedTasks,
          totalPipelineValue: opportunityValue._sum.amount?.toString() ?? "0",
          currency: "INR",
        },
        breakdown: {
          leadsByStatus: countByStatus(leadStatuses),
          opportunitiesByStatus: countByStatus(opportunityStatuses),
          tasksByStatus: countByStatus(taskStatuses),
        },
        recentActivities: {
          items: recentActivities,
          pagination: {
            page,
            limit,
            total: recentActivityTotal,
            totalPages: Math.ceil(recentActivityTotal / limit),
          },
        },
        recentOpportunities,
        generatedAt: now.toISOString(),
      });
    } catch (error) {
      next(error);
    }
  }
);

export default router;
