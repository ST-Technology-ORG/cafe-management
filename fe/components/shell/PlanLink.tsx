'use client';

import Link from 'next/link';
import type { ComponentProps, ReactNode } from 'react';
import { useAuthStore } from '@/lib/store/auth-store';
import { Feature, inPlan } from '@/lib/utils/features';

/** A link to a page that the cafe's plan may leave out. Then `otherwise` is shown, or nothing. */
export default function PlanLink({ feature, otherwise = null, ...link }: ComponentProps<typeof Link> & { feature: Feature; otherwise?: ReactNode }) {
    const has = useAuthStore((state) => inPlan(state.user, feature));
    return has ? <Link {...link} /> : otherwise;
}
