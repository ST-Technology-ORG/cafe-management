import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';
import { prisma, makeCafe, cleanUp, OperationsService } from './helpers';
import { STARTER_IMAGES_PATH, STARTER_MENU } from '../src/modules/operations/starter-catalog';

after(cleanUp);

test('every starter dish has a photo that ships with the app', () => {
    const folder = path.resolve(__dirname, '../assets/starter-menu');
    for (const dish of STARTER_MENU)
        assert.ok(fs.existsSync(dish.imageUrl.replace(STARTER_IMAGES_PATH, folder)), `${dish.name}: ${dish.imageUrl}`);
});

test('the starter menu brings photos, and fills them in without replacing any', async () => {
    const cafe = await makeCafe(2);
    const other = await makeCafe();
    const { tenantId, branchId } = cafe;
    const add = (name: string, imageUrl?: string, branch = branchId) =>
        prisma.menuItem.create({ data: { tenantId, branchId: branch, name, price: 99, imageUrl } });
    const bare = await add('veg momo ');
    const own = await add('Bara', '/uploads/mine.jpg');
    const elsewhere = await add('Milk Tea', undefined, cafe.branches[1].id);
    const stranger = await prisma.menuItem.create({
        data: { tenantId: other.tenantId, branchId: other.branchId, name: 'Veg Momo', price: 99 },
    });

    const first = await OperationsService.addStarterData(cafe.scope, 'menu', branchId);
    assert.deepEqual(first, { added: STARTER_MENU.length - 2, imagesAdded: 1 });
    assert.deepEqual(await OperationsService.addStarterData(cafe.scope, 'menu', branchId), { added: 0, imagesAdded: 0 });

    const image = async (id: string) => (await prisma.menuItem.findUniqueOrThrow({ where: { id } })).imageUrl;
    assert.equal(await image(bare.id), `${STARTER_IMAGES_PATH}/veg-momo.jpg`);
    assert.equal(await image(own.id), '/uploads/mine.jpg');
    assert.equal(await image(elsewhere.id), null);
    assert.equal(await image(stranger.id), null);
    assert.equal(await image(cafe.dish.id), null); // "Momo" is not a starter dish
});
