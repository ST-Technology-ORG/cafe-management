import fs from 'fs/promises';
import path from 'path';
import { Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { getBranchLogoUploadDirName, getBranchUploadDirName, getEmployeeUploadDirName } from '../../middleware/upload';
import { forgetSuspension } from '../../utils/suspension';
import { CAFES, changeCafe, logPlatform, PlatformAdmin, PlatformError } from './platform.common';
import { requireCode, twoFactorStatus } from './team';

/** Never leaves the server, not even in an export for the cafe itself. */
const SECRET = ['password', 'refreshToken', 'twoFactorSecret', 'twoFactorStep', 'recoveryCodes', 'platformRole'];
/** Tables that are about the platform and not the cafe's own data. */
const NOT_EXPORTED = ['PlatformActivity', 'ViewSession'];
/** Tables that belong to a cafe through another one. */
const THROUGH: Record<string, string> = { OrderItem: 'order', RecipeIngredient: 'recipe' };

/** Read from the schema, so a table added later is exported without anyone having to remember it. */
export const exportedModels = () =>
    Prisma.dmmf.datamodel.models
        .filter((model) => !NOT_EXPORTED.includes(model.name) && (THROUGH[model.name] || model.fields.some((field) => field.name === 'tenantId')))
        .map((model) => ({
            name: model.name,
            hasId: model.fields.some((field) => field.name === 'id' && field.isId),
            select: Object.fromEntries(model.fields.filter((field) => field.kind !== 'object' && !SECRET.includes(field.name)).map((field) => [field.name, true])),
        }));

const PAGE = 1000;
/** Everything the cafe entered, as one JSON file, written in pieces so a big cafe does not fill the memory. */
export const exportCafe = async (admin: PlatformAdmin, id: string, res: Pick<Response, 'setHeader' | 'write' | 'end' | 'destroy' | 'once'>) => {
    const cafe = await prisma.tenant.findFirst({ where: { ...CAFES, id }, select: { id: true, name: true, createdAt: true } });
    if (!cafe) throw new PlatformError(404, 'Cafe not found');
    await changeCafe(admin, id, 'export', async () => `Downloaded all data of ${cafe.name}`);
    const write = async (text: string) => {
        if (!res.write(text)) await new Promise<void>((resolve) => res.once('drain', () => resolve()));
    };
    try {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Content-Disposition', 'attachment; filename="cafe-export.json"');
        await write(`{"cafe":${JSON.stringify(cafe)},"exportedAt":${JSON.stringify(new Date())}`);
        for (const { name, hasId, select } of exportedModels()) {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the table is only known at run time
            const table = (prisma as any)[name[0].toLowerCase() + name.slice(1)];
            const where = THROUGH[name] ? { [THROUGH[name]]: { tenantId: id } } : { tenantId: id };
            await write(`,${JSON.stringify(name)}:[`);
            let cursor: string | undefined;
            for (let first = true; ; first = false) {
                const rows: { id: string }[] = await table.findMany({ where, select, ...(hasId && { orderBy: { id: 'asc' }, take: PAGE, ...(cursor && { cursor: { id: cursor }, skip: 1 }) }) });
                if (rows.length) await write((first ? '' : ',') + rows.map((row) => JSON.stringify(row)).join(','));
                if (!hasId || rows.length < PAGE) break;
                cursor = rows[rows.length - 1].id;
            }
            await write(']');
        }
        res.end('}');
    } catch (error) {
        // The download has started, so the only honest signal left is a broken one.
        console.error('Export failed', error);
        res.destroy();
    }
};

const uploadRoot = path.resolve(process.cwd(), 'uploads');
const removeImages = async (branchIds: string[], images: (string | null)[]) => {
    const folders = [getEmployeeUploadDirName(), getBranchLogoUploadDirName()];
    const files = images.flatMap((url) => {
        const [, uploads, folder, file, ...more] = (url ?? '').split('/');
        return uploads === 'uploads' && folders.includes(folder) && file && !more.length && file !== '..' ? [path.join(uploadRoot, folder, file)] : [];
    });
    await Promise.allSettled([
        ...branchIds.map((branchId) => fs.rm(path.join(uploadRoot, getBranchUploadDirName(branchId)), { recursive: true, force: true })),
        ...files.map((file) => fs.rm(file, { force: true })),
    ]);
};

/** For good. The payments it made to us and the platform's log stay. */
export const deleteCafe = async (admin: PlatformAdmin, id: string, body: Record<string, unknown>) => {
    if ((await twoFactorStatus(admin.id)).enabled) await requireCode(admin.id, body.code);
    let images: { branchIds: string[]; urls: (string | null)[] } = { branchIds: [], urls: [] };
    await prisma.$transaction(
        async (tx) => {
            await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${id} FOR UPDATE`;
            const cafe = await tx.tenant.findFirst({
                where: { ...CAFES, id },
                select: { id: true, name: true, suspendedAt: true, branches: { select: { id: true, imageUrl: true } }, users: { select: { imageUrl: true } } },
            });
            if (!cafe) throw new PlatformError(404, 'Cafe not found');
            if (!cafe.suspendedAt) throw new PlatformError(409, 'Suspend the cafe first');
            if (typeof body.name !== 'string' || body.name.trim() !== cafe.name.trim()) throw new PlatformError(400, 'The name does not match');
            images = { branchIds: cafe.branches.map((branch) => branch.id), urls: [...cafe.branches, ...cafe.users].map((row) => row.imageUrl) };
            // See migration 20261226220000: the books check their links at the end, when all of them are gone.
            await tx.$executeRaw`SET CONSTRAINTS ALL DEFERRED`;
            await tx.recipe.deleteMany({ where: { tenantId: id } });
            await tx.order.deleteMany({ where: { tenantId: id } });
            await tx.viewSession.deleteMany({ where: { tenantId: id } });
            await tx.tenant.delete({ where: { id } });
            await logPlatform(tx, admin, 'delete', `Deleted the cafe ${cafe.name} and all its data`, cafe);
        },
        { maxWait: 20_000, timeout: 120_000 }
    );
    forgetSuspension(id);
    await removeImages(images.branchIds, images.urls);
};
