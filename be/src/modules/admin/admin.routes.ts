import { Router } from 'express';
import { AdminController } from './admin.controller';
import { getDashboard } from './dashboard.controller';
import { authenticate } from '../../middleware/auth';
import { requireRole } from '../../middleware/rbac';
import prisma from '../../config/database';
import { AuthRequest } from '../../middleware/auth';
import { changesBetween, logged } from '../../utils/activity';
import { requireFeature } from '../../utils/features';
import { requirePermission } from '../../utils/permissions';
import { uploadEmployeeImage, uploadBranchImage } from '../../middleware/upload';

const router: Router = Router();

const ROLE_NAMES: Record<string, string> = { ADMIN: 'Owner', MANAGER: 'Manager', EMPLOYEE: 'Staff' };
const roleName = (role: unknown) => ROLE_NAMES[String(role)] ?? String(role);
const own = (req: AuthRequest) => ({ id: String(req.params.id), tenantId: req.user!.tenantId });
const personBefore = (req: AuthRequest) => prisma.user.findFirst({ where: own(req), select: { name: true, role: true } });
const branchBefore = (req: AuthRequest) => prisma.branch.findFirst({ where: own(req), select: { name: true, location: true, hasTokenSystem: true } });
const tableBefore = (req: AuthRequest) => prisma.table.findFirst({ where: own(req), select: { label: true, branchId: true } });

// All admin routes require authentication
router.use(authenticate);

// Reports (accessible to admins and managers/staff)
router.get(
    '/reports/overview',
    requireFeature('reports.sales'),
    requirePermission('reports'),
    AdminController.getReportOverview
);

router.get('/reports/dashboard', requirePermission('reports'), getDashboard);

// Employee Management
router.post(
    '/employees',
    requirePermission('staff'),
    uploadEmployeeImage.single('image'),
    AdminController.createEmployeeValidation,
    logged('staff', (_req, person) => `Added ${person.name} as ${roleName(person.role)}`),
    AdminController.createEmployee
);
router.get('/employees', requirePermission('staff'), AdminController.listEmployees);
router.get('/employees/:id', requirePermission('staff'), AdminController.getEmployee);
router.put(
    '/employees/:id',
    requirePermission('staff'),
    uploadEmployeeImage.single('image'),
    logged(
        'staff',
        (_req, person, before) => {
            const changes = changesBetween(before, person, { name: 'name', role: 'role' }, { role: roleName });
            return `Changed ${before?.name ?? person.name}${changes && `: ${changes}`}`;
        },
        personBefore
    ),
    AdminController.updateEmployee
);
router.delete('/employees/:id', requirePermission('staff'), logged('staff', (_req, _answer, before) => `Removed ${before?.name ?? 'a person'}`, personBefore), AdminController.deleteEmployee);

// Branch Management
router.get('/branches', requireRole('ADMIN', 'MANAGER', 'SUPER_ADMIN'), AdminController.listBranches);
router.get('/branches/:id', requireRole('ADMIN', 'MANAGER', 'SUPER_ADMIN'), AdminController.getBranch);

// Table Management
router.get(
    '/branches/:branchId/tables',
    requireRole('ADMIN', 'MANAGER', 'EMPLOYEE', 'SUPER_ADMIN'),
    AdminController.listTables
);

// Everything below requires admin-only permissions
router.use(requireRole('ADMIN', 'SUPER_ADMIN'));
router.post(
    '/branches',
    uploadBranchImage.single('image'),
    AdminController.createBranchValidation,
    logged('branches', (_req, branch) => `Added the branch ${branch.name}`),
    AdminController.createBranch
);
router.put('/branches/:id', uploadBranchImage.single('image'), logged('branches', (_req, branch, before) => `Changed the branch ${before?.name ?? branch.name}`, branchBefore), AdminController.updateBranch);
router.delete('/branches/:id', logged('branches', (_req, _answer, before) => `Removed the branch ${before?.name ?? ''}`.trim(), branchBefore), AdminController.deleteBranch);
// Owner only: whoever sets this QR decides where the cafe's money goes.
router.post('/payment-qr/check', AdminController.checkPaymentQr);
router.put('/branches/:id/payment-qr', logged('branches', ({ body }, _answer, before) => `${body.payload === null ? 'Removed' : 'Changed'} the payment QR of ${before?.name ?? 'a branch'}`, branchBefore), AdminController.setPaymentQr);

router.post(
    '/branches/:branchId/tables',
    AdminController.createTableValidation,
    logged('branches', (_req, table) => `Added table ${table.label}`),
    AdminController.createTable
);
router.put('/tables/:id', logged('branches', (_req, _answer, before) => `Changed table ${before?.label ?? ''}`.trim(), tableBefore), AdminController.updateTable);
router.delete('/tables/:id', logged('branches', (_req, _answer, before) => `Deleted table ${before?.label ?? ''}`.trim(), tableBefore), AdminController.deleteTable);

export default router;
