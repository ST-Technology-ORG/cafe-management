import fs from 'fs';
import path from 'path';
import { PrintSettings } from '@prisma/client';
import prisma from '../../config/database';

export const DEFAULT_FOOTER = 'Thank you for your order!';

const DEFAULTS = {
    paperWidth: 80,
    billName: null as string | null,
    billAddress: null as string | null,
    billPhone: null as string | null,
    billFooter: null as string | null,
    billShowLogo: false,
    billShowCustomer: true,
    billShowQr: true,
    billAutoPrint: false,
    billCopies: 1,
    kotAutoPrint: true,
    kotLargeText: true,
    kotShowCustomer: true,
    kotCopies: 1,
};
export type PrintOptions = typeof DEFAULTS;

const TEXTS = { billName: ['The name', 60], billAddress: ['The address', 120], billPhone: ['The phone number', 40], billFooter: ['The message', 200] } as const;
const SWITCHES = ['billShowLogo', 'billShowCustomer', 'billShowQr', 'billAutoPrint', 'kotAutoPrint', 'kotLargeText', 'kotShowCustomer'] as const;

/** Checks what the settings page sent. Only fields that were sent are returned. */
export const parsePrintSettings = (body: Record<string, unknown>): Partial<PrintOptions> => {
    const data: Record<string, unknown> = {};
    for (const [key, [label, max]] of Object.entries(TEXTS)) {
        if (body[key] === undefined) continue;
        const value = body[key] === null ? '' : body[key];
        if (typeof value !== 'string') throw new Error(`${label} is not valid`);
        if (value.trim().length > max) throw new Error(`${label} can have up to ${max} letters`);
        data[key] = value.trim() || null;
    }
    for (const key of SWITCHES) {
        if (body[key] === undefined) continue;
        if (typeof body[key] !== 'boolean') throw new Error('Choose on or off');
        data[key] = body[key];
    }
    for (const key of ['billCopies', 'kotCopies'] as const) {
        if (body[key] === undefined) continue;
        const copies = Number(body[key]);
        if (!Number.isInteger(copies) || copies < 1 || copies > 5) throw new Error('Copies can be 1 to 5');
        data[key] = copies;
    }
    if (body.paperWidth !== undefined) {
        const width = Number(body.paperWidth);
        if (width !== 58 && width !== 80) throw new Error('Paper can be 58 mm or 80 mm wide');
        data.paperWidth = width;
    }
    return data as Partial<PrintOptions>;
};

const optionsOf = (row: PrintSettings | null): PrintOptions =>
    Object.fromEntries(Object.entries(DEFAULTS).map(([key, value]) => [key, row ? row[key as keyof PrintOptions] : value])) as PrintOptions;

const branchOf = async (tenantId: string, branchId: string) => {
    const branch = await prisma.branch.findFirst({
        where: { id: branchId, tenantId },
        select: { id: true, location: true, imageUrl: true, tenant: { select: { name: true } }, printSettings: true },
    });
    if (!branch) throw new Error('Branch not found');
    return branch;
};

/** The saved choices, and what is printed where the owner left something empty. */
export const getPrintSettings = async (tenantId: string, branchId: string) => {
    const branch = await branchOf(tenantId, branchId);
    return {
        ...optionsOf(branch.printSettings),
        usual: { billName: branch.tenant.name, billAddress: branch.location, billFooter: DEFAULT_FOOTER },
        logoUrl: branch.imageUrl,
    };
};

export const savePrintSettings = async (tenantId: string, branchId: string, body: Record<string, unknown>) => {
    await branchOf(tenantId, branchId);
    const data = parsePrintSettings(body);
    await prisma.printSettings.upsert({ where: { branchId }, create: { ...data, branchId, tenantId }, update: data });
    return getPrintSettings(tenantId, branchId);
};

/** The branch's logo as a file the PDF can hold: JPG or PNG from our own uploads folder. */
const logoFile = (imageUrl: string | null) => {
    if (!imageUrl?.startsWith('/uploads/') || !/\.(png|jpe?g)$/i.test(imageUrl)) return null;
    const uploads = path.resolve(process.cwd(), 'uploads');
    const file = path.resolve(process.cwd(), `.${imageUrl}`);
    return file.startsWith(uploads + path.sep) && fs.existsSync(file) ? file : null;
};

/** Everything the bill needs to know about how this branch prints. */
export const billLook = async (tenantId: string, branchId: string) => {
    const { usual, logoUrl, ...options } = await getPrintSettings(tenantId, branchId);
    return {
        ...options,
        billName: options.billName ?? usual.billName,
        billAddress: options.billAddress ?? usual.billAddress,
        billFooter: options.billFooter ?? usual.billFooter,
        logo: options.billShowLogo ? logoFile(logoUrl) : null,
    };
};
export type BillLook = Awaited<ReturnType<typeof billLook>>;
