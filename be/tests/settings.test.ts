import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { billLook, getPrintSettings, parsePrintSettings, savePrintSettings } from '../src/modules/settings/print-settings';
import { listActivity, setPermission } from '../src/modules/settings/settings.routes';
import { recordActivity } from '../src/utils/activity';
import { can, permissionsOf } from '../src/utils/permissions';
import { cleanUp, makeCafe, OrderService } from './helpers';
import { generateBill } from '../src/utils/pdf';

type Cafe = Awaited<ReturnType<typeof makeCafe>>;
let cafe: Cafe;
let other: Cafe;
before(async () => {
    [cafe, other] = await Promise.all([makeCafe(), makeCafe()]);
});
after(cleanUp);

test('roles start with what they could always do, and owners cannot lose anything', () => {
    assert.ok(permissionsOf('MANAGER', []).includes('undoPayments'));
    assert.ok(!permissionsOf('EMPLOYEE', []).includes('undoPayments'));
    assert.ok(!permissionsOf('EMPLOYEE', [{ role: 'EMPLOYEE', permission: 'discounts', allowed: false }]).includes('discounts'));
    assert.ok(!permissionsOf('EMPLOYEE', [{ role: 'EMPLOYEE', permission: 'staff', allowed: true }]).includes('staff'));
    assert.ok(permissionsOf('ADMIN', [{ role: 'ADMIN', permission: 'staff', allowed: false }]).includes('staff'));
    assert.deepEqual(permissionsOf('GUEST', []), []);
});

test('a change to a role counts at once, for that role and that cafe only', async () => {
    const user = (role: string, tenantId = cafe.tenantId) => ({ id: 'x', email: 'x', role, tenantId });
    assert.equal(await can(user('EMPLOYEE'), 'discounts'), true);
    await setPermission(cafe.tenantId, 'EMPLOYEE', 'discounts', false);
    assert.equal(await can(user('EMPLOYEE'), 'discounts'), false);
    assert.equal(await can(user('MANAGER'), 'discounts'), true);
    assert.equal(await can(user('ADMIN'), 'discounts'), true);
    assert.equal(await can(user('EMPLOYEE', other.tenantId), 'discounts'), true);
    await assert.rejects(setPermission(cafe.tenantId, 'EMPLOYEE', 'accounting', true), /cannot have/);
    await assert.rejects(setPermission(cafe.tenantId, 'ADMIN', 'menu', false), /Choose a role/);
});

test('bill settings are checked, saved per branch, and used on the bill', async () => {
    for (const bad of [{ paperWidth: 70 }, { billCopies: 0 }, { kotCopies: 1.5 }, { billShowQr: 'yes' }, { billName: 'x'.repeat(61) }]) assert.throws(() => parsePrintSettings(bad));
    assert.equal((await getPrintSettings(cafe.tenantId, cafe.branchId)).kotAutoPrint, true);
    await savePrintSettings(cafe.tenantId, cafe.branchId, { paperWidth: 58, billName: 'Momo House', billFooter: ' ', billCopies: 2 });
    const look = await billLook(cafe.tenantId, cafe.branchId);
    assert.deepEqual([look.paperWidth, look.billName, look.billFooter, look.billAddress], [58, 'Momo House', 'Thank you for your order!', 'Test']);
    const order = await cafe.order();
    const pdf = (await generateBill((await OrderService.billOrders(order.id, { tenantId: cafe.tenantId }))[0], null, look)).toString('latin1');
    assert.equal(pdf.match(/\/Type \/Page\b/g)?.length, 2);
    await assert.rejects(savePrintSettings(other.tenantId, cafe.branchId, { paperWidth: 80 }), /Branch not found/);
});

test('the activity log can be searched, and never shows another cafe', async () => {
    await recordActivity({ tenantId: cafe.tenantId, userId: 'gone', area: 'menu', summary: 'Changed Momo', branchId: cafe.branchId });
    await recordActivity({ tenantId: cafe.tenantId, userId: 'gone', area: 'payments', summary: 'Took Rs. 113' });
    const all = await listActivity(cafe.tenantId, {});
    assert.deepEqual(all.rows.map((row) => row.summary), ['Took Rs. 113', 'Changed Momo']);
    assert.equal(all.rows[1].branch, 'Branch 1');
    assert.equal((await listActivity(cafe.tenantId, { area: 'menu' })).rows.length, 1);
    assert.equal((await listActivity(cafe.tenantId, { search: 'momo' })).rows.length, 1);
    assert.equal((await listActivity(other.tenantId, {})).rows.length, 0);
});
