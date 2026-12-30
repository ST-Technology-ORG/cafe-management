import { Router } from 'express';
import { MenuController } from './menu.controller';
import { CategoryController } from './category.controller';
import { authenticate } from '../../middleware/auth';
import { requireRole } from '../../middleware/rbac';
import { uploadMenuImage } from '../../middleware/upload';
import prisma from '../../config/database';
import { changesBetween, logged, rupees } from '../../utils/activity';
import { AuthRequest } from '../../middleware/auth';
import { requirePermission } from '../../utils/permissions';
import { requireOpenCafe } from '../../utils/suspension';

const router: Router = Router();

const dishBefore = (req: AuthRequest) => prisma.menuItem.findFirst({ where: { id: String(req.params.id), tenantId: req.user!.tenantId } });
const categoryBefore = (req: AuthRequest) => prisma.category.findFirst({ where: { id: String(req.params.id), tenantId: req.user!.tenantId } });
const DISH_FIELDS = { name: 'name', price: 'price', discountPercentage: 'discount', category: 'category', isAvailable: 'available' };
const DISH_VALUES = { price: rupees, discountPercentage: (value: unknown) => `${Number(value ?? 0)}%` };

// Protected routes for menu management
router.post(
    '/items',
    authenticate,
    requirePermission('menu'),
    uploadMenuImage.single('image'),
    MenuController.createMenuItemValidation,
    logged('menu', (_req, dish) => `Added ${dish.name}, ${rupees(dish.price)}`),
    MenuController.createMenuItem
);

router.get(
    '/items',
    authenticate,
    requireRole('ADMIN', 'MANAGER', 'SUPER_ADMIN','EMPLOYEE'),
    MenuController.listMenuItems
);

router.get(
    '/items/:id',
    authenticate,
    requireRole('ADMIN', 'MANAGER', 'SUPER_ADMIN','EMPLOYEE'),
    MenuController.getMenuItem
);

router.put(
    '/items/:id',
    authenticate,
    requirePermission('menu'),
    uploadMenuImage.single('image'),
    MenuController.updateMenuItemValidation,
    logged(
        'menu',
        (_req, dish, before) => {
            const changes = changesBetween(before, dish, DISH_FIELDS, DISH_VALUES);
            return `Changed ${before?.name ?? dish.name}${changes && `: ${changes}`}`;
        },
        dishBefore
    ),
    MenuController.updateMenuItem
);

router.delete(
    '/items/:id',
    authenticate,
    requirePermission('menu'),
    logged('menu', (_req, _answer, before) => `Deleted ${before?.name ?? 'a menu item'}`, dishBefore),
    MenuController.deleteMenuItem
);

// Category management
router.post(
    '/categories',
    authenticate,
    requirePermission('menu'),
    CategoryController.createCategoryValidation,
    logged('menu', (_req, category) => `Added the category ${category.name}`),
    CategoryController.createCategory
);

router.get(
    '/categories',
    authenticate,
    requireRole('ADMIN', 'MANAGER', 'SUPER_ADMIN', 'EMPLOYEE'),
    CategoryController.listCategories
);

router.get(
    '/categories/:id',
    authenticate,
    requireRole('ADMIN', 'MANAGER', 'SUPER_ADMIN', 'EMPLOYEE'),
    CategoryController.getCategory
);

router.put(
    '/categories/:id',
    authenticate,
    requirePermission('menu'),
    logged('menu', (_req, category, before) => `Changed the category ${before?.name ?? category.name}`, categoryBefore),
    CategoryController.updateCategory
);

router.delete(
    '/categories/:id',
    authenticate,
    requirePermission('menu'),
    logged('menu', (_req, _answer, before) => `Deleted the category ${before?.name ?? ''}`.trim(), categoryBefore),
    CategoryController.deleteCategory
);

// Public route for customers to view menu
// Moved to bottom to avoid shadowing /items route
router.get('/:branchId', requireOpenCafe((req) => req.params.branchId), MenuController.getMenuForBranch);

export default router;
